<div align="center">

<img src="assets/k-logo-white.png" alt="ksync Logo" width="88" height="88" />

# ksync

**A sleek, auto-hiding multi-platform music dock for Windows with zero-auth playback controls, dynamic audio visualizer, synced lyrics, and CoreAudio output routing.**

[![Release](https://img.shields.io/github/v/release/kiru-studio/Ksync?style=flat-square&color=1DB954&label=release)](https://github.com/kiru-studio/Ksync/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078D6?style=flat-square)](https://github.com/kiru-studio/Ksync/releases)
[![Electron](https://img.shields.io/badge/Electron-28-47848F?style=flat-square)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?style=flat-square)](https://react.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-gray?style=flat-square)](LICENSE)

</div>

---

## 📥 Downloads

Get the latest release for **Windows 10 / 11 (64-bit)**:

| Edition | Direct Download | Notes |
| :--- | :--- | :--- |
| **Installer** | [**`ksync-Setup-2.6.1.exe`**](https://github.com/kiru-studio/Ksync/releases/download/v2.6.1/ksync-Setup-2.6.1.exe) | Recommended. NSIS installer with auto-update support & Start menu integration. |
| **Portable** | [**`ksync-2.6.1.exe`**](https://github.com/kiru-studio/Ksync/releases/download/v2.6.1/ksync-2.6.1.exe) | Single standalone executable. Run anywhere without installing. |

> Check the [GitHub Releases](https://github.com/kiru-studio/Ksync/releases) page for release notes and cryptographic checksums (`SHA256SUMS.txt`).

---

## ✨ Features

- **Zero-Auth Multi-Platform Engine** — Control playback natively across **Spotify**, **YouTube Music** (Desktop, Pear/YTMDesktop, Chrome/Edge PWA & Web), **Apple Music**, **TIDAL**, **Deezer**, **SoundCloud**, **Amazon Music**, and local media players (**VLC**, **MusicBee**, **foobar2000**, **Plexamp**, **AIMP**) with **zero login, zero API keys, and zero rate limits**.
- **Native Windows SMTC & CoreAudio Bridge** — Built-in .NET 10 sidecar (`smtc-bridge`) providing instant Play, Pause, Skip, Seek, Shuffle & Repeat controls, per-app WASAPI session volume, and live **Windows CoreAudio Output Device Switching** (Speakers, Headphones, Bluetooth, HDMI).
- **Zero-Tab Browser & Live Queue Bridge** — Built-in localhost WebSocket bridge (`127.0.0.1:47293`) + unpacked Chromium/Edge extension (`browser-extension/`) and **Pear Desktop** (`127.0.0.1:26538`) local API sync live **YouTube Music / YouTube / Spotify Web** Up Next queues and switch tracks silently in-tab without opening new browser tabs.
- **Public Catalog Queue & Persistent Local Favorites** — Merges live per-platform Session History with zero-auth Deezer & iTunes album/artist tracklists, plus a persistent local Favorites library (`ksync-favorites.json`) with built-in search.
- **Smart Auto-Hide Dock, Sidebar & Dynamic Island** — Slides smoothly into view when your cursor approaches the screen edge across single or multi-monitor setups, with **Top Bar**, **Left/Right Sidebar**, and **Floating Dynamic Island** orientations.
- **Dynamic BPM Audio Visualizer & Interactive Vinyl Art** — Real-time reactive circular spectrum that pulses in sync with track cadence and playback status, with 1-click toggle between cover art and rotating vinyl.
- **Synced Karaoke Lyrics** — Multi-layer synchronized lyrics via LRCLIB with responsive wrapping, customizable typography/glow, and automatic scrolling.
- **Multi-Platform Discord Rich Presence** — Broadcasts active playback, high-resolution public catalog artwork, and platform links to your Discord profile.
- **Low Footprint** — System tray integration with Zero-Wake Deep Sleep when idle.

---

## 🚀 Quick Start (Developers)

### Prerequisites
- [Node.js](https://nodejs.org/) (v18 or higher)
- [.NET SDK 10.0](https://dotnet.microsoft.com/) (to compile the SMTC & CoreAudio native sidecar)
- Any supported Windows media app or browser player (Spotify, YouTube Music, Apple Music, TIDAL, Deezer, SoundCloud, VLC, etc.)

### Installation & Development

```bash
# 1. Clone the repository
git clone https://github.com/kiru-studio/Ksync.git
cd Ksync

# 2. Install dependencies
npm install

# 3. Start development server
npm run dev
```

### Production Build

```bash
# Compile frontend, build icons, and package Windows binaries
npm run dist
```
Distributable installers and portable executables are generated in the `release/` directory.

---

## 📁 Project Architecture

```text
Ksync/
├── assets/         # App icons, tray icons, and visual assets
├── browser-extension/ # Unpacked Chromium/Edge MV3 live queue & silent in-tab bridge
├── build/          # Windows installer configuration, scripts & icon files
├── scripts/        # Build automation, icon generation & packaging utilities
├── smtc-bridge/    # C# / .NET 10 native Windows SMTC & CoreAudio/WASAPI sidecar
├── src/            # React frontend (components, contexts, services, stores)
├── config.js       # App configuration & runtime defaults
├── dev-app-update.yml # Local auto-updater manifest
├── main.js         # Electron main process & native IPC channels
├── package.json    # Dependencies, build metadata & npm scripts
├── preload.js      # Secure context bridge between Electron & React
└── webpack.config.js # Frontend module bundler config
```

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for details.

Developed with ❤️ by **[kiru studio](https://github.com/kiru-studio)**.
