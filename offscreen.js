// Downloader - offscreen page. Fetches a file (with the Referer the host needs), keeps it as a blob and
// hands the blob URL to the background script, which saves it with chrome.downloads. Apache-2.0.
const blobs = new Map(), ctrls = new Map();
const MB = globalThis.__ytdlMediabunny; // media engine (vendor/mediabunny.js), used to merge video + audio without re-encoding
const say = (m) => { try { chrome.runtime.sendMessage(m); } catch { /* worker restarting */ } };

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg) return;
  if (msg.type === 'off:fetch') run(msg);
  else if (msg.type === 'off:cancel') { const c = ctrls.get(msg.jobId); if (c) c.abort(); }
  else if (msg.type === 'off:release') { const u = blobs.get(msg.jobId); if (u) { URL.revokeObjectURL(u); blobs.delete(msg.jobId); } }
});

async function grab(url, signal) {
  let r = await fetch(url, { credentials: 'include', signal });
  // some CDN links only answer a ranged request
  if (r.status === 403 || r.status === 416) { const r2 = await fetch(url, { credentials: 'include', signal, headers: { Range: 'bytes=0-' } }); if (r2.ok) r = r2; }
  return r;
}

// Read one response body completely (throws if the connection drops part-way)
async function readAll(r, signal, onBytes) {
  const rd = r.body.getReader(), parts = []; let got = 0;
  try { for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onBytes(value.length); } }
  catch (e) { onBytes(-got); throw e; }
  return parts;
}
// Same file in 1 MB ranged pieces: survives servers that cut a long single stream ("network error")
async function readRanged(u, signal, onBytes) {
  const STEP = 1024 * 1024, parts = []; let pos = 0, total = 0;
  for (;;) {
    const r = await fetch(u, { credentials: 'include', signal, headers: { Range: `bytes=${pos}-${pos + STEP - 1}` } });
    if (r.status === 200 && pos === 0) return readAll(r, signal, onBytes); // server ignores ranges: take it whole
    if (r.status !== 206) throw new Error(`Server answered ${r.status}.`);
    const m = /\/(\d+)\s*$/.exec(r.headers.get('content-range') || ''); if (m) total = Number(m[1]);
    const chunk = await readAll(r, signal, onBytes); parts.push(...chunk);
    pos += chunk.reduce((n, c) => n + c.length, 0);
    if (!total || pos >= total || !chunk.length) break;
  }
  return parts;
}

// download one file fully into a Blob; every link, and for each link a plain then a chunked attempt
async function pull(urls, signal, onBytes) {
  let lastErr = null, lastStatus = 0;
  for (const u of urls) {
    for (const mode of ['plain', 'ranged']) {
      try {
        let parts, type = 'video/mp4';
        if (mode === 'plain') {
          const r = await grab(u, signal);
          if (!r.ok) { lastStatus = r.status; continue; }
          type = (r.headers.get('content-type') || type).split(';')[0];
          parts = await readAll(r, signal, onBytes);
        } else parts = await readRanged(u, signal, onBytes);
        const size = parts.reduce((n, c) => n + c.length, 0);
        if (!size) throw new Error('The host sent an empty file.');
        return { blob: new Blob(parts, { type }), total: size };
      } catch (e) { if (signal.aborted) throw e; lastErr = e; }
    }
  }
  if (lastStatus === 403) throw new Error('The host refused the file (403). Reload the site’s tab and try again.');
  if (lastStatus) throw new Error(`Server answered ${lastStatus}.`);
  throw new Error(lastErr && /network|fetch/i.test(lastErr.message) ? 'The connection to the host kept dropping. Try again.' : (lastErr && lastErr.message) || 'Couldn’t reach the file.');
}

// video-only + audio-only -> one MP4 (packets are copied, nothing is re-encoded)
async function merge(vBlob, aBlob) {
  if (!MB) throw new Error('The media engine didn’t load.');
  const out = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget });
  const tracks = [];
  for (const [blob, isVideo] of [[vBlob, true], [aBlob, false]]) {
    const inp = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(blob) });
    const t = isVideo ? await inp.getPrimaryVideoTrack() : await inp.getPrimaryAudioTrack();
    if (!t) throw new Error('A stream couldn’t be read.');
    const cfg = await t.getDecoderConfig();
    const src = isVideo ? new MB.EncodedVideoPacketSource(t.codec) : new MB.EncodedAudioPacketSource(t.codec);
    if (isVideo) out.addVideoTrack(src); else out.addAudioTrack(src);
    tracks.push({ t, src, cfg });
  }
  await out.start();
  await Promise.all(tracks.map(async ({ t, src, cfg }) => {
    let first = true;
    for await (const p of new MB.EncodedPacketSink(t).packets()) { await src.add(p, first && cfg ? { decoderConfig: cfg } : undefined); first = false; }
    src.close();
  }));
  await out.finalize();
  return new Blob([out.target.buffer], { type: 'video/mp4' });
}

async function run({ jobId, url, urls, mux, filename }) {
  const ac = new AbortController(); ctrls.set(jobId, ac);
  const list = (urls && urls.length ? urls : [url]).filter(Boolean);
  let got = 0, total = 0, last = 0;
  const onBytes = (n) => { got = Math.max(0, got + n); const now = Date.now(); if (now - last > 400) { last = now; say({ type: 'off:progress', jobId, received: got, ratio: total ? Math.min(got / total, 0.97) : null }); } };
  try {
    let blob = null;
    if (mux && mux.v && mux.a) {
      try {
        const v = await pull([mux.v], ac.signal, onBytes);
        const au = await pull([mux.a], ac.signal, onBytes);
        say({ type: 'off:progress', jobId, received: got, ratio: 0.98 });
        blob = await merge(v.blob, au.blob);
      } catch (e) {
        if (ac.signal.aborted) throw e;
        if (!list.length) throw e; // no plain file to fall back to
        console.warn('[Downloader] merge failed, using the single file:', e && e.message);
      }
    }
    if (!blob) { const r = await pull(list, ac.signal, (n) => onBytes(n)); blob = r.blob; }
    if (!blob.size) throw new Error('The host sent an empty file.');
    const blobUrl = URL.createObjectURL(blob); blobs.set(jobId, blobUrl);
    say({ type: 'off:done', jobId, blobUrl, filename });
  } catch (e) {
    const cancelled = ac.signal.aborted;
    say({ type: 'off:error', jobId, cancelled, message: cancelled ? 'Cancelled' : (e && e.message) || 'Download failed.' });
  } finally { ctrls.delete(jobId); }
}
