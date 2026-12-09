/*
 * Downloader - background engine for Instagram / Facebook / TikTok / X.
 * Licensed under the Apache License, Version 2.0.
 * Resolve link -> direct file URL (resolvers.js) -> save with chrome.downloads.
 * TikTok files need a Referer header, so those go through the offscreen page first.
 */
(() => {
  'use strict';
  const ROOT = 'Downloader';
  const PLAT = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', x: 'X' };
  // Safe file names: no characters Chrome/Windows refuse, no broken emoji halves, no trailing dots or spaces
  const clean = (x) => {
    let t = String(x || '')
      .replace(/[\\/:*?"<>|~\u0000-\u001f\u007f]/g, '')
      .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '')
      .replace(/\s+/g, ' ').trim();
    t = Array.from(t).slice(0, 70).join('');          // cut by whole characters, never in the middle of an emoji
    return t.replace(/^[. ]+|[. ]+$/g, '');           // trim AFTER cutting
  };
  // Save; if Chrome still dislikes the name, save under a plain one instead of failing
  async function saveFile(url, filename) {
    try { return await chrome.downloads.download({ url, filename, conflictAction: 'uniquify' }); }
    catch (e) {
      if (!/filename/i.test((e && e.message) || '')) throw e;
      const dir = filename.split('/').slice(0, -1).join('/'), ext = (/\.([a-z0-9]{2,4})$/i.exec(filename) || [, 'mp4'])[1];
      return chrome.downloads.download({ url, filename: `${dir ? dir + '/' : ''}download-${Date.now().toString(36)}.${ext}`, conflictAction: 'uniquify' });
    }
  }

  /* Requests this extension makes itself (tabId -1) get the Referer/Origin the site expects.
     Normal browsing in your tabs is never touched. */
  async function setupRules() {
    const spec = [
      [101, 'https://www.tiktok.com', ['tiktok.com', 'tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokv.com', 'tiktokv.us', 'byteoversea.com', 'ibytedtos.com', 'muscdn.com']],
      [102, 'https://www.instagram.com', ['instagram.com']],
      [103, 'https://www.facebook.com', ['facebook.com']],
    ];
    const addRules = spec.map(([id, site, domains]) => ({
      id, priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: site + '/' }, { header: 'origin', operation: 'set', value: site }] },
      condition: { requestDomains: domains, tabIds: [chrome.tabs.TAB_ID_NONE], resourceTypes: ['xmlhttprequest', 'media', 'other'] },
    }));
    try { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: spec.map((s) => s[0]), addRules }); } catch (e) { console.warn('[Downloader] header rules not set:', e && e.message); }
  }
  setupRules();

  /* Never opens a tab. If you already have the site open, ask that tab's own script to read the page
     from inside (your real session, passes bot checks). No such tab: say so and let the caller explain. */
  const TAB_URLS = { tiktok: ['https://www.tiktok.com/*'], facebook: ['https://www.facebook.com/*', 'https://web.facebook.com/*'] };
  async function viaTab(platform, url) {
    const tabs = (await chrome.tabs.query({ url: TAB_URLS[platform] || [] })).filter((t) => !t.discarded);
    if (!tabs.length) { const e = new Error('Open ' + PLAT[platform] + ' in a tab once and try again, or use the small download button on the video itself.'); e.code = 'NOTAB'; throw e; }
    tabs.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
    for (const t of tabs) {
      try {
        const r = await chrome.tabs.sendMessage(t.id, { type: 'x:inpage', url });
        if (r && r.ok) return r.info;
        if (r && r.error) throw new Error(r.error);
      } catch (e) { if (e && e.message && !/Receiving end|Could not establish/.test(e.message)) throw e; }
    }
    const e = new Error('Reload your ' + PLAT[platform] + ' tab once (the extension was just installed), then try again.'); e.code = 'NOTAB'; throw e;
  }

  /* ------------------------------ jobs ------------------------------ */
  const getJobs = async () => (await chrome.storage.local.get({ xJobs: [] })).xJobs;
  let q = Promise.resolve();
  const queue = (fn) => (q = q.then(fn).catch(() => {}));
  const addJob = (job) => queue(async () => {
    let l = await getJobs();
    const st = (await chrome.storage.local.get('ugSettings')).ugSettings;
    if (st && st.remember === false) l = l.filter((j) => j.status === 'downloading'); // history off: nothing finished is kept
    l.unshift(job); await chrome.storage.local.set({ xJobs: l.slice(0, 200) });
  });
  const patchJob = (id, patch) => queue(async () => {
    const l = await getJobs(), i = l.findIndex((j) => j.id === id); if (i < 0) return;
    l[i] = { ...l[i], ...patch, ts: Date.now() }; await chrome.storage.local.set({ xJobs: l });
  });

  async function ensureOffscreen() {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['BLOBS'], justification: 'Fetch a media file with the headers its host requires, then hand it to the downloads API.' });
  }
  async function maybeCloseOffscreen() {
    const busy = (await getJobs()).some((j) => j.via === 'fetch' && j.status === 'downloading');
    if (!busy) { try { await chrome.offscreen.closeDocument(); } catch { /* none open */ } }
  }

  async function startDownload({ info, item }) {
    if (!info || !item || !/^https?:/.test(item.url || '') || (item.via === 'mux' && !/^https?:/.test(item.audioUrl || ''))) return { ok: false, error: 'Nothing to download.' };
    const id = 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const ext = item.ext || 'mp4';
    const viaOff = item.via === 'fetch' || item.via === 'mux';
    const base = [clean(info.author), clean(info.title) || info.id || 'download'].filter(Boolean).join(' - ');
    const filename = `${ROOT}/${PLAT[info.platform] || 'Other'}/${base}${item.suffix || ''}${info.id && !item.suffix ? ' [' + clean(info.id) + ']' : ''}.${ext}`;
    await addJob({ id, platform: info.platform, title: info.title || base, pageUrl: /^https?:/.test(info.pageUrl || '') ? info.pageUrl : '', author: info.author || '', thumb: info.thumb || '', thumbVideo: !info.thumb && item.kind === 'video' && !item.via ? item.url : '', label: item.label || '', via: viaOff ? 'fetch' : 'direct', status: 'downloading', ratio: null, ts: Date.now() });
    if (viaOff) {
      await ensureOffscreen();
      const msg = item.via === 'mux'
        ? { type: 'off:fetch', jobId: id, mux: { v: item.url, a: item.audioUrl }, urls: item.fallback ? [item.fallback] : [], filename }
        : { type: 'off:fetch', jobId: id, urls: [item.url, ...(item.alts || [])].slice(0, 6), filename };
      chrome.runtime.sendMessage(msg);
    } else {
      try {
        const dlId = await saveFile(item.url, filename);
        await patchJob(id, { dlId });
      } catch (e) { await patchJob(id, { status: 'error', message: (e && e.message) || 'Chrome refused the download.' }); }
    }
    return { ok: true, id };
  }

  chrome.downloads.onChanged.addListener(async (d) => {
    const done = d.state && d.state.current === 'complete', failed = (d.state && d.state.current === 'interrupted') || d.error;
    if (!done && !failed) return;
    const job = (await getJobs()).find((j) => j.dlId === d.id); if (!job) return;
    if (done) await patchJob(job.id, { status: 'done', ratio: 1 });
    else if (!(await chrome.storage.local.get({ xJobs: [] })).xJobs.find((j) => j.id === job.id && j.status === 'cancelled')) await patchJob(job.id, { status: 'error', message: d.error ? 'Download failed: ' + d.error.current.toLowerCase().replace(/_/g, ' ') : 'Download interrupted.' });
    if (job.via === 'fetch') { try { chrome.runtime.sendMessage({ type: 'off:release', jobId: job.id }); } catch { /* ignore */ } setTimeout(maybeCloseOffscreen, 1500); }
  });

  const errMsg = (e) => (e && e.message) || String(e);
  // Messages from the small download buttons inside TikTok / Facebook / Instagram / X pages.
  // Only accepted from a tab of the same site the request is about.
  function fromPage(msg, sender, send) {
    const here = self.DLResolvers.detect(sender.tab && sender.tab.url || '');
    if (!here || here.platform === 'youtube') return;
    if (msg.type === 'c:resolve') {
      const d = self.DLResolvers.detect(msg.url);
      if (!d || d.platform !== here.platform) { send({ ok: false, error: 'That link isn’t from this site.' }); return; }
      self.DLResolvers.resolve(d.url).then((info) => send({ ok: true, info }), (e) => send({ ok: false, error: errMsg(e) }));
      return true;
    }
    if (msg.type === 'c:download') {
      if (!msg.info || msg.info.platform !== here.platform) { send({ ok: false, error: 'Nothing to download.' }); return; }
      startDownload(msg).then(send, (e) => send({ ok: false, error: errMsg(e) }));
      return true;
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, send) => {
    if (!msg || typeof msg.type !== 'string' || sender.id !== chrome.runtime.id) return;
    if (sender.tab) return fromPage(msg, sender, send);
    switch (msg.type) {
      case 'x:resolve':
        self.DLResolvers.resolve(msg.text, { viaTab }).then((info) => send({ ok: true, info }), (e) => send({ ok: false, error: errMsg(e) }));
        return true;
      case 'x:download':
        startDownload(msg).then(send, (e) => send({ ok: false, error: errMsg(e) }));
        return true;
      case 'x:cancel':
        getJobs().then(async (l) => {
          const j = l.find((x) => x.id === msg.id); if (!j) return send(false);
          await patchJob(j.id, { status: 'cancelled', message: 'Cancelled' });
          if (j.dlId != null) { try { await chrome.downloads.cancel(j.dlId); } catch { /* finished */ } }
          else chrome.runtime.sendMessage({ type: 'off:cancel', jobId: j.id });
          send(true);
        });
        return true;
      case 'off:progress': patchJob(msg.jobId, { ratio: msg.ratio, received: msg.received }); return;
      case 'off:done':
        saveFile(msg.blobUrl, msg.filename)
          .then((dlId) => patchJob(msg.jobId, { dlId, ratio: 1 }), (e) => patchJob(msg.jobId, { status: 'error', message: errMsg(e) || 'Chrome refused the download.' }));
        return;
      case 'off:error': patchJob(msg.jobId, { status: msg.cancelled ? 'cancelled' : 'error', message: msg.message }).then(maybeCloseOffscreen); return;
    }
  });
})();
