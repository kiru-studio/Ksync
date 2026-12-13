## 🎵 ksync v2.6.2 — Seek Fix, Live Peek Art & Browser Bridge

Welcome to the **v2.6.2** maintenance release of **ksync** by [kiru studio](https://github.com/kiru-studio)!

---

### 🐛 Bug Fixes & Improvements in v2.6.2

#### 1. ⏩ Reliable Progress Seek & Smooth Drag Scrubbing
- **Fixed Seek Crash (`lyricsRef`)**: Resolved a `ReferenceError` in `App.js` that broke progress bar seeking, and added a 1.8s user-seek protection window so SMTC polling ticks no longer snap the seek bar backward immediately after seeking.
- **60fps Drag Scrub & SMTC Position Feedback**: Added instant local drag-scrub state across the Top Dock, Sidebar, and Compact Dynamic Island seek bars, removed duplicate click triggers on Sidebar wave scrubbing, and re-emitted updated `positionMs` immediately after native SMTC seeks (`smtc-bridge`).
- **Accurate `Previous` History Skipping**: Automatically seeks to `0:00` before sending SMTC `previous` commands when playback position is `> 2.5s`, ensuring Chrome/Spotify players jump to previous tracks instead of restarting the current song, and kept chronological `Session History` order intact when stepping back.

#### 2. 🖼️ Delayed SMTC Peek Popup Album Art & InnerTube Fallback
- **Background Artwork Retry (`smtc-bridge`)**: Added delayed re-fetching (~400ms / ~1200ms) whenever SMTC delivers a track change before Windows finishes buffering the thumbnail, preventing stale or missing artwork on Chrome YouTube Music & Spotify.
- **In-Place Data URL Upgrade & YTM Fallback**: Allowed real SMTC `data:` PNG thumbnails to upgrade temporary external URLs in-place (`isArtPatch`), tightened Deezer/iTunes minimum match scoring (`>= 15`) to reject wrong mashups, and added YouTube Music InnerTube thumbnail fallback in `CatalogService`.

#### 3. 🌐 Chrome `browser` -> Live Bridge Upgrade & Clipboard Copy
- **Automatic Live Bridge Upgrade**: Matched active Chrome/Edge `browser` SMTC sessions against connected extension tabs (`YouTube Music`, `YouTube`, `Spotify Web`) to upgrade platform identity, `videoId`, artwork, and Setup Bridge visibility, plus improved YT Music queue click fallback (`yt-navigate` + `#movie_player`).
- **Native Clipboard IPC**: Added `copy-text` IPC (`preload.js` / `main.js`) for reliable one-click copying in Settings → Browser Bridge setup.

---

### 📦 Downloads & Installation

| File | Type | Description |
| :--- | :--- | :--- |
| [**`ksync-Setup-2.6.2.exe`**](https://github.com/kiru-studio/Ksync/releases/download/v2.6.2/ksync-Setup-2.6.2.exe) | **Windows Installer** | Recommended NSIS installer with automatic Start Menu shortcuts and background update checking. |
| [**`ksync-2.6.2.exe`**](https://github.com/kiru-studio/Ksync/releases/download/v2.6.2/ksync-2.6.2.exe) | **Portable Standalone** | Self-contained executable. No installation required—just download and double-click to run. |

> **Windows SmartScreen Note**: As an independent open-source project without a costly enterprise EV code-signing certificate, Windows SmartScreen may show an alert on first launch. Click *"More info"* → *"Run anyway"* to run the app safely.
