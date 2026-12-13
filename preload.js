const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getPlaybackBackend: () => ipcRenderer.invoke('get-playback-backend'),
  onSmtcPlayerState: (callback) => {
    const sub = (event, state) => callback(state);
    ipcRenderer.on('smtc-player-state', sub);
    return () => ipcRenderer.removeListener('smtc-player-state', sub);
  },
  smtcPlay: () => ipcRenderer.invoke('smtc-play'),
  smtcPause: () => ipcRenderer.invoke('smtc-pause'),
  smtcPlayPause: () => ipcRenderer.invoke('smtc-play-pause'),
  smtcSkipNext: () => ipcRenderer.invoke('smtc-skip-next'),
  smtcSkipPrevious: () => ipcRenderer.invoke('smtc-skip-previous'),
  smtcSkipN: (count) => ipcRenderer.invoke('smtc-skip-n', count),
  smtcSkipPrevN: (count) => ipcRenderer.invoke('smtc-skip-prev-n', count),
  smtcSeek: (positionMs) => ipcRenderer.invoke('smtc-seek', positionMs),
  smtcSetShuffle: (state) => ipcRenderer.invoke('smtc-set-shuffle', state),
  smtcSetRepeat: (state) => ipcRenderer.invoke('smtc-set-repeat', state),
  smtcSwitchSession: (sessionId) => ipcRenderer.invoke('smtc-switch-session', sessionId),
  smtcGetState: () => ipcRenderer.invoke('smtc-get-state'),

  // Dock Window Visibility & Dimensions
  onDockVisibilityChange: (callback) => {
    const sub = (event, isVisible) => callback(isVisible);
    ipcRenderer.on('dock-visible', sub);
    return () => ipcRenderer.removeListener('dock-visible', sub);
  },
  getDockVisibility: () => ipcRenderer.invoke('get-dock-visibility'),
  isSettingsOpen: () => ipcRenderer.invoke('is-settings-open'),
  onSettingsWindowState: (callback) => {
    const sub = (event, state) => callback(state);
    ipcRenderer.on('settings-window-state', sub);
    return () => ipcRenderer.removeListener('settings-window-state', sub);
  },
  showDock: () => ipcRenderer.invoke('show-dock'),
  hideDock: (force) => ipcRenderer.invoke('hide-dock', force),
  onDockDimensions: (callback) => {
    const sub = (event, dimensions) => callback(dimensions);
    ipcRenderer.on('dock-dimensions', sub);
    return () => ipcRenderer.removeListener('dock-dimensions', sub);
  },
  onLyricsColorChanged: (callback) => {
    const sub = (event, color) => callback(color);
    ipcRenderer.on('lyrics-color-changed', sub);
    return () => ipcRenderer.removeListener('lyrics-color-changed', sub);
  },
  onMouseEnter: () => ipcRenderer.send('mouse-enter'),
  onMouseLeave: () => ipcRenderer.send('mouse-leave'),
  scrollHide: () => ipcRenderer.send('scroll-hide'),

  // Zero-Auth Public Catalog Queue, Silent Playback & Lyrics APIs
  mediaGetQueue: (currentTrack) => ipcRenderer.invoke('media-get-queue', currentTrack),
  mediaPlayTrack: (payload) => ipcRenderer.invoke('media-play-track', payload),
  mediaGetLyrics: (track) => ipcRenderer.invoke('media-get-lyrics', track),
  // Transition aliases (zero Spotify Web API)
  spotifyGetQueue: (currentTrack) => ipcRenderer.invoke('media-get-queue', currentTrack),
  spotifyGetLyrics: (track) => ipcRenderer.invoke('media-get-lyrics', track),

  // Zero-Tab Local Playback Bridge APIs
  getBridgeStatus: () => ipcRenderer.invoke('get-bridge-status'),
  onBridgeStatusChanged: (callback) => {
    const sub = (event, status) => callback(status);
    ipcRenderer.on('bridge-status-changed', sub);
    return () => ipcRenderer.removeListener('bridge-status-changed', sub);
  },
  openBridgeExtensionFolder: () => ipcRenderer.invoke('open-bridge-extension-folder'),

  // Local Persistent Favorites APIs
  favoritesList: () => ipcRenderer.invoke('favorites-list'),
  favoritesCheck: (payload) => ipcRenderer.invoke('favorites-check', payload),
  favoritesToggle: (payload, shouldSave) => ipcRenderer.invoke('favorites-toggle', payload, shouldSave),
  onFavoritesChanged: (callback) => {
    const sub = (event, data) => callback(data);
    ipcRenderer.on('favorites-changed', sub);
    return () => ipcRenderer.removeListener('favorites-changed', sub);
  },

  // Windows CoreAudio Output Devices APIs
  getAudioDevices: () => ipcRenderer.invoke('get-audio-devices'),
  setAudioDevice: (deviceId) => ipcRenderer.invoke('set-audio-device', deviceId),
  onAudioDevicesChanged: (callback) => {
    const sub = (event, devices) => callback(devices);
    ipcRenderer.on('audio-devices-changed', sub);
    return () => ipcRenderer.removeListener('audio-devices-changed', sub);
  },

  // Settings & Configuration APIs
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (settings) => ipcRenderer.invoke('save-settings', settings),
  resetSettings: () => ipcRenderer.invoke('reset-settings'),
  onSettingsChanged: (callback) => {
    const sub = (event, s) => callback(s);
    ipcRenderer.on('settings-changed', sub);
    return () => ipcRenderer.removeListener('settings-changed', sub);
  },
  saveExtractedAccent: (accent) => ipcRenderer.send('save-extracted-accent', accent),
  onExtractedAccentSync: (callback) => {
    const sub = (event, data) => callback(data);
    ipcRenderer.on('extracted-accent-sync', sub);
    return () => ipcRenderer.removeListener('extracted-accent-sync', sub);
  },
  togglePin: () => ipcRenderer.invoke('toggle-pin'),
  setDockHeight: (height) => ipcRenderer.invoke('set-dock-height', height),
  setSidebarWidth: (width) => ipcRenderer.invoke('set-sidebar-width', width),
  openSettingsWindow: () => ipcRenderer.invoke('open-settings-window'),
  openSettingsTab: (tab, focusSection) => ipcRenderer.invoke('open-settings-tab', tab, focusSection),
  onSettingsNavigate: (callback) => {
    const sub = (event, payload) => callback(payload);
    ipcRenderer.on('settings-navigate', sub);
    return () => ipcRenderer.removeListener('settings-navigate', sub);
  },
  closeSettingsWindow: () => ipcRenderer.invoke('close-settings'),
  minimizeSettingsWindow: () => ipcRenderer.invoke('minimize-settings'),
  getDockDimensions: () => ipcRenderer.invoke('get-dock-dimensions'),
  openSpotifyApp: () => ipcRenderer.invoke('open-spotify-app'),
  openPlatformApp: (platformId) => ipcRenderer.invoke('open-platform-app', platformId),
  openExternalUrl: (url) => ipcRenderer.invoke('open-external-url', url),
  copyText: (text) => ipcRenderer.invoke('copy-text', text),

  // Windows System Master Audio & Per-App WASAPI Volume APIs
  getSystemVolume: () => ipcRenderer.invoke('get-system-volume'),
  setSystemVolume: (volume) => ipcRenderer.invoke('set-system-volume', volume),
  setSystemMute: (isMuted) => ipcRenderer.invoke('set-system-mute', isMuted),
  getAppVolume: () => ipcRenderer.invoke('get-app-volume'),
  setAppVolume: (volume) => ipcRenderer.invoke('set-app-volume', volume),
  onAppVolumeChanged: (callback) => {
    const sub = (event, data) => callback(data);
    ipcRenderer.on('app-volume-changed', sub);
    return () => ipcRenderer.removeListener('app-volume-changed', sub);
  },
  // Transition aliases (zero Spotify Web API)
  getSpotifyVolume: () => ipcRenderer.invoke('get-app-volume'),
  spotifySetVolume: (volume) => ipcRenderer.invoke('set-app-volume', volume),
  onSpotifyVolumeChanged: (callback) => {
    const sub = (event, data) => callback(data);
    ipcRenderer.on('app-volume-changed', sub);
    return () => ipcRenderer.removeListener('app-volume-changed', sub);
  },
  onSystemVolumeChanged: (callback) => {
    const sub = (event, data) => callback(data);
    ipcRenderer.on('system-volume-changed', sub);
    return () => ipcRenderer.removeListener('system-volume-changed', sub);
  },

  // OTA Auto-Update APIs
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  quitAndInstall: () => ipcRenderer.invoke('quit-and-install'),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getUpdateStatus: () => ipcRenderer.invoke('get-update-status'),
  getLoginItemSettings: () => ipcRenderer.invoke('get-login-item-settings'),
  setLoginItemSettings: (openAtLogin) => ipcRenderer.invoke('set-login-item-settings', openAtLogin),

  // Windows 11 Native Integration & Discord RPC
  getAllDisplays: () => ipcRenderer.invoke('get-all-displays'),
  toggleCompactMode: () => ipcRenderer.invoke('toggle-compact-mode'),
  getCompactMode: () => ipcRenderer.invoke('get-compact-mode'),
  onCompactModeChanged: (callback) => {
    const sub = (event, data) => callback(data);
    ipcRenderer.on('compact-mode-changed', sub);
    return () => ipcRenderer.removeListener('compact-mode-changed', sub);
  },
  updateDiscordRPC: (trackInfo) => ipcRenderer.invoke('update-discord-rpc', trackInfo),
  triggerTrackPeek: (trackData) => ipcRenderer.invoke('trigger-track-peek', trackData),
  dismissTrackPeek: (force = true) => ipcRenderer.invoke('dismiss-track-peek', force),
  getCurrentPeekData: () => ipcRenderer.invoke('get-current-peek-data'),
  getCurrentAccent: () => ipcRenderer.invoke('get-current-accent'),
  onTrackPeekData: (callback) => {
    const sub = (event, data) => callback(data);
    ipcRenderer.on('track-peek-data', sub);
    return () => ipcRenderer.removeListener('track-peek-data', sub);
  },
  onDeepSleepMode: (callback) => {
    const sub = (event, data) => callback(data);
    ipcRenderer.on('deep-sleep-mode', sub);
    return () => ipcRenderer.removeListener('deep-sleep-mode', sub);
  },
  wakeFromDeepSleep: () => ipcRenderer.invoke('wake-from-deep-sleep'),
  quitApp: () => ipcRenderer.invoke('quit-app'),
  onUpdateStatus: (callback) => {
    const sub = (event, status) => callback(status);
    ipcRenderer.on('update-status', sub);
    return () => ipcRenderer.removeListener('update-status', sub);
  },
});
