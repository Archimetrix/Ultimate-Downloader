// Ultimate Downloader - "All Available Socials" tab + gear settings: paste a link, pick a file, save it. Apache-2.0.
(() => {
  const $ = (s) => document.querySelector(s);
  const R = globalThis.DLResolvers;
  const NAMES = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', x: 'X' };
  const HINTS = {
    youtube: 'YouTube has its own tab. I’ll open this video; use the download button in its player.',
    instagram: 'Public posts and reels. Log in to instagram.com in this browser for best results. Or use the small button on any video.',
    facebook: 'Public videos and reels. Keep a Facebook tab open for best results, or use the small button on the video itself.',
    tiktok: 'Public videos and photo posts. Keep a TikTok tab open for best results, or use the small button on the video itself.',
    x: 'Videos, GIFs and photos from public posts. No login needed. Or use the small button on any video.',
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const SITES = ['instagram', 'facebook', 'tiktok', 'x'];
  const DEF = { sites: { instagram: true, facebook: true, tiktok: true, x: true }, quality: 'best', showBtn: true, remember: true };
  const mergeS = (v) => ({ ...DEF, ...(v || {}), sites: { ...DEF.sites, ...((v && v.sites) || {}) } });
  let S = DEF, current = 'instagram', info = null, busy = false;

  function setPlatform(p) {
    current = p;
    document.querySelectorAll('.plat').forEach((b) => b.classList.toggle('on', b.dataset.p === p));
    hint(HINTS[p]);
    $('#dlgo').textContent = p === 'youtube' ? 'Open video' : (S.quality === 'best' ? 'Download best quality' : 'Get video');
    sync(); paintJobs();
  }
  // the page glow follows whichever site is showing (YouTube tab or the current social)
  function sync() { document.body.dataset.site = $('#yt').classList.contains('active') ? 'youtube' : current; if (UD.resolve) { UD.resolve(); UD.resolve = null; } }
  const UD = window.UD = { context: null, setPlatform: (p) => setPlatform(p), sync, resolve: null };
  UD.ready = new Promise((r) => { UD.resolve = r; });
  function hint(t, bad) { const h = $('#dlhint'); h.textContent = t || ''; h.classList.toggle('bad', !!bad); }
  document.querySelectorAll('.plat').forEach((b) => b.addEventListener('click', () => { setPlatform(b.dataset.p); $('#dlres').textContent = ''; $('#dlurl').focus(); }));

  // the pasted link decides the site: no need to pick one
  function onInput() {
    const d = R.detect($('#dlurl').value);
    if (d && d.platform !== current) setPlatform(d.platform);
  }
  $('#dlurl').addEventListener('input', onInput);
  $('#dlurl').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  $('#dlpaste').addEventListener('click', async () => {
    try { $('#dlurl').value = (await navigator.clipboard.readText()).trim(); onInput(); if (R.detect($('#dlurl').value)) go(); }
    catch { hint('Couldn’t read the clipboard. Press Ctrl+V in the box instead.', true); $('#dlurl').focus(); }
  });
  $('#dlgo').addEventListener('click', go);

  async function go() {
    if (busy) return;
    const text = $('#dlurl').value.trim();
    const d = R.detect(text);
    $('#dlres').textContent = '';
    if (!d) { hint('That doesn’t look like a link from a supported social.', true); return; }
    if (d.platform !== 'youtube' && S.sites[d.platform] === false) { hint(NAMES[d.platform] + ' is turned off in Settings (gear, top right).', true); return; }
    setPlatform(d.platform);
    if (d.platform === 'youtube') {
      chrome.tabs.create({ url: d.url });
      hint('Opened. Press the download button in the video player’s control bar.');
      return;
    }
    busy = true; $('#dlgo').disabled = true; $('#dlgo').textContent = 'Looking…'; hint('');
    let r;
    try { r = await chrome.runtime.sendMessage({ type: 'x:resolve', text }); } catch { r = { ok: false, error: 'The extension is restarting. Try again.' }; }
    busy = false; $('#dlgo').disabled = false; setPlatform(current);
    if (!r || !r.ok) { $('#dlres').append(el('div', 'reserr', (r && r.error) || 'Something went wrong.')); return; }
    info = r.info; renderResult();
  }

  // Thumbnail: the site's image if we have one, otherwise the first frame of the video file itself.
  function img(url, cls, videoUrl) {
    const frame = () => { const v = el('video', 'thumb ' + (cls || '')); v.muted = true; v.preload = 'metadata'; v.playsInline = true; v.referrerPolicy = 'no-referrer'; v.src = videoUrl + '#t=0.5'; return v; };
    if (!url) return videoUrl ? frame() : el('div', 'thumb ' + (cls || ''));
    const i = el('img', 'thumb ' + (cls || '')); i.alt = ''; i.referrerPolicy = 'no-referrer'; i.decoding = 'async'; i.src = url;
    i.addEventListener('error', () => { if (videoUrl) i.replaceWith(frame()); else i.style.visibility = 'hidden'; }, { once: true }); return i;
  }
  function renderResult() {
    const box = $('#dlres'); box.textContent = '';
    const card = el('div', 'result'), top = el('div', 'top'), txt = el('div');
    txt.append(el('div', 'rt', info.title), el('div', 'ra', [NAMES[info.platform], info.author && '@' + info.author.replace(/^@/, '')].filter(Boolean).join(' · ')));
    const firstVid = (info.items.find((i) => i.kind === 'video' && !i.via) || {}).url;
    top.append(img(info.thumb, '', firstVid), txt);
    const opts = el('div', 'opts');
    info.items.forEach((it) => {
      const b = el('button', 'opt'); b.type = 'button';
      b.append(el('span', '', it.label), el('span', 'k', it.ext.toUpperCase() + ' · save'));
      b.addEventListener('click', async () => {
        b.disabled = true;
        const r = await chrome.runtime.sendMessage({ type: 'x:download', info, item: it });
        b.disabled = false;
        if (r && r.ok) { b.classList.add('started'); b.lastChild.textContent = 'started'; } else { b.lastChild.textContent = (r && r.error) || 'failed'; }
      });
      opts.append(b);
    });
    card.append(top, opts); box.append(card);
    // "Always highest": start the best file of each video / photo right away (the resolvers list the best first)
    if (S.quality === 'best') {
      const btns = [...opts.children];
      const groups = new Map();
      info.items.forEach((it, i) => { const k = it.kind + '|' + (it.suffix || ''); if (!groups.has(k)) groups.set(k, i); });
      const hasVid = info.items.some((i) => i.kind === 'video'), hasImg = info.items.some((i) => i.kind === 'image');
      for (const [k, i] of groups) { const kind = k.split('|')[0]; if ((hasVid && kind === 'video') || (!hasVid && hasImg && kind === 'image') || (!hasVid && !hasImg)) btns[i].click(); }
    }
  }

  /* ------------------------------ recent ------------------------------ */
  const nodes = new Map();
  async function paintJobs() {
    const { xJobs = [] } = await chrome.storage.local.get('xJobs');
    const now = Date.now();
    const all = xJobs.map((j) => (j.status === 'downloading' && now - j.ts > 120000 && j.via === 'fetch' ? { ...j, status: 'error', message: 'Interrupted.' } : j));
    // history off: only what is still downloading is shown, and finished entries are dropped from storage
    if (S.remember === false && all.some((j) => j.status !== 'downloading')) { chrome.storage.local.set({ xJobs: xJobs.filter((j) => j.status === 'downloading') }); }
    // each site shows only its own downloads
    const jobs = all.filter((j) => j.platform === current && (S.remember !== false || j.status === 'downloading'));
    const hasAny = jobs.length > 0;
    $('#dlrecent').hidden = !hasAny && S.remember === false;
    $('#dlrecent h2').textContent = NAMES[current] + ' downloads';
    $('#dlempty').hidden = hasAny; $('#dlclear').hidden = !hasAny;
    const list = $('#dljobs'), seen = new Set();
    jobs.forEach((j, idx) => {
      seen.add(j.id);
      let n = nodes.get(j.id);
      if (!n) {
        const li = el('li', 'qcard'), info = el('div', 'info'), title = el('div', 'title'), meta = el('div', 'meta'), bar = el('div', 'bar'), fill = el('i');
        bar.append(fill); info.append(title, meta, bar);
        const x = el('button', 'iconbtn', '✕');
        x.addEventListener('click', async () => {
          const cur = n.job;
          if (cur.status === 'downloading') await chrome.runtime.sendMessage({ type: 'x:cancel', id: cur.id });
          else { const { xJobs = [] } = await chrome.storage.local.get('xJobs'); await chrome.storage.local.set({ xJobs: xJobs.filter((k) => k.id !== cur.id) }); }
        });
        const open = el('button', 'openbtn'); open.type = 'button'; open.title = 'Open the original post';
        open.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>';
        const go = () => { const u = n.job.pageUrl; if (/^https?:/.test(u || '')) chrome.tabs.create({ url: u }); };
        open.addEventListener('click', go); title.addEventListener('click', go);
        const acts = el('div', 'acts'); acts.append(open, x);
        li.append(img(j.thumb, 'sq', j.thumbVideo), info, acts);
        n = { li, title, meta, bar, fill, x, open, job: j }; nodes.set(j.id, n);
      }
      n.job = j;
      list.insertBefore(n.li, list.children[idx] || null);
      n.title.textContent = j.title || 'Download';
      n.open.hidden = !j.pageUrl; n.title.classList.toggle('link-t', !!j.pageUrl);
      const state = { downloading: j.ratio != null ? `Downloading ${Math.round(j.ratio * 100)}%` : 'Downloading…', done: 'Saved to Downloads/Downloader', error: j.message || 'Failed', cancelled: 'Cancelled' }[j.status] || j.status;
      n.meta.textContent = `${j.label ? j.label + ' · ' : ''}${state}`;
      n.meta.classList.toggle('ok', j.status === 'done'); n.meta.classList.toggle('err', j.status === 'error');
      n.li.classList.toggle('error', j.status === 'error');
      n.bar.hidden = j.status !== 'downloading'; n.bar.classList.toggle('ind', j.ratio == null);
      n.fill.style.width = j.ratio != null ? Math.round(j.ratio * 100) + '%' : '';
      n.x.title = j.status === 'downloading' ? 'Cancel' : 'Dismiss';
    });
    for (const [id, n] of nodes) if (!seen.has(id)) { n.li.remove(); nodes.delete(id); }
  }
  $('#dlclear').addEventListener('click', async () => { const { xJobs = [] } = await chrome.storage.local.get('xJobs'); await chrome.storage.local.set({ xJobs: xJobs.filter((j) => j.status === 'downloading' || j.platform !== current) }); });
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.xJobs) paintJobs(); });
  paintJobs(); setInterval(paintJobs, 5000);

  /* ------------------------------ gear settings ------------------------------ */
  const gset = $('#ugs');
  const gearTo = (on) => { gset.classList.toggle('active', on); document.body.classList.toggle('ingear', on); };
  $('#gear').addEventListener('click', () => gearTo(!gset.classList.contains('active')));
  $('#gback').addEventListener('click', () => gearTo(false));
  const save = () => chrome.storage.local.set({ ugSettings: S });
  function applySettings() {
    SITES.forEach((p) => { const on = S.sites[p] !== false; const chip = document.querySelector(`.plat[data-p="${p}"]`); if (chip) chip.hidden = !on; const cb = $('#s_' + p); if (cb) cb.checked = on; });
    document.querySelectorAll('input[name="gq"]').forEach((r) => { r.checked = r.value === S.quality; });
    $('#g_btn').checked = S.showBtn !== false;
    $('#g_remember').checked = S.remember !== false; paintJobs();
    if (current !== 'youtube' && S.sites[current] === false) setPlatform(SITES.find((p) => S.sites[p] !== false) || 'instagram'); else setPlatform(current);
    $('#plats').hidden = !SITES.some((p) => S.sites[p] !== false);
  }
  document.querySelectorAll('#gsites .tog').forEach((cb) => cb.addEventListener('change', () => { S.sites[cb.dataset.site] = cb.checked; save(); applySettings(); }));
  document.querySelectorAll('input[name="gq"]').forEach((r) => r.addEventListener('change', () => { if (r.checked) { S.quality = r.value; save(); applySettings(); } }));
  $('#g_remember').addEventListener('change', () => { S.remember = $('#g_remember').checked; save(); applySettings(); });
  $('#g_clearall').addEventListener('click', async () => { const { xJobs = [] } = await chrome.storage.local.get('xJobs'); await chrome.storage.local.set({ xJobs: xJobs.filter((j) => j.status === 'downloading') }); const b = $('#g_clearall'); b.textContent = 'Cleared'; setTimeout(() => { b.textContent = 'Clear all'; }, 1500); });
  $('#g_btn').addEventListener('change', () => { S.showBtn = $('#g_btn').checked; save(); });
  chrome.storage.local.get('ugSettings').then((r) => { S = mergeS(r.ugSettings); applySettings(); });
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.ugSettings) { S = mergeS(c.ugSettings.newValue); applySettings(); } });

  /* if a supported link is already on the clipboard, drop it in the box (nothing starts by itself) */
  setPlatform('instagram');
  (async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim();
      await UD.ready; // the open tab's site wins over the clipboard when you open the popup on a supported page
      if (t && R.detect(t) && (!UD.context || UD.context === R.detect(t).platform)) { $('#dlurl').value = t; onInput(); hint('Link found on your clipboard. Press “' + $('#dlgo').textContent + '”.'); }
    } catch { /* no clipboard access: user pastes by hand */ }
  })();
  $('#dlurl').focus();
})();
