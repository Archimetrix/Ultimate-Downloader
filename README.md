<div align="center">

<img src="icons/store-512.png" alt="Ultimate Downloader logo" width="140">

# Ultimate Downloader

**One extension for YouTube, Instagram, Facebook, TikTok and X.**
Download from the video itself or paste a link. No server, no account, everything runs in your browser.

![Version](https://img.shields.io/badge/version-3.0-ff3d57?style=for-the-badge)
![Manifest](https://img.shields.io/badge/Manifest-V3-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)
![License](https://img.shields.io/badge/license-Apache--2.0-blue?style=for-the-badge)

[Install](#-installation) · [Upgrading from YT DOWNLOADER](#-upgrading-from-yt-downloader) · [Features](#-features) · [Settings](#-settings) · [Updates](#-updates) · [Troubleshooting](#-troubleshooting) · [For maintainers](#-for-maintainers-publishing-a-release) · [Support](#-support-the-project)

</div>

---

## 📦 Installation
## Chromium Browsers
Works on every Chromium browser with Manifest V3 (Chrome 116+, Edge, Brave, Opera, Vivaldi). Only Chrome and Brave are tested.

1. Download the latest zip from [Releases](https://github.com/Archimetrix/Ultimate-Downloader/releases) and unzip it into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder that contains `manifest.json`.
4. Open YouTube, Instagram, Facebook, TikTok or X. Pin the extension from the puzzle-piece menu if you like.

> The extension is distributed through GitHub only. Store policies do not allow video downloaders.
## Firefox Browser  
<a href="https://addons.mozilla.org/en-US/firefox/addon/ultimate-downloader/" target="_blank">
    <img src="https://blog.mozilla.org/addons/files/2020/04/get-the-addon-fx-apr-2020.svg" alt="Get the Add-on for Firefox" height="56">
  </a>


## 🔁 Upgrading from YT DOWNLOADER

Ultimate Downloader is the next generation of **YT DOWNLOADER** and keeps the **same extension identity** (same ID), so your YouTube settings, history and GitHub-star unlock carry over.

- **One-click update set up already?** Open the popup, press **Update now** when the banner shows v3.0. Done.
- **Not set up?** Popup → ⚙ → *One-click updates* → **Set up**, pick your extension folder once, then **Update now**.
- **Manual:** download the zip, replace the contents of your old folder with the new files, then press the reload icon on `chrome://extensions`.

The old extension checks the project's GitHub Releases for newer versions, and GitHub forwards the old repository name to this one, so the in-extension updater finds v3.0 on its own. Your downloads in progress are never interrupted: the updater refuses to start while one is running.

## ✨ Features

### Every social, one popup
- **All Available Socials tab:** paste a link from Instagram, Facebook, TikTok or X and download it. In *Always highest* mode it starts right away; in *Ask me each time* mode you pick the file first.
- **On-video button:** a small round download button appears when you hover a video or reel, right on the page.
- Photos and carousels are supported where the site exposes them. Videos with separate audio and video streams are merged for you.
- Supported: public posts and reels, plus anything your logged-in browser session can see.
- **Not offered on Stories** (Instagram and Facebook), by design.

### The button never fights the site
It sits where each site has nothing of its own:

| Site | Button position |
|---|---|
| TikTok | top-right corner of the video |
| X | top-right corner of the video |
| Instagram | bottom-right, just left of the mute button |
| Facebook | top-right, under the search button |

It lives inside the video's own container, so the browser scrolls it together with the video: scrolling stays perfectly smooth because no script runs while you scroll.

### YouTube (its own tab)
- Download button in the player controls and under **Shorts**.
- MP4 (H.264), WebM (VP9/AV1), MKV, M4A or Opus audio, from 144p up to 4K, with the real codec and size shown per row.
- Playlists (whole list or selected videos), queue with progress and cancel, searchable history of up to 5,000 entries.
- Cover art for audio downloads, per-type save folders, 1 to 4 parallel downloads.
- YouTube keeps its own settings; the gear never touches them.

## ⚙ Settings

Open the **⚙ gear** at the top right of the popup.

| Setting | What it does |
|---|---|
| **Version & updates** | Shows your version, **Check now**, daily-check switch, one-click update status. |
| **Socials I use** | Turn off any of Instagram, Facebook, TikTok, X. Turned-off socials vanish from the popup and get no on-page button. |
| **Quality** | **Always highest** (best file the site offers, merged where needed) or **Ask me each time** (a small quality menu). |
| **On the page** | Show or hide the on-video button everywhere. |

Settings apply instantly, including on pages that are already open.

## 🔄 Updates

Unpacked extensions cannot update themselves, so Ultimate Downloader checks this repository's **GitHub Releases**.

- Checks once a day in the background, on browser start, and when you press **Check now**.
- A newer version shows a **NEW** badge on the toolbar icon and a banner with **Update now**, **Manual** and **Skip**.
- **One-click updates (recommended):** choose your extension folder once. After that, **Update now** downloads the release zip, verifies its SHA-256 (when GitHub publishes one), checks it is the *same extension* (same `key`) and a *newer* version, writes the files in place, and reloads. If any file cannot be written, the previous version is restored automatically.
- It will not start while a download is running. Refresh your open tabs afterwards.
- Browsers may ask you to **Allow** folder access again after a restart. Brave users may need `brave://flags/#file-system-access-api`.

## 🎞 Formats & quality (YouTube)

| Option | Container | Codecs |
|---|---|---|
| MP4 | `.mp4` | H.264 + AAC (AV1 where H.264 isn't offered) |
| WebM | `.webm` | VP9 / AV1 + Opus |
| MKV | `.mkv` | any of the above |
| M4A | `.m4a` | AAC, audio only |
| Opus | `.webm` | Opus, audio only |

No re-encoding is done, so MP3 and WAV are not supported. Other socials save the file in the format the site serves (usually MP4).

## 🧩 How it works

- **YouTube:** `main.js` runs in the page, learns the playback session from the player's own requests and pulls tracks with the open-source `googlevideo` SABR client, then joins them with `mediabunny` (`vendor/`).
- **Other socials:** `hook-main.js` notes the media data a page loads (TikTok, Facebook). `resolvers.js` turns a post link into downloadable files using your own logged-in session. `sites.js` adds the on-video button. `bg-dl.js` and `offscreen.js` save and merge files.
- **Updates:** `background.js` (checker, alarm, star gate), `smooth-update.js` (in-place updater), `updater.html/js` (folder set-up page).

### Project structure
```
manifest.json         MV3 manifest (keeps the original extension key)
background.js         YouTube folders, cover art, update checker, one-click update driver, star gate
bg-dl.js              downloads for Instagram / Facebook / TikTok / X
resolvers.js          link -> files for each social
sites.js              on-video button (Instagram, Facebook, TikTok, X)
hook-main.js          media discovery for TikTok and Facebook pages
offscreen.html/.js    merging of separate video + audio streams
main.js, playlist-main.js, content.js/.css   YouTube engine, playlists, player UI
smooth-update.js, updater.html, updater.js   one-click updater
popup/                popup UI (socials tab, YouTube tab, gear settings)
vendor/               mediabunny (MPL-2.0)
icons/                logo in all sizes
```

## 🛠 Troubleshooting

| Problem | Fix |
|---|---|
| "Couldn't tell which post/video this is" | Let the video play for a second and press the button again. On Facebook, open the post (click its time) if it still fails. |
| No button on a page | Check ⚙ → *Socials I use* and *Show download button*. Buttons never appear on Stories. |
| Private or login-only posts fail | Log in to that site in this browser, then retry. |
| YouTube: "The player didn't respond" | Reload the YouTube page and try again. |
| Download stops | Don't close or reload the tab while a YouTube download runs. |
| "No release found yet" | Normal until a release with a zip exists on GitHub. |
| Update says "not newer" | The release tag and `manifest.json` version must match and be higher than the installed one. |

## 🛡 For maintainers: publishing a release

The updater in every installed copy (including old YT DOWNLOADER builds) depends on these rules:

1. **Keep the `"key"` in `manifest.json` unchanged.** It keeps the extension ID, so settings and history survive an update. The updater refuses packages with a different key.
2. **Always raise `"version"`** (3.0 → 3.1 …). Never reuse or lower it.
3. Create a GitHub **Release** whose **tag equals the manifest version** (`v3.1` or `3.1`).
4. Attach one **`.zip`** asset (for example `Ultimate-Downloader-v3.1.zip`) whose root contains `manifest.json`, directly or inside a single folder. GitHub's automatic SHA-256 digest is used when present.
5. Don't remove files the manifest or service worker needs; files that disappear from a release are cleaned up automatically on the next update.

## 🚫 Not supported
- Live streams, DRM-protected media, and anything the site won't play for your account.
- Stories (Instagram, Facebook).
- MP3 or other re-encoding.

## ☕ Support the project

- ☕ [Buy me a coffee](https://buymeacoffee.com/archimetrix)
- 🇮🇳 [UPI Support](https://buymeatea.online/archimetrix)

*Made with ❤️ by Archimetrix.*

## ⚖ Legal & disclaimer

> **Important:** Ultimate Downloader is an **unofficial** project and is **not affiliated with, endorsed by, or sponsored by** YouTube, Google, Meta, Instagram, Facebook, TikTok or X.

- **Personal use only.** Download only content you **own**, that is **public domain or openly licensed**, or that you have **permission** to download.
- **Terms of Service.** Downloading may violate a platform's Terms of Service and copyright or anti-circumvention laws where you live. You alone are responsible for what is lawful for you.
- **Use at your own risk.** Provided **"as is"**, without warranty. The author and contributors are **not liable** for misuse, claims, account actions, loss or damage.
- **No data collection.** Settings and history stay in your browser. The extension only contacts the supported sites and their media CDNs, `i.ytimg.com`, and GitHub (update check, an update you approve, star verification).

See [`DISCLAIMER.md`](DISCLAIMER.md). Code is licensed under Apache 2.0 (`LICENSE`); third-party libraries keep their own licenses (`THIRD_PARTY_NOTICES.md`).
