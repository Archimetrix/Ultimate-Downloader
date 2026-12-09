// Ultimate Downloader: open the popup on a supported site and it shows that site first.
(async () => {
  const $ = (s) => document.querySelector(s);
  const hostMap = [
    [/(^|\.)youtube\.com$|^youtu\.be$/, 'youtube'],
    [/(^|\.)tiktok\.com$/, 'tiktok'],
    [/(^|\.)instagram\.com$/, 'instagram'],
    [/(^|\.)(facebook\.com|fb\.watch)$/, 'facebook'],
    [/(^|\.)(x\.com|twitter\.com)$/, 'x'],
  ];
  let site = null;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const host = new URL(tab.url).hostname;
    site = (hostMap.find(([re]) => re.test(host)) || [])[1] || null;
  } catch { /* no tab info: keep the usual behaviour */ }
  if (!site) { window.UD && window.UD.sync(); return; }
  // let popup.js / dl.js finish restoring their saved state first, then override it
  await chrome.storage.local.get(['popTab', 'ugSettings']);
  await new Promise((r) => setTimeout(r, 0));
  window.UD.context = site;
  if (site === 'youtube') {
    document.querySelector('.tab[data-tab="yt"]').click();
  } else {
    const s = (await chrome.storage.local.get('ugSettings')).ugSettings;
    if (s && s.sites && s.sites[site] === false) { window.UD.sync(); return; }
    document.querySelector('.tab[data-tab="dl"]').click();
    window.UD.setPlatform(site);
    document.querySelector(`.plat[data-p="${site}"]`)?.classList.add('here');
  }
  window.UD.sync();
})();
