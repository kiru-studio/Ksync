## 🎵 ksync v2.6.0 — Multi-Platform Support, Zero-Auth Engine & CoreAudio Routing

Welcome to the official **v2.6.0** release of **ksync** by [kiru studio](https://github.com/kiru-studio)!

---

### 🌟 What's New in v2.6.0

#### 1. 🌐 Universal Multi-Platform Support (Zero-Auth Architecture)
- **Play From Any App or Browser**: Native Windows SMTC session detection and classification across **Spotify**, **YouTube Music** (Desktop, Pear/YTMDesktop, Chrome/Edge PWA & Web), **Apple Music / iTunes**, **TIDAL**, **Deezer**, **SoundCloud**, **Amazon Music**, and local desktop players (**VLC**, **MusicBee**, **foobar2000**, **Plexamp**, **AIMP**, **Media Player**).
- **Zero Spotify Web API & Zero OAuth**: Completely removed Spotify Web API, OAuth login, custom Client ID setup, and token management—eliminating 403/429 rate-limit errors and login friction forever.
- **Flexible Platform Routing**: Configure **Auto-Switch**, **Pinned Platform**, and per-platform toggles in Settings, or switch active SMTC sessions on the fly.

#### 2. 🔊 Windows CoreAudio Output Device Routing & WASAPI Audio Engine
- **Live Output Device Switcher**: Enumerates active Windows CoreAudio playback endpoints (`IMMDeviceEnumerator`, `IPropertyStore`, `IPolicyConfig`) and lets you switch default PC audio output (**Speakers**, **Headphones**, **Bluetooth**, **HDMI**) directly from the dock Device Picker or **Settings → Platforms & Audio**.
- **Per-App WASAPI Session Volume**: Adjusts active player volume directly through Windows CoreAudio/WASAPI with zero external API dependencies.

#### 3. 📜 Public Catalog Queue, Session History & Persistent Local Favorites
- **Smart Related Queue**: Merges chronological per-platform **Session History** with zero-auth **Deezer & iTunes** album tracklists and artist top tracks (`CatalogService`) across every supported platform.
- **Persistent Local Favorites**: Save and manage liked tracks across any platform locally in `ksync-favorites.json` (`favoritesStore`), complete with a dedicated **Up Next / Favorites** tab switcher and live search in both the Top Dock Queue and Sidebar Drawer.

#### 4. 🎛️ Dynamic SMTC Shuffle & Repeat + Multi-Platform Discord Rich Presence
- **Capability-Aware SMTC Controls**: Reads native `canShuffle`, `canRepeat`, `shuffleState`, and `repeatState` directly from Windows SMTC sessions so Shuffle & Repeat work natively whenever supported by the active player.
- **Platform-Aware Discord RPC**: Resolves high-resolution public catalog artwork and release links (`CatalogService`) for Discord Rich Presence across all platforms.

#### 5. ✨ Dock, Sidebar & Settings UI Polish
- **Cleaner Dock Surface**: Removed native browser hover tooltip banners across dock controls, removed redundant platform pill dots and queue close crosses, and restored clean title/artist framing.
- **Aligned Sidebar Circular Visualizer**: Properly centered the reactive `CircularAudioVisualizer` around the vinyl album disc in Left/Right Sidebar modes.
- **Refreshed Settings → Platforms & Audio**: Replaced legacy account login and API setup cards with live Windows Audio Output Routing and the Zero-API Dual-Core Engine overview (**Windows SMTC + WASAPI Kernel** and **Deezer / iTunes / LRCLIB Public Engines**).

---

### 📦 Downloads & Installation

| File | Type | Description |
| :--- | :--- | :--- |
| [**`ksync-Setup-2.6.0.exe`**](https://github.com/kiru-studio/Ksync/releases/download/v2.6.0/ksync-Setup-2.6.0.exe) | **Windows Installer** | Recommended NSIS installer with automatic Start Menu shortcuts and background update checking. |
| [**`ksync-2.6.0.exe`**](https://github.com/kiru-studio/Ksync/releases/download/v2.6.0/ksync-2.6.0.exe) | **Portable Standalone** | Self-contained executable. No installation required—just download and double-click to run. |

> **Windows SmartScreen Note**: As an independent open-source project without a costly enterprise EV code-signing certificate, Windows SmartScreen may show an alert on first launch. Click *"More info"* → *"Run anyway"* to run the app safely.
