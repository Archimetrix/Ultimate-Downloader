/*
 * Downloader - per-video download button for TikTok, Facebook, Instagram and X.
 * One small round button sits in a corner of every video you can see (shows when the pointer is over
 * the video). One click saves the best quality. Nothing is opened in the background. Apache-2.0.
 */
(() => {
  'use strict';
  const R = self.DLResolvers;
  if (!R || window.__dlSites) return; window.__dlSites = true;
  const h = location.hostname;
  const SITE = /(^|\.)tiktok\.com$/.test(h) ? 'tiktok' : /(^|\.)facebook\.com$/.test(h) ? 'facebook' : /(^|\.)instagram\.com$/.test(h) ? 'instagram' : /(^|\.)(x|twitter)\.com$/.test(h) ? 'x' : '';
  if (!SITE) return;

  // Button spot per site, chosen to sit clear of each site's own controls (a = anchor corner, dx/dy = gap from it):
  //  TikTok, X: top-right corner. Instagram: bottom-right, just left of the mute button.
  //  Facebook: top-right, just under the search button of the reels viewer.
  const POS = { tiktok: { a: 'tr', dx: 12, dy: 12 }, x: { a: 'tr', dx: 12, dy: 12 }, instagram: { a: 'br', dx: 56, dy: 16 }, facebook: { a: 'tr', dx: 18, dy: 66 } }[SITE];
  const MIN_W = 180, MIN_H = 120;

  /* ---- settings from the popup (Settings gear) ---- */
  const DEF = { sites: { instagram: true, facebook: true, tiktok: true, x: true }, quality: 'best', showBtn: true };
  let S = DEF;
  const mergeS = (v) => ({ ...DEF, ...(v || {}), sites: { ...DEF.sites, ...((v && v.sites) || {}) } });
  try { chrome.storage.local.get('ugSettings').then((r) => { S = mergeS(r.ugSettings); refresh(); }, () => {}); } catch { /* keep defaults */ }
  const enabled = () => S.showBtn !== false && S.sites[SITE] !== false;
  // Stories are not supported: no button there
  const onStory = () => /^\/stories\//.test(location.pathname);

  const send = (m) => new Promise((res) => {
    try { chrome.runtime.sendMessage(m, (r) => { void chrome.runtime.lastError; res(r); }); }
    catch { res({ ok: false, error: 'The extension was reloaded. Refresh this page.' }); }
  });

  /* ---- a paste-link request from the popup, answered from inside this page (your real session) ---- */
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || msg.type !== 'x:inpage' || sender.id !== chrome.runtime.id) return;
    const known = lookupKnown(msg.url);
    (known ? Promise.resolve(known) : R.resolve(sameOrigin(msg.url))).then((info) => reply({ ok: true, info }), (e) => reply({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  });
  function sameOrigin(url) { try { const u = new URL(url); if (/^(www\.|web\.|m\.)?(facebook|tiktok)\.com$/.test(u.hostname)) u.host = location.host; return u.href; } catch { return url; } }
  function lookupKnown(url) {
    try {
      if (SITE === 'tiktok') { const id = (/\/video\/(\d+)/.exec(url) || [])[1]; if (id && TT.has(id)) return R.parseTikTokItem(TT.get(id), url); }
      if (SITE === 'facebook') { const id = fbId(url); if (id && FB.has(id)) return R.facebookInfo(FB.get(id), url); }
    } catch { /* fall back to reading the page */ }
    return null;
  }

  /* ---- video data the page loaded itself (TikTok, Facebook) ---- */
  const TT = new Map(), TTP = new Map(), FB = new Map();
  const cap = (m, n) => { while (m.size > n) m.delete(m.keys().next().value); };
  document.addEventListener('__dl_items', (e) => {
    try {
      const d = JSON.parse(e.detail);
      if (d.site === 'tiktok') for (const it of d.items) { TT.set(it.id, it); for (const p of R.tikTokPaths(it)) TTP.set(p, it.id); }
      else for (const it of d.items) FB.set(it.id, it);
      cap(TT, 400); cap(TTP, 3000); cap(FB, 400);
    } catch { /* ignore */ }
  });

  /* ---- which post does this <video> belong to? ---- */
  const vsrc = (v) => [v.currentSrc, v.src, ...[...v.querySelectorAll('source')].map((s) => s.src)].filter((u) => /^https?:/.test(u || ''));
  const visibleCount = () => { let n = 0; for (const o of vids.values()) if (o.vis) n++; return n; };
  // The post a video belongs to: look inside its own <article> first (feeds), then climb a few levels.
  // Prefers the timestamp link (that is always the post's own permalink).
  function linkIn(scope, re) {
    let best = null;
    for (const a of scope.querySelectorAll('a[href]')) {
      if (!re.test(a.getAttribute('href') || '')) continue;
      if (a.querySelector('time')) return a.href;
      if (!best) best = a.href;
    }
    return best;
  }
  // some sites hide the link until you hover it: fall back to the id written anywhere in the post's markup
  const HTML_ID = {
    instagram: /\/(?:p|reels?|tv)\/([A-Za-z0-9_-]{6,})/, x: /\/status\/(\d{8,})/, tiktok: /\/video\/(\d{8,})/,
    fbVideo: /(?:\/videos\/(?:[^/?#"'\\]+\/)?|\/reel\/|[?&]v=)(\d{8,})/,
  };
  function linkFromMarkup(scope, key) {
    try {
      const m = HTML_ID[key].exec(scope.innerHTML.slice(0, 400000)); if (!m) return null;
      const id = m[1];
      if (key === 'instagram') return `https://www.instagram.com/p/${id}/`;
      if (key === 'x') return `https://x.com/i/status/${id}`;
      if (key === 'tiktok') return `https://www.tiktok.com/@i/video/${id}`;
      return `https://www.facebook.com/watch/?v=${id}`;
    } catch { return null; }
  }
  function findLink(el, re, key) {
    const art = el.closest('article, [role="article"]');
    if (art) { const l = linkIn(art, re); if (l) return l; }
    let n = el.parentElement;
    for (let i = 0; n && i < 40; i++, n = n.parentElement) {
      if (n.querySelectorAll('video').length > 1) break; // reached the list, not the post
      const l = linkIn(n, re); if (l) return l;
    }
    if (art && key && HTML_ID[key]) return linkFromMarkup(art, key);
    return null;
  }
  const PAT = {
    tiktok: /\/@[^/]+\/video\/\d+/,
    x: /\/status\/\d+/,
    instagram: /\/(?:p|reels?|tv)\/[A-Za-z0-9_-]+/,
    fbVideo: /(?:\/videos\/(?:[^/?#]+\/)?\d+|\/reel\/\d+|\/watch\/?\?(?:[^#]*&)?v=\d+|\/video\.php\?v=\d+)/,
    fbPost: /\/(?:posts|permalink\.php|story\.php|share\/[vrp])/,
  };
  function permalink(v, key) {
    const re = PAT[key || SITE];
    if (re.test(location.pathname + location.search) && visibleCount() <= 1) return location.href;
    return findLink(v, re, key || SITE) || (re.test(location.pathname + location.search) ? location.href : null);
  }
  const fbId = (u) => (/(?:videos\/(?:[^/?#]+\/)?|reel\/|[?&]v=)(\d+)/.exec(u) || [])[1];

  // TikTok marks each player with the video id (xgwrapper-<n>-<id>, data attributes, links)
  function tiktokDomId(v) {
    let n = v;
    for (let i = 0; n && i < 16; i++, n = n.parentElement) {
      const bag = [n.id, n.getAttribute && n.getAttribute('data-video-id'), n.getAttribute && n.getAttribute('data-e2e-vid')].join(' ');
      const m = /(\d{17,20})/.exec(bag); if (m) return m[1];
    }
    const l = findLink(v, PAT.tiktok); const m2 = l && /\/video\/(\d+)/.exec(l); if (m2) return m2[1];
    const m3 = /\/video\/(\d+)/.exec(location.pathname); return m3 ? m3[1] : '';
  }
  // Facebook swaps a post's real link into its timestamp only when the pointer is over it: make it do that.
  async function revealLinks(v) {
    const art = v.closest('[role="article"], article'); if (!art) return;
    let n = 0;
    for (const a of art.querySelectorAll('a[href]')) {
      if (++n > 40) break;
      for (const t of ['mouseover', 'pointerover', 'mouseenter', 'focusin']) { try { a.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })); } catch { /* ignore */ } }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  // the post's markup carries its video id: match it against the ids the page itself loaded
  function idFromMarkup(v) {
    try {
      let scope = v.closest('[role="article"], article'), n = v.parentElement;
      if (!scope) { scope = v.parentElement; for (let i = 0; n && i < 30; i++, n = n.parentElement) { if (n.querySelectorAll('video').length > 1) break; scope = n; } }
      const html = scope.innerHTML.slice(0, 600000);
      for (const m of html.matchAll(/\d{12,20}/g)) if (FB.has(m[0])) return m[0];
    } catch { /* ignore */ }
    return null;
  }
  async function getInfo(v) {
    if (SITE === 'tiktok') {
      const vid = tiktokDomId(v);
      if (vid && TT.has(vid)) return R.parseTikTokItem(TT.get(vid), `https://www.tiktok.com/@i/video/${vid}`);
      if (vid) { try { return await R.resolve(`${location.origin}/@i/video/${vid}`); } catch (e) { var idErr = e; } }
      const srcs = vsrc(v);
      for (const s of srcs) { try { const id = TTP.get(new URL(s).pathname); if (id && TT.has(id)) return R.parseTikTokItem(TT.get(id), (permalink(v) || location.href)); } catch { /* next */ } }
      const link = permalink(v); let err;
      if (link) { try { return await R.resolve(sameOrigin(link)); } catch (e) { err = e; } }
      if (srcs.length) { // last resort: the very file this player is playing
        const d = document.querySelector('[data-e2e="video-desc"], [data-e2e="browse-video-desc"]');
        return { platform: 'tiktok', id: '', pageUrl: location.href, title: ((d && d.textContent) || 'TikTok video').trim().slice(0, 90), author: '', thumb: v.poster || '', items: [{ via: 'fetch', kind: 'video', ext: 'mp4', url: srcs[0], label: 'Video' }] };
      }
      throw err || idErr || new Error('Couldn’t find this video’s file (' + TT.size + ' videos seen on this page' + (vid ? ', id ' + vid : ', id not found') + '). Open the video on its own page and try again.');
    }
    if (SITE === 'facebook') {
      const find = () => permalink(v, 'fbVideo') || findLink(v, PAT.fbPost);
      let link = find();
      if (!link || !fbId(link)) { await revealLinks(v); link = find() || link; }
      let id = link && fbId(link);
      if (!id || !FB.has(id)) id = idFromMarkup(v) || id; // ids the page's own data knows, found in this post's markup
      if (id && FB.has(id)) return R.facebookInfo(FB.get(id), link || `https://www.facebook.com/watch/?v=${id}`);
      if (!link && id) link = `https://www.facebook.com/watch/?v=${id}`;
      if (!link) throw new Error('Couldn’t tell which video this is. Play it for a second and try again, or open it (click its time) and use the button there.');
      return R.resolve(sameOrigin(link));
    }
    const link = permalink(v);
    if (!link) throw new Error('Couldn’t tell which post this video is from. Open the post and try again.');
    const r = await send({ type: 'c:resolve', url: link });
    if (!r || !r.ok) throw new Error((r && r.error) || 'Something went wrong.');
    return r.info;
  }
  // best quality of each video (or photo) in the post
  function pick(info) {
    const g = new Map();
    for (const it of info.items) { const k = it.kind + '|' + (it.suffix || ''); if (!g.has(k)) g.set(k, it); }
    const all = [...g.values()], vid = all.filter((i) => i.kind === 'video'), img = all.filter((i) => i.kind === 'image');
    return vid.length ? vid : img.length ? img : all;
  }

  /* ---- UI (inside a shadow root, so no site style can touch it) ---- */
  const BTN_CSS = `    .b{position:absolute;left:0;top:0;width:30px;height:30px;padding:0;border-radius:50%;border:1px solid rgba(255,255,255,.35);background:rgba(18,18,22,.66);color:#fff;
       display:grid;place-items:center;cursor:pointer;opacity:0;pointer-events:none;transition:opacity .15s,background .15s,transform .15s;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
    .b.show{opacity:.9;pointer-events:auto}
    .b:hover{background:#5b6cff;transform:scale(1.08)}
    .b svg{width:16px;height:16px;fill:currentColor}
    .b.busy svg{display:none}.b.busy::after{content:"";width:14px;height:14px;border-radius:50%;border:2px solid #fff6;border-top-color:#fff;animation:s .7s linear infinite}
    .b.ok{background:#2fbf80}.b.err{background:#ff5d6c}
    @keyframes s{to{transform:rotate(360deg)}}
`;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    .m{position:fixed;left:0;top:0;min-width:190px;max-width:260px;max-height:min(60vh,360px);overflow:auto;padding:6px;border-radius:12px;background:#17171c;color:#fff;border:1px solid #ffffff22;
       box-shadow:0 10px 30px rgba(0,0,0,.5);font:600 13px/1.3 system-ui,sans-serif;display:none;pointer-events:auto}
    .m.on{display:block}
    .m h4{margin:2px 6px 6px;font:700 11px system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#9a9aa8}
    .m button{display:flex;width:100%;justify-content:space-between;gap:10px;align-items:center;padding:8px 10px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer;text-align:left}
    .m button:hover{background:#2a2a33}.m button i{font-style:normal;color:#9a9aa8;font-weight:500;font-size:11.5px}
    .t{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);max-width:min(420px,86vw);padding:9px 14px;border-radius:10px;background:#17171c;color:#fff;font:600 13px/1.35 system-ui,sans-serif;
       box-shadow:0 6px 24px rgba(0,0,0,.4);opacity:0;pointer-events:none;transition:opacity .2s}
    .t.on{opacity:1}.t.bad{background:#b3261e}
  </style><div class="t"></div>`;
  const menu = document.createElement('div'); menu.className = 'm'; root.append(menu);
  const closeMenu = () => menu.classList.remove('on');
  document.addEventListener('pointerdown', (e) => { if (menu.classList.contains('on') && !e.composedPath().includes(host)) closeMenu(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); }, true);
  // "Ask me each time": let the person choose from every file found for this post
  function choose(info, btn) {
    return new Promise((resolve) => {
      menu.textContent = '';
      const h = document.createElement('h4'); h.textContent = 'Choose quality'; menu.append(h);
      info.items.forEach((it) => {
        const b = document.createElement('button'); b.type = 'button';
        const a = document.createElement('span'); a.textContent = it.label;
        const k = document.createElement('i'); k.textContent = (it.ext || '').toUpperCase();
        b.append(a, k);
        b.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); resolve([it]); });
        menu.append(b);
      });
      const r = btn.getBoundingClientRect(), w = 230;
      const left = r.right + 8 + w > innerWidth ? Math.max(8, r.left - w - 8) : r.right + 8;
      menu.style.transform = `translate(${Math.round(left)}px,${Math.round(Math.max(8, Math.min(r.top, innerHeight - 280)))}px)`;
      menu.classList.add('on');
      const watch = setInterval(() => { if (!menu.classList.contains('on')) { clearInterval(watch); resolve(null); } }, 250);
    });
  }
  const toastEl = root.querySelector('.t'); let toastT = 0;
  function toast(text, bad) { toastEl.textContent = text; toastEl.classList.toggle('bad', !!bad); toastEl.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), bad ? 6000 : 3500); }
  const ICON = '<svg viewBox="0 0 24 24"><path d="M12 3a1 1 0 0 1 1 1v9.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 1 1 1.4-1.4l3.3 3.3V4a1 1 0 0 1 1-1zM5 19h14a1 1 0 1 1 0 2H5a1 1 0 1 1 0-2z"/></svg>';

  const vids = new Map(); // video -> { anchor, btn, box, vis, ro }
  // Visibility only changes when a video enters/leaves the screen: no per-frame work, nothing on scroll.
  const io = new IntersectionObserver((es) => { for (const e of es) { const o = vids.get(e.target); if (o) { o.vis = e.isIntersecting && e.intersectionRatio > 0.3; place(e.target, o); } } }, { threshold: [0, 0.3, 0.6] });

  function setState(btn, cls, ms) { btn.classList.remove('busy', 'ok', 'err'); if (cls) btn.classList.add(cls); if (ms) setTimeout(() => btn.classList.remove(cls), ms); }
  const watching = new Map(); // job id -> button
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === 'local' && c.ugSettings) { S = mergeS(c.ugSettings.newValue); refresh(); }
    if (area !== 'local' || !c.xJobs || !watching.size) return;
    for (const j of c.xJobs.newValue || []) {
      const btn = watching.get(j.id); if (!btn) continue;
      if (j.status === 'done') { watching.delete(j.id); setState(btn, 'ok', 2500); toast('Saved to Downloads/Downloader'); }
      else if (j.status === 'error' || j.status === 'cancelled') { watching.delete(j.id); setState(btn, 'err', 3000); toast(j.message || 'Download failed.', true); }
    }
  });

  async function click(v, btn) {
    if (btn.classList.contains('busy')) return;
    setState(btn, 'busy'); toast('Getting the video…');
    try {
      const info = await getInfo(v);
      let picks;
      if (S.quality === 'ask' && info.items.length > 1) {
        setState(btn, null); toast('Pick a quality');
        picks = await choose(info, btn);
        if (!picks) { toastEl.classList.remove('on'); return; }
        setState(btn, 'busy');
      } else picks = pick(info); // highest quality of each video / photo (resolvers list the best first)
      let started = 0, lastErr = '';
      for (const item of picks) {
        const r = await send({ type: 'c:download', info, item });
        if (r && r.ok) { started++; watching.set(r.id, btn); } else lastErr = (r && r.error) || 'Chrome refused the download.';
      }
      if (!started) throw new Error(lastErr);
      toast(picks.length > 1 ? `Saving ${picks.length} files…` : 'Saving…');
      setTimeout(() => { if (btn.classList.contains('busy') && ![...watching.values()].includes(btn)) setState(btn, null); }, 1000);
    } catch (e) { setState(btn, 'err', 3000); toast((e && e.message) || 'Something went wrong.', true); }
    // keep the spinner while a file is still being saved; clear it if nothing is running
    if (![...watching.values()].includes(btn)) btn.classList.remove('busy');
  }

  // The button lives INSIDE the video's own positioned container, so the browser scrolls it together
  // with the video (compositor-smooth, no JavaScript while scrolling). Its offset is worked out only when
  // something changes: the video resizes, enters the screen, or the page re-renders.
  function boxFor(v) {
    const vr = v.getBoundingClientRect();
    let n = v.parentElement;
    for (let i = 0; n && i < 10 && n !== document.body; i++, n = n.parentElement) {
      if (getComputedStyle(n).position === 'static') continue;
      const r = n.getBoundingClientRect();
      if (r.left <= vr.left + 2 && r.top <= vr.top + 2 && r.right >= vr.right - 2 && r.bottom >= vr.bottom - 2) return n;
    }
    return v.parentElement;
  }
  const anchors = new Map(); // our in-page anchors -> { v, btn }
  function attach(v) {
    const anchor = document.createElement('div');
    anchor.style.cssText = 'all:initial;position:absolute;left:0;top:0;width:0;height:0;overflow:visible;z-index:2147483646;pointer-events:none;display:none';
    const ar = anchor.attachShadow({ mode: 'closed' });
    ar.innerHTML = `<style>${BTN_CSS}</style>`;
    const btn = document.createElement('button');
    btn.className = 'b'; btn.type = 'button'; btn.title = 'Download this video'; btn.innerHTML = ICON;
    for (const ev of ['pointerdown', 'mousedown', 'mouseup', 'pointerup', 'dblclick']) btn.addEventListener(ev, (e) => e.stopPropagation());
    btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); click(v, btn); });
    ar.append(btn);
    const o = { anchor, btn, box: null, vis: false, ro: null };
    anchors.set(anchor, { v, btn });
    vids.set(v, o);
    o.ro = new ResizeObserver(() => place(v, o)); o.ro.observe(v);
    io.observe(v);
    mount(v, o);
  }
  function mount(v, o) {
    const box = boxFor(v); if (!box) return;
    o.box = box; o.lifted = false; o.topOk = false;
    if (o.anchor.parentNode !== box) box.append(o.anchor);
    place(v, o);
  }
  function place(v, o, quiet) {
    const off = !enabled() || onStory();
    const box = o.box;
    if (off || !o.vis || !box || !o.anchor.isConnected) { o.anchor.style.display = 'none'; return; }
    const r = v.getBoundingClientRect();
    if (r.width < MIN_W || r.height < MIN_H) { o.anchor.style.display = 'none'; return; }
    o.anchor.style.display = ''; // measure from the anchor itself: it sits at the top-left of whatever box really contains it
    const c = o.anchor.getBoundingClientRect();
    const vTop = Math.max(r.top, 0), vBot = Math.min(r.bottom, innerHeight);
    const top = (POS.a === 'br' ? vBot - POS.dy - 30 : vTop + POS.dy) - c.top;
    const left = Math.min(r.right, innerWidth) - POS.dx - 30 - c.left;
    o.btn.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px)`;
    if (!quiet) schedHover();
  }
  // Our button can be painted above the site's transparent overlay yet still sit in a lower stacking context,
  // so clicks go to the overlay (Instagram: pause). Check what is really on top at the button and, if it is not
  // us, move the anchor up one level at a time until it is.
  function liftIfCovered(v, o) {
    const bt = o.btn; bt.style.pointerEvents = 'auto';
    try {
      for (let i = 0; i < 12; i++) {
        const r = bt.getBoundingClientRect(); if (!r.width) return;
        const top = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)[0];
        if (top === o.anchor) { o.topOk = true; return; }
        const p = o.anchor.parentElement && o.anchor.parentElement.parentElement;
        if (!p || p === document.documentElement) return;
        p.append(o.anchor); o.box = p; o.lifted = true; place(v, o, true);
      }
    } finally { bt.style.pointerEvents = ''; }
  }
  let px = -1, py = -1, hr = 0;
  function hover() {
    hr = 0;
    for (const [v, o] of vids) {
      if (!o.vis || o.anchor.style.display === 'none') { o.btn.classList.remove('show'); continue; }
      const r = v.getBoundingClientRect();
      const near = px >= r.left && px <= r.right && py >= r.top && py <= r.bottom;
      if (near && !o.topOk) liftIfCovered(v, o);
      o.btn.classList.toggle('show', near || o.btn.matches(':hover') || /\b(busy|ok|err)\b/.test(o.btn.className));
    }
  }
  const schedHover = () => { if (!hr) hr = requestAnimationFrame(hover); };
  document.addEventListener('pointermove', (e) => { px = e.clientX; py = e.clientY; schedHover(); }, { capture: true, passive: true });
  document.addEventListener('mouseleave', () => { px = py = -1; schedHover(); }, true);
  function refresh() {
    for (const [v, o] of vids) { if (!enabled() || onStory()) closeMenu(); place(v, o); }
    schedHover();
  }
  function scan() {
    for (const v of document.querySelectorAll('video')) if (!vids.has(v)) attach(v);
    for (const [v, o] of vids) {
      if (!v.isConnected) { anchors.delete(o.anchor); o.anchor.remove(); o.ro.disconnect(); io.unobserve(v); vids.delete(v); continue; }
      if (!o.anchor.isConnected || (!o.lifted && boxFor(v) !== o.box)) mount(v, o); else place(v, o);
    }
  }

  // The button lives inside the site's own page, so the site's click handlers (Instagram: "click = pause")
  // would also see our clicks. A window-level capture listener runs before all of them: when the event is
  // on our button we handle it here and stop it from travelling any further.
  for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend']) {
    window.addEventListener(t, (e) => {
      let hit = null;
      for (const n of e.composedPath()) { if (anchors.has(n)) { hit = anchors.get(n); break; } }
      if (!hit) return;
      e.stopImmediatePropagation();
      if (t === 'click') { e.preventDefault(); click(hit.v, hit.btn); }
    }, true);
  }

  // a single cheap re-check after scrolling stops or the window changes (never while scrolling)
  let st = 0; const later = () => { clearTimeout(st); st = setTimeout(refresh, 160); };
  addEventListener('scroll', later, { capture: true, passive: true });
  addEventListener('resize', later, { passive: true });
  addEventListener('popstate', () => setTimeout(scan, 100));

  let mt = 0;
  new MutationObserver(() => { clearTimeout(mt); mt = setTimeout(scan, 350); }).observe(document.documentElement, { childList: true, subtree: true });
  (document.body || document.documentElement).appendChild(host);
  // a few early passes for pages that build their players late
  scan(); setTimeout(scan, 1500); setTimeout(scan, 4000);
  // the page may remove our host on a full re-render: put it back
  setInterval(() => { if (!host.isConnected) (document.body || document.documentElement).appendChild(host); }, 3000);
})();
