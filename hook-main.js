/*
 * Downloader - page data collector (TikTok, Facebook). Runs in the page itself.
 * Watches the site's OWN data responses (the ones its player already loads) and hands the video
 * file links to sites.js. Makes no requests of its own and never opens anything. Apache-2.0.
 */
(() => {
  'use strict';
  if (window.__dlHook) return; window.__dlHook = true;
  const h = location.hostname;
  const site = /(^|\.)tiktok\.com$/.test(h) ? 'tiktok' : /(^|\.)facebook\.com$/.test(h) ? 'facebook' : '';
  if (!site) return;

  const emit = (items) => {
    if (!items.length) return;
    try { document.dispatchEvent(new CustomEvent('__dl_items', { detail: JSON.stringify({ site, items }) })); } catch { /* ignore */ }
  };

  /* --- TikTok: any object that looks like one video's data --- */
  const ttMin = (o) => {
    const v = o.video || {};
    return {
      id: o.id, desc: o.desc,
      author: o.author && typeof o.author === 'object' ? { uniqueId: o.author.uniqueId, nickname: o.author.nickname } : o.author,
      video: {
        cover: v.cover, originCover: v.originCover, playAddr: v.playAddr, downloadAddr: v.downloadAddr,
        PlayAddrStruct: v.PlayAddrStruct && { UrlList: v.PlayAddrStruct.UrlList },
        bitrateInfo: (v.bitrateInfo || []).map((b) => ({ Bitrate: b.Bitrate, CodecType: b.CodecType, PlayAddr: { UrlList: b.PlayAddr && b.PlayAddr.UrlList, Height: b.PlayAddr && b.PlayAddr.Height } })),
      },
      imagePost: o.imagePost && { images: (o.imagePost.images || []).map((i) => ({ imageURL: i.imageURL && { urlList: i.imageURL.urlList } })) },
      music: o.music && { playUrl: typeof o.music.playUrl === 'string' ? o.music.playUrl : '' },
    };
  };
  function scanTT(o, out, d) {
    if (!o || typeof o !== 'object' || d > 12) return;
    if (Array.isArray(o)) { for (const x of o) scanTT(x, out, d + 1); return; }
    const v = o.video;
    if (typeof o.id === 'string' && /^\d+$/.test(o.id) && ((v && typeof v === 'object' && (v.playAddr || v.bitrateInfo || v.downloadAddr || v.PlayAddrStruct)) || (o.imagePost && o.imagePost.images))) out.push(ttMin(o));
    for (const k in o) { const x = o[k]; if (x && typeof x === 'object') scanTT(x, out, d + 1); }
  }

  /* --- Facebook: video nodes carry the file links next to their id --- */
  function scanFB(o, out, d) {
    if (!o || typeof o !== 'object' || d > 40) return;
    if (Array.isArray(o)) { for (const x of o) scanFB(x, out, d + 1); return; }
    if (typeof o.id === 'string' && /^\d+$/.test(o.id) && (o.browser_native_hd_url || o.browser_native_sd_url || o.playable_url || o.playable_url_quality_hd || o.progressive_urls || o.dash_manifest || o.all_video_dash_prefetch_representations)) {
      out.push({
        id: o.id, hd: o.browser_native_hd_url || o.playable_url_quality_hd || '', sd: o.browser_native_sd_url || o.playable_url || '',
        prog: (o.progressive_urls || []).map((p) => ({ u: p && p.progressive_url, q: p && p.metadata && p.metadata.quality })).filter((p) => p.u),
        dash: dashOf(o),
        thumb: (o.preferred_thumbnail && o.preferred_thumbnail.image && o.preferred_thumbnail.image.uri) || '',
      });
    }
    for (const k in o) { const x = o[k]; if (x && typeof x === 'object') scanFB(x, out, d + 1); }
  }

  // separate video + audio streams (Facebook's best quality) found anywhere inside one video node
  const kindOf = (m, c) => (/audio/i.test(m) || /^(mp4a|opus)/i.test(c || '')) ? 'a' : (/video/i.test(m) || /^(avc|hvc|hev|vp0?9|av01)/i.test(c || '')) ? 'v' : '';
  function mpd(xml) {
    const out = []; const sets = /<AdaptationSet([^>]*)>([\s\S]*?)<\/AdaptationSet>/g; let sm;
    while ((sm = sets.exec(xml))) {
      const reps = /<Representation([^>]*?)(?:\/>|>([\s\S]*?)<\/Representation>)/g; let rm;
      while ((rm = reps.exec(sm[2]))) {
        const at = (n) => { const m = new RegExp('\\b' + n + '="([^"]*)"').exec(rm[1] + ' ' + sm[1]); return m ? m[1] : ''; };
        const b = /<BaseURL[^>]*>([^<]+)<\/BaseURL>/.exec(rm[2] || ''); if (!b) continue;
        out.push({ u: b[1].replace(/&amp;/g, '&').trim(), k: kindOf(at('mimeType') || at('contentType'), at('codecs')), w: +at('width') || 0, h: +at('height') || 0, bw: +at('bandwidth') || 0, c: at('codecs') });
      }
    }
    return out;
  }
  function dashOf(node) {
    const reps = [];
    (function w(o, d) {
      if (!o || typeof o !== 'object' || d > 9) return;
      if (Array.isArray(o)) { for (const x of o) w(x, d + 1); return; }
      if (typeof o.base_url === 'string' && /^https?:/.test(o.base_url)) reps.push({ u: o.base_url, k: kindOf(String(o.mime_type || o.mimeType || ''), o.codecs), w: +o.width || 0, h: +o.height || 0, bw: +o.bandwidth || 0, c: String(o.codecs || '') });
      for (const k in o) { const x = o[k]; if (typeof x === 'string' && x.length > 200 && x.indexOf('<MPD') >= 0) reps.push(...mpd(x)); else if (x && typeof x === 'object') w(x, d + 1); }
    })(node, 0);
    return reps;
  }
  const FB_HINT = /browser_native|playable_url|progressive_url|base_url|dash_manifest/;
  function handle(text) {
    try {
      const out = [];
      if (site === 'tiktok') { if (text.charCodeAt(0) === 123 || text.charCodeAt(0) === 91) scanTT(JSON.parse(text), out, 0); }
      else if (FB_HINT.test(text)) {
        for (const line of text.split('\n')) { const t = line.replace(/^for \(;;\);/, '').trim(); if (t && FB_HINT.test(t)) { try { scanFB(JSON.parse(t), out, 0); } catch { /* not json */ } } }
      }
      emit(out);
    } catch { /* never break the page */ }
  }
  const wanted = (u) => (site === 'tiktok' ? /\/api\//.test(u) : /graphql|\/api\/|ajax/.test(u));

  const nativeFetch = window.fetch;
  window.fetch = function (...a) {
    const p = nativeFetch.apply(this, a);
    try {
      const u = String((a[0] && a[0].url) || a[0] || '');
      if (wanted(u)) p.then((r) => { try { r.clone().text().then(handle, () => {}); } catch { /* ignore */ } }, () => {});
    } catch { /* ignore */ }
    return p;
  };
  const xOpen = XMLHttpRequest.prototype.open, xSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u, ...r) { try { this.__dlu = String(u); } catch { /* ignore */ } return xOpen.call(this, m, u, ...r); };
  XMLHttpRequest.prototype.send = function (...a) {
    try { if (this.__dlu && wanted(this.__dlu)) this.addEventListener('load', () => { try { if (!this.responseType || this.responseType === 'text') handle(this.responseText); } catch { /* ignore */ } }); } catch { /* ignore */ }
    return xSend.apply(this, a);
  };

  // data the page shipped inside its own HTML
  const scanDom = () => {
    try {
      const out = [];
      for (const s of document.querySelectorAll('script[type="application/json"], script#SIGI_STATE')) {
        const t = s.textContent || '';
        if (site === 'tiktok' ? /playAddr|bitrateInfo|imagePost/.test(t) : FB_HINT.test(t)) { try { (site === 'tiktok' ? scanTT : scanFB)(JSON.parse(t), out, 0); } catch { /* ignore */ } }
      }
      emit(out);
    } catch { /* ignore */ }
  };
  document.addEventListener('DOMContentLoaded', scanDom);
  window.addEventListener('load', () => setTimeout(scanDom, 1200));
})();
