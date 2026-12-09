/*
 * Downloader - link resolvers (X, TikTok, Instagram, Facebook)
 * Runs inside the extension only (service worker + popup). No server, no third-party API.
 * Each resolver reads the platform's own public page/endpoint with the browser's own session
 * and returns direct media URLs. Licensed under the Apache License, Version 2.0.
 */
(function (root) {
  'use strict';

  /* ----------------------------- helpers ----------------------------- */
  const HOSTS = {
    youtube: /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/,
    instagram: /(^|\.)(instagram\.com|instagr\.am)$/,
    facebook: /(^|\.)(facebook\.com|fb\.watch|fb\.com|fb\.me)$/,
    tiktok: /(^|\.)tiktok\.com$/,
    x: /(^|\.)(twitter\.com|x\.com|vxtwitter\.com|fxtwitter\.com|fixupx\.com)$/,
  };

  function extractUrl(text) {
    const t = String(text || '').trim();
    const m = t.match(/https?:\/\/[^\s"'<>]+/i);
    if (m) return m[0].replace(/[),.;]+$/, '');
    if (/^(www\.|m\.|vm\.|vt\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\/\S+/i.test(t)) return 'https://' + t;
    return null;
  }

  function detect(text) {
    const raw = extractUrl(text);
    if (!raw) return null;
    let u; try { u = new URL(raw); } catch { return null; }
    const host = u.hostname.toLowerCase();
    for (const [platform, re] of Object.entries(HOSTS)) if (re.test(host)) return { platform, url: u.href, host };
    return null;
  }

  const unesc = (s) => { try { return JSON.parse('"' + s + '"'); } catch { return String(s).replace(/\\\//g, '/').replace(/\\u0026/g, '&').replace(/\\u0025/g, '%').replace(/\\"/g, '"'); } };
  const htmlDecode = (s) => String(s || '').replace(/&(#x?[0-9a-f]+|amp|quot|lt|gt|apos);/gi, (_, e) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&'; if (k === 'quot') return '"'; if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'apos') return "'";
    return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
  });
  function meta(html, prop) {
    const a = new RegExp('<meta[^>]+(?:property|name)=["\']' + prop + '["\'][^>]*content=["\']([^"\']*)["\']', 'i').exec(html);
    const b = new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' + prop + '["\']', 'i').exec(html);
    return htmlDecode((a || b || [])[1] || '');
  }
  const extOf = (url, fallback) => { const m = /\.(mp4|m4a|mp3|webm|mov|jpe?g|png|webp|gif)(?:[?#]|$)/i.exec(String(url).split('?')[0] + '?'); return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : fallback; };
  const heightFromUrl = (u) => { const m = /\/(\d{2,5})x(\d{2,5})\//.exec(u); return m ? Number(m[2]) : 0; };

  async function http(url, opts = {}) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), opts.timeout || 25000);
    try {
      return await root.fetch(url, { credentials: 'include', redirect: 'follow', cache: 'no-store', signal: ac.signal, ...opts, timeout: undefined });
    } catch (e) {
      throw new Error(e && e.name === 'AbortError' ? 'The site took too long to answer.' : 'Couldn’t reach the site. Check your connection.');
    } finally { clearTimeout(t); }
  }
  const getText = async (url, opts) => { const r = await http(url, opts); return { r, text: await r.text() }; };


  /* --------------- highest quality: DASH streams (video-only + audio-only) --------------- */
  // Sites keep their best quality as separate video and audio files. We list them, pick the best pair and
  // the offscreen page merges them into one MP4 (no re-encoding).
  const kindOf = (mime, codec) => (/audio/i.test(mime) || /^(mp4a|opus|ac-3|ec-3)/i.test(codec || '')) ? 'a' : (/video/i.test(mime) || /^(avc|hvc|hev|vp0?9|av01)/i.test(codec || '')) ? 'v' : '';
  function dashFromMpd(xml) {
    const out = []; const sets = /<AdaptationSet([^>]*)>([\s\S]*?)<\/AdaptationSet>/g; let sm;
    while ((sm = sets.exec(xml))) {
      const sa = sm[1], reps = /<Representation([^>]*?)(?:\/>|>([\s\S]*?)<\/Representation>)/g; let rm;
      while ((rm = reps.exec(sm[2]))) {
        const at = (n) => { const m = new RegExp('\\b' + n + '="([^"]*)"').exec(rm[1] + ' ' + sa); return m ? m[1] : ''; };
        const b = /<BaseURL[^>]*>([^<]+)<\/BaseURL>/.exec(rm[2] || ''); if (!b) continue;
        const u = htmlDecode(b[1]).trim(); if (!/^https?:/.test(u)) continue;
        const codec = at('codecs'), mime = at('mimeType') || at('contentType');
        out.push({ u, k: kindOf(mime, codec), w: Number(at('width')) || 0, h: Number(at('height')) || 0, bw: Number(at('bandwidth')) || 0, c: codec });
      }
    }
    return out;
  }
  function bestMux(reps) {
    const vs = (reps || []).filter((r) => r.k === 'v' && r.u), as = (reps || []).filter((r) => r.k === 'a' && r.u);
    if (!vs.length || !as.length) return null;
    const top = Math.max(...vs.map((r) => r.h));
    const cand = vs.filter((r) => r.h === top).sort((a, b) => (/^avc/.test(b.c || '') - /^avc/.test(a.c || '')) || b.bw - a.bw); // H.264 plays everywhere
    const au = as.slice().sort((a, b) => (/^mp4a/.test(b.c || '') - /^mp4a/.test(a.c || '')) || b.bw - a.bw);
    return { v: cand[0], a: au[0] };
  }
  const muxItem = (m, prefix, suffix, fallbackUrl) => ({ via: 'mux', kind: 'video', ext: 'mp4', url: m.v.u, audioUrl: m.a.u, fallback: fallbackUrl || '', suffix: suffix || '', label: (prefix || 'Video') + (m.v.h ? (m.v.w ? ` · ${m.v.w}×${m.v.h}` : ` · ${m.v.h}p`) : '') + ' · best (merged)' });

  /* ------------------------------- X ------------------------------- */
  // Uses the same public endpoint X's own embedded tweets use. Works for public posts, no login.
  async function resolveX(url) {
    const m = url.match(/status(?:es)?\/(\d+)/);
    if (!m) throw new Error('That X link has no post in it. Copy the link of the post itself.');
    const id = m[1];
    const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
    const r = await http(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${token}`, { credentials: 'omit' });
    if (r.status === 404) throw new Error('That post doesn’t exist, or it’s private / deleted.');
    if (!r.ok) throw new Error(`X answered ${r.status}. Try again in a minute.`);
    let j; try { j = await r.json(); } catch { j = null; }
    return parseX(j, id);
  }
  function parseX(j, id) {
    if (!j || j.__typename === 'TweetTombstone') throw new Error('That post is unavailable (private, age-restricted or removed).');
    const media = j.mediaDetails || [];
    const items = []; let n = 0;
    for (const md of media) {
      if (md.type === 'video' || md.type === 'animated_gif') {
        n++;
        const vars = ((md.video_info && md.video_info.variants) || []).filter((v) => /mp4/.test(v.content_type || '') && v.url).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
        vars.forEach((v, i) => {
          const h = heightFromUrl(v.url);
          items.push({ kind: 'video', ext: 'mp4', url: v.url, suffix: media.length > 1 ? ` (${n})` : '', label: (md.type === 'animated_gif' ? 'GIF' : 'Video') + (media.length > 1 ? ` ${n}` : '') + (h ? ` · ${h}p` : '') + (i === 0 ? ' · best' : '') });
        });
      } else if (md.type === 'photo') {
        n++;
        const u = md.media_url_https; if (!u) continue;
        items.push({ kind: 'image', ext: extOf(u, 'jpg'), url: u + (u.includes('?') ? '' : '?name=orig'), suffix: media.length > 1 ? ` (${n})` : '', label: 'Photo' + (media.length > 1 ? ` ${n}` : '') + ' · original' });
      }
    }
    if (!items.length && j.video && j.video.variants) {
      for (const v of j.video.variants) if (/mp4/.test(v.type || '') && v.src) items.push({ kind: 'video', ext: 'mp4', url: v.src, label: 'Video' });
    }
    if (!items.length) throw new Error('This post has no video or photo to download.');
    const first = media[0] || {};
    return {
      platform: 'x', id, pageUrl: `https://x.com/i/status/${id}`,
      title: String(j.text || '').replace(/https?:\/\/t\.co\/\w+/g, '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'X post ' + id,
      author: j.user && (j.user.screen_name || j.user.name) || '', thumb: first.media_url_https || (j.video && j.video.poster) || '', items,
    };
  }

  /* ----------------------------- TikTok ----------------------------- */
  // Reads the video page's own data block (same data the web player uses). Never opens a tab.
  async function resolveTikTok(url, ctx) {
    let first, finalUrl = url;
    try {
      const { r, text } = await getText(url, { headers: { 'Accept-Language': 'en-US,en;q=0.9' } });
      finalUrl = r.url || url;
      return parseTikTok(text, finalUrl);
    } catch (e) { first = e; }
    // the page didn't carry the data: ask TikTok's own item endpoint for this video id
    const vid = (/\/video\/(\d+)/.exec(finalUrl) || [])[1];
    if (vid && !/removed|private|doesn’t exist/.test(first.message)) { try { return await tikTokApi(vid, finalUrl); } catch { /* keep first error */ } }
    // TikTok may show a bot check to requests made from the extension. A TikTok tab you already have open
    // asks the same question from inside the page (your real session), which passes. Nothing is opened for you.
    if (ctx && ctx.viaTab && !/removed|private|doesn’t exist/.test(first.message)) {
      try { return await ctx.viaTab('tiktok', finalUrl); } catch (e) { if (e && e.code !== 'NOTAB') first = e; }
    }
    throw first;
  }
  async function tikTokApi(id, pageUrl) {
    const q = 'aid=1988&app_language=en&app_name=tiktok_web&browser_language=en-US&browser_name=Mozilla&browser_online=true&browser_platform=Win32&device_platform=web_pc&language=en&os=windows&region=US&screen_height=1080&screen_width=1920&itemId=' + id;
    const r = await http('https://www.tiktok.com/api/item/detail/?' + q, { headers: { Accept: 'application/json' } });
    const j = await r.json();
    const item = j && j.itemInfo && j.itemInfo.itemStruct;
    if (!item) throw new Error('no item');
    return tikTokInfo(item, pageUrl);
  }
  function tikTokItemFromHtml(html) {
    let item = null, status = 0;
    let m = /<script[^>]+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
    if (m) {
      try {
        const d = JSON.parse(m[1]);
        const det = d.__DEFAULT_SCOPE__ && d.__DEFAULT_SCOPE__['webapp.video-detail'];
        if (det) { status = det.statusCode || 0; item = det.itemInfo && det.itemInfo.itemStruct; }
      } catch { /* fall through */ }
    }
    if (!item) {
      m = /<script[^>]+id="SIGI_STATE"[^>]*>([\s\S]*?)<\/script>/.exec(html);
      if (m) { try { const d = JSON.parse(m[1]); const mod = d.ItemModule || {}; item = mod[Object.keys(mod)[0]]; } catch { /* ignore */ } }
    }
    return { item, status, found: !!m };
  }
  function parseTikTok(html, pageUrl) {
    const { item, status, found } = tikTokItemFromHtml(html);
    if (!item) {
      if (status === 10204 || status === 10216) throw new Error('That TikTok doesn’t exist or was removed.');
      if (status === 10222) throw new Error('That TikTok is private.');
      throw new Error('TikTok didn’t hand over this video (it asked for a check). Open tiktok.com in a tab and paste again, or use the small download button on the video itself. (' + html.length + ' bytes, data ' + (found ? 'present' : 'absent') + (status ? ', code ' + status : '') + ')');
    }
    return tikTokInfo(item, pageUrl);
  }
  // every file URL the page data lists for one video (also used to match a playing <video> to its data)
  function tikTokUrls(item) {
    const v = item.video || {}, out = [];
    const push = (u) => { if (typeof u === 'string' && /^https?:/.test(u)) out.push(u); };
    (v.bitrateInfo || []).forEach((b) => ((b.PlayAddr && b.PlayAddr.UrlList) || []).forEach(push));
    if (typeof v.playAddr === 'string') push(v.playAddr); else if (v.playAddr && v.playAddr.UrlList) v.playAddr.UrlList.forEach(push);
    if (typeof v.downloadAddr === 'string') push(v.downloadAddr);
    ((v.PlayAddrStruct && v.PlayAddrStruct.UrlList) || []).forEach(push);
    return out;
  }
  const tikTokPaths = (item) => tikTokUrls(item).map((u) => { try { return new URL(u).pathname; } catch { return ''; } }).filter(Boolean);
  function tikTokInfo(item, pageUrl) {
    const v = item.video || {};
    const author = item.author && typeof item.author === 'object' ? (item.author.uniqueId || item.author.nickname) : item.author || '';
    const items = []; const seen = new Set();
    const add = (o) => { if (o.url && !seen.has(o.url)) { seen.add(o.url); items.push({ via: 'fetch', ...o }); } };
    const all = tikTokUrls(item);
    // highest resolution first, then H.264 (plays everywhere) over H.265 at the same size, then bitrate
    const br = (v.bitrateInfo || []).map((b) => ({ url: b.PlayAddr && b.PlayAddr.UrlList && b.PlayAddr.UrlList[0], h: Number(b.PlayAddr && b.PlayAddr.Height) || 0, bitrate: b.Bitrate || 0, hevc: /265|hvc|hev|bytevc/i.test(b.CodecType || '') })).filter((b) => b.url)
      .sort((a, b) => (b.h - a.h) || (a.hevc - b.hevc) || (b.bitrate - a.bitrate));
    br.slice(0, 4).forEach((b, i) => add({ kind: 'video', ext: 'mp4', url: b.url, label: 'Video' + (b.h ? ` · ${b.h}p` : '') + (b.hevc ? ' · H.265' : '') + (i === 0 ? ' · best' : '') }));
    const std = typeof v.playAddr === 'string' ? v.playAddr : (v.playAddr && v.playAddr.UrlList && v.playAddr.UrlList[0]) || (v.PlayAddrStruct && v.PlayAddrStruct.UrlList && v.PlayAddrStruct.UrlList[0]);
    if (std) add({ kind: 'video', ext: 'mp4', url: std, label: 'Video · standard' });
    if (!items.length && typeof v.downloadAddr === 'string') add({ kind: 'video', ext: 'mp4', url: v.downloadAddr, label: 'Video' });
    // if one CDN link is refused, the download quietly tries the others TikTok listed for the same video
    items.forEach((it) => { if (it.kind === 'video') it.alts = all.filter((u) => u !== it.url); });
    const imgs = (item.imagePost && item.imagePost.images) || [];
    imgs.forEach((im, i) => add({ kind: 'image', ext: 'jpg', url: im.imageURL && im.imageURL.urlList && im.imageURL.urlList[0], suffix: ` (${i + 1})`, label: `Photo ${i + 1}` }));
    const mu = item.music && item.music.playUrl;
    if (mu && typeof mu === 'string') add({ kind: 'audio', ext: extOf(mu, 'mp3'), url: mu, suffix: ' (sound)', label: 'Sound only' });
    if (!items.length) throw new Error('No downloadable file was found in that TikTok.');
    const id = item.id || ((/\/video\/(\d+)/.exec(pageUrl || '') || [])[1]) || '';
    return { platform: 'tiktok', id, pageUrl: pageUrl || '', title: String(item.desc || '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'TikTok ' + id, author, thumb: v.cover || v.originCover || '', items };
  }

  /* ---------------------------- Instagram ---------------------------- */
  const IG_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function igShortcodeToId(code) {
    let id = 0n;
    for (const ch of String(code).slice(0, 11)) { const i = IG_ALPHABET.indexOf(ch); if (i < 0) return null; id = id * 64n + BigInt(i); }
    return id.toString();
  }
  async function resolveInstagram(url) {
    let u = url;
    if (/\/share\//.test(u)) { const r = await http(u); u = r.url || u; }
    if (/\/stories\//.test(u)) throw new Error('Stories need a login and aren’t supported. Posts and reels are.');
    const m = /\/(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/.exec(u);
    if (!m) throw new Error('Paste the link of a post or reel (instagram.com/p/… or /reel/…).');
    const code = m[1];
    let res = null, apiErr = '';
    // 1) Instagram's own web endpoint (best quality, carousels). Works when you're logged in to instagram.com in this browser.
    try {
      const id = igShortcodeToId(code);
      if (id) {
        const r = await http(`https://www.instagram.com/api/v1/media/${id}/info/`, { headers: { 'X-IG-App-ID': '936619743392459', 'X-ASBD-ID': '129477', 'X-Requested-With': 'XMLHttpRequest', Accept: '*/*' } });
        if (r.ok) { const j = await r.json(); res = parseInstagramApi(j, code); } else apiErr = String(r.status);
      }
    } catch (e) { apiErr = apiErr || 'x'; }
    // 2) public embed page (no login needed for public posts)
    if (!res || !res.items.length) {
      try { const { text } = await getText(`https://www.instagram.com/p/${code}/embed/captioned/`); res = parseInstagramEmbed(text, code); } catch { /* handled below */ }
    }
    if (!res || !res.items.length) throw new Error('Instagram didn’t give out this file. It may be private, or you’re logged out: log in to instagram.com in this browser and try again.');
    res.pageUrl = `https://www.instagram.com/p/${code}/`;
    return res;
  }
  function igItems(node, items, idx, total) {
    const suffix = total > 1 ? ` (${idx})` : '', tag = total > 1 ? ` ${idx}` : '';
    const vids = (node.video_versions || []).slice().sort((a, b) => (b.width * b.height || 0) - (a.width * a.height || 0));
    if (vids.length) {
      // Instagram keeps its best (up to 1080p) as separate DASH streams; use them when they beat the ready-made file
      try {
        const m = typeof node.video_dash_manifest === 'string' ? bestMux(dashFromMpd(node.video_dash_manifest)) : null;
        if (m && m.v.h > (vids[0].height || 0)) items.push(muxItem(m, 'Video' + tag, suffix, vids[0].url));
      } catch { /* plain files below */ }
      const seen = new Set();
      vids.forEach((v) => { const h = Math.min(v.width || 0, v.height || 0) || v.height || 0; if (seen.has(h) || seen.size >= 3) return; seen.add(h); items.push({ kind: 'video', ext: 'mp4', url: v.url, suffix, label: 'Video' + tag + (h ? ` · ${h}p` : '') + (seen.size === 1 && !items.some((x) => x.via === 'mux' && x.suffix === suffix) ? ' · best' : '') }); });
    } else {
      const c = node.image_versions2 && node.image_versions2.candidates && node.image_versions2.candidates[0];
      if (c && c.url) items.push({ kind: 'image', ext: 'jpg', url: c.url, suffix, label: 'Photo' + tag });
    }
  }
  function parseInstagramApi(j, code) {
    const it = j && j.items && j.items[0]; if (!it) return null;
    const items = [];
    const kids = it.carousel_media || [];
    if (kids.length) kids.forEach((k, i) => igItems(k, items, i + 1, kids.length)); else igItems(it, items, 1, 1);
    const cands = (it.image_versions2 && it.image_versions2.candidates) || (kids[0] && kids[0].image_versions2 && kids[0].image_versions2.candidates) || [];
    return { platform: 'instagram', id: code, title: String((it.caption && it.caption.text) || '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Instagram ' + code, author: it.user && it.user.username || '', thumb: (cands[Math.min(2, cands.length - 1)] || {}).url || '', items };
  }
  function deepFind(o, key, out = [], depth = 0) {
    if (!o || typeof o !== 'object' || depth > 14) return out;
    for (const k of Object.keys(o)) { if (k === key && typeof o[k] === 'string') out.push(o[k]); else deepFind(o[k], key, out, depth + 1); }
    return out;
  }
  function parseInstagramEmbed(html, code) {
    let vid = '', img = '', author = '', title = '';
    const cm = /"contextJSON":("(?:[^"\\]|\\.)*")/.exec(html);
    if (cm) {
      try {
        const ctx = JSON.parse(JSON.parse(cm[1]));
        vid = deepFind(ctx, 'video_url')[0] || ''; img = deepFind(ctx, 'display_url')[0] || '';
        author = deepFind(ctx, 'username')[0] || '';
        const cap = deepFind(ctx, 'text')[0]; if (cap) title = cap;
      } catch { /* regex fallback */ }
    }
    if (!vid) { const m = /\\*"video_url\\*":\\*"((?:[^"\\]|\\.)*?)\\*"/.exec(html); if (m) vid = unesc(m[1].replace(/\\+"?$/, '')); }
    if (!vid) { const m = /<video[^>]+src="([^"]+)"/i.exec(html); if (m) vid = htmlDecode(m[1]); }
    if (!img) { const m = /class="EmbeddedMediaImage"[^>]+src="([^"]+)"/i.exec(html); if (m) img = htmlDecode(m[1]); }
    const items = [];
    if (vid) items.push({ kind: 'video', ext: 'mp4', url: vid, label: 'Video' });
    else if (img) items.push({ kind: 'image', ext: 'jpg', url: img, label: 'Photo' });
    if (!items.length) return null;
    return { platform: 'instagram', id: code, title: String(title).replace(/\s+/g, ' ').trim().slice(0, 90) || 'Instagram ' + code, author, thumb: img, items };
  }

  /* ----------------------------- Facebook ----------------------------- */
  // Public videos / reels: the page carries direct file links. Never opens a tab.
  async function resolveFacebook(url, ctx) {
    let first;
    try {
      const { r, text } = await getText(url, { headers: { 'Accept-Language': 'en-US,en;q=0.9', Accept: 'text/html,application/xhtml+xml' } });
      return parseFacebook(text, r.url || url);
    } catch (e) { first = e; }
    if (ctx && ctx.viaTab) {
      try { return await ctx.viaTab('facebook', url); } catch (e) { if (e && e.code !== 'NOTAB') first = e; }
    }
    throw first;
  }
  // video data the Facebook page itself loaded (collected by hook-main.js), turned into download options
  function facebookInfo(rec, pageUrl) {
    const list = []; const seen = new Set();
    const push = (u, label, rank) => { if (typeof u !== 'string' || !/^https?:/.test(u) || seen.has(u)) return; seen.add(u); list.push({ url: u, label, rank }); };
    push(rec.hd, 'HD', 4);
    (rec.prog || []).forEach((p) => push(p.u, p.q === 'HD' ? 'HD' : 'SD', p.q === 'HD' ? 4 : 2));
    push(rec.sd, 'SD', 2);
    list.sort((a, b) => b.rank - a.rank);
    const mux = bestMux(rec.dash);
    const items = list.slice(0, 3).map((f, i) => ({ kind: 'video', ext: 'mp4', url: f.url, label: `Video · ${f.label}` + (i === 0 ? ' · best' : '') }));
    if (mux) items.unshift(muxItem(mux, 'Video', '', list[0] && list[0].url));
    if (!items.length) throw new Error('No video file found for this Facebook video.');
    const title = (document && document.title && !/^(facebook|\(\d+\) facebook)$/i.test(document.title.trim())) ? document.title.replace(/^\(\d+\)\s*/, '') : '';
    return { platform: 'facebook', id: rec.id || '', pageUrl, title: String(rec.title || title || 'Facebook video').replace(/\s+/g, ' ').trim().slice(0, 90), author: '', thumb: rec.thumb || '', items };
  }
  function parseFacebook(html, pageUrl) {
    const found = []; const seen = new Set();
    const push = (raw, label, rank) => { if (!raw) return; const u = unesc(raw); if (!/^https?:/.test(u) || seen.has(u)) return; seen.add(u); found.push({ url: u, label, rank }); };
    const grab = (key, label, rank) => { const re = new RegExp('"' + key + '":"((?:[^"\\\\]|\\\\.)*)"', 'g'); let m; while ((m = re.exec(html))) push(m[1], label, rank); };
    grab('browser_native_hd_url', 'HD', 4); grab('playable_url_quality_hd', 'HD', 4); grab('hd_src', 'HD', 4);
    const pr = /"progressive_url":"((?:[^"\\]|\\.)*)"/g; let pm;
    while ((pm = pr.exec(html))) { const q = /"quality":"(HD|SD)"/.exec(html.slice(pm.index, pm.index + 400)); push(pm[1], q ? q[1] : 'SD', q && q[1] === 'HD' ? 4 : 2); }
    grab('browser_native_sd_url', 'SD', 2); grab('playable_url', 'SD', 2); grab('sd_src', 'SD', 2);
    found.sort((a, b) => b.rank - a.rank);
    const items = found.slice(0, 3).map((f, i) => ({ kind: 'video', ext: 'mp4', url: f.url, label: `Video · ${f.label}` + (i === 0 ? ' · best' : '') }));
    // best quality: Facebook's separate DASH video + audio streams (up to 1080p), merged into one MP4
    try {
      const reps = [];
      const mp = /"dash_manifest":"((?:[^"\\]|\\.)*)"/g; let dm;
      while ((dm = mp.exec(html))) { const x = unesc(dm[1]); if (x.indexOf('<MPD') >= 0) reps.push(...dashFromMpd(x)); }
      const ro = /\{[^{}]*"base_url":"(?:[^"\\]|\\.)*"[^{}]*\}/g; let om;
      while ((om = ro.exec(html))) { try { const o = JSON.parse(om[0]); reps.push({ u: o.base_url, k: kindOf(o.mime_type || o.mimeType || '', o.codecs), w: +o.width || 0, h: +o.height || 0, bw: +o.bandwidth || 0, c: String(o.codecs || '') }); } catch { /* skip */ } }
      const mux = bestMux(reps.filter((r) => /^https?:/.test(r.u)));
      if (mux) { items.unshift(muxItem(mux, 'Video', '', found[0] && found[0].url)); if (items[1]) items[1].label = items[1].label.replace(' · best', ''); }
    } catch { /* progressive files stay */ }
    if (!items.length) {
      if (/log in|login_form|checkpoint/i.test(html.slice(0, 200000)) && !/video/i.test(pageUrl)) throw new Error('Facebook is asking for a login. Log in to facebook.com in this browser and try again.');
      throw new Error('No video file found. This video is probably private, or Facebook only serves it in a format that can’t be saved directly.');
    }
    let thumb = meta(html, 'og:image');
    if (!thumb) for (const re of [/"preferred_thumbnail":\{"image":\{"uri":"((?:[^"\\]|\\.)*)"/, /"thumbnailImage":\{"uri":"((?:[^"\\]|\\.)*)"/, /"previewImage":\{"uri":"((?:[^"\\]|\\.)*)"/, /"poster":"((?:[^"\\]|\\.)*)"/]) { const m = re.exec(html); if (m) { thumb = unesc(m[1]); break; } }
    const pageTitle = htmlDecode((/<title[^>]*>([^<]*)<\/title>/i.exec(html) || [])[1] || '');
    const title = meta(html, 'og:title') || meta(html, 'og:description') || (/^facebook$/i.test(pageTitle.trim()) ? '' : pageTitle);
    return { platform: 'facebook', id: (/(?:v=|videos\/|reel\/)(\d+)/.exec(pageUrl) || [])[1] || '', pageUrl, title: title.replace(/\s+/g, ' ').trim().slice(0, 90) || 'Facebook video', author: '', thumb, items };
  }

  /* ----------------------------- entry ----------------------------- */
  // ctx.viaTab(platform, url) (optional): ask an already-open tab of that site to read the page from inside. Never opens one.
  async function resolve(text, ctx) {
    const d = detect(text);
    if (!d) throw new Error('That doesn’t look like a link I support. Paste a link from YouTube, Instagram, Facebook, TikTok or X.');
    switch (d.platform) {
      case 'x': return resolveX(d.url);
      case 'tiktok': return resolveTikTok(d.url, ctx);
      case 'instagram': return resolveInstagram(d.url);
      case 'facebook': return resolveFacebook(d.url, ctx);
      default: throw new Error('YouTube downloads run inside the video page.');
    }
  }

  root.DLResolvers = { dashFromMpd, bestMux, tikTokApi, detect, resolve, parseX, parseTikTok, parseTikTokItem: tikTokInfo, tikTokPaths, facebookInfo, parseInstagramApi, parseInstagramEmbed, parseFacebook, igShortcodeToId, extractUrl };
})(typeof self !== 'undefined' ? self : globalThis);
