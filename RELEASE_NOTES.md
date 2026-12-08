## 🎵 ksync v2.6.1 — Per-App Volume, Peek Theme Sync & Stability Fixes

Welcome to the **v2.6.1** maintenance and stability release of **ksync** by [kiru studio](https://github.com/kiru-studio)!

---

### 🐛 Bug Fixes & Improvements in v2.6.1

#### 1. 🔊 Windows WASAPI Per-App Volume Fix (`smtc-bridge` & Main)
- **Fixed WASAPI COM GUID Mismatch**: Corrected `IAudioSessionEnumerator` (`E2F5BB11-0570-40CA-ACDD-3AA01277DEE8`) and `IAudioSessionControl2` (`BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D`) interface definitions, added multi-endpoint session enumeration, Active-over-Inactive `AudioSessionState` ranking, and UWP/PWA `GetSessionIdentifier` matching (Spotify Web PWA, Pear Desktop, WebView2, Electron).
- **Reliable Volume Sync & Sliders**: Prevented stdout echo-suppression from dropping trailing JSON events, awaited fresh WASAPI `appVolume` queries cleanly, guarded non-active non-Spotify sessions from mutating Spotify, fixed `0%` volume jump-to-50 issues, and improved sidebar/player volume slider interaction and keyboard accessibility.

#### 2. 🪟 Track-Change Peek Popup Theme Sync, Artwork & Anti-Flicker
- **Full Theme & Backdrop Sync**: Wrapped `#peek` in `<SettingsProvider>`, forwarded `settings-changed`, `extracted-accent-sync`, and Artwork Reactive accent colors (`saveExtractedAccent` / `getCurrentAccent`) to the peek window, and styled OLED mode, album art blur scrims, and live EQ animations.
- **Zero-Flicker Artwork & Dismissal**: Deduplicated rapid multi-monitor peek triggers, deferred first reveal until renderer hydration (`did-finish-load`), patched late-arriving SMTC/Catalog album artwork in-place (`isArtPatch`), fell back to `DEFAULT_ALBUM_ART` cleanly offline, and ensured clicking the peek pill always dismisses immediately (`force = true`).

#### 3. 🚫 Zero-Tab Browser & Live Queue Bridge
- **Silent In-Tab Queue & Favorites Playback**: Added the built-in localhost bridge (`127.0.0.1:47293`) + unpacked Chromium/Edge MV3 extension (`browser-extension/`) and **Pear Desktop** (`127.0.0.1:26538`) local API integration alongside live **YouTube Music / YouTube / Spotify Web** Up Next syncing—clicking tracks in Queue, Up Next, or Favorites switches playback silently inside the active tab/app without ever opening a new browser tab or activating windows.
- **Safer Link Handling**: Replaced `window.open` calls in Settings with `openExternalUrl` and attached Electron `setWindowOpenHandler` across dock, settings, and peek windows so explicit `https://` links open cleanly in the system browser without spawning blank Electron windows.

#### 4. 🛠️ Lyrics, Presets, Hotkeys & Memory-Leak Fixes
- **Lyrics & Catalog Reliability**: Added multi-timestamp LRC tag parsing, empty-artist fallback validation, request deduplication + TTL caching in `main.js`, and Unicode (`\p{L}\p{N}`) track/artist matching across `CatalogService`, queue, lyrics, and platform helpers.
- **Presets, Deep Sleep & Lifecycle Polish**: Stopped `settingsStore` from resetting explicit `8px` trigger distance and `'primary'` display choices on restart, added `flushSettings()` on quit, implemented pause-idle Deep Sleep timers & `autoHideDelay` grace timing, guarded portable updates (`UpdateService`), fixed `DiscordRPCService` LRU cache / negative-cache TTL / throttled async updates, fixed `SettingsContext` preset leakage & `App.js` seek snap-back / listener leaks, and paused `CircularAudioVisualizer` `requestAnimationFrame` loops when idle or hidden.

---

### 📦 Downloads & Installation

| File | Type | Description |
| :--- | :--- | :--- |
| [**`ksync-Setup-2.6.1.exe`**](https://github.com/kiru-studio/Ksync/releases/download/v2.6.1/ksync-Setup-2.6.1.exe) | **Windows Installer** | Recommended NSIS installer with automatic Start Menu shortcuts and background update checking. |
| [**`ksync-2.6.1.exe`**](https://github.com/kiru-studio/Ksync/releases/download/v2.6.1/ksync-2.6.1.exe) | **Portable Standalone** | Self-contained executable. No installation required—just download and double-click to run. |

> **Windows SmartScreen Note**: As an independent open-source project without a costly enterprise EV code-signing certificate, Windows SmartScreen may show an alert on first launch. Click *"More info"* → *"Run anyway"* to run the app safely.
