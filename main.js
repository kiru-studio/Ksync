const { app, BrowserWindow, screen, ipcMain, Tray, nativeImage, Menu, globalShortcut, shell, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');

if (!app) {
  console.log('[ksync] Please launch with electron: npm start or start-ksync.bat');
  process.exit(0);
}

const packageJson = require('./package.json');
app.name = packageJson.name || 'ksync';
if (app.setName) app.setName(packageJson.name || 'ksync');
if (app.setVersion) {
  try { app.setVersion(packageJson.version); } catch (_) {}
}
app.getVersion = () => packageJson.version;
app.setAppUserModelId('com.ksync');

if (app.isPackaged) {
  app.setAppUserModelId('com.ksync');
} else {
  // During development, use process.execPath so Windows Taskbar binds directly to the running executable's icon
  app.setAppUserModelId(process.execPath);
}

function getAppIcon() {
  const icoPath = path.join(__dirname, 'build', 'icon.ico');
  const brandedPng = path.join(__dirname, 'assets', 'app-icon.png');
  // On Windows, passing the raw string path to the .ico preserves multi-resolution Win32 icon frames (16x16, 24x24, 32x32, 48x48, 64x64, 128x128, 256x256)
  if (fs.existsSync(icoPath)) return icoPath;
  if (fs.existsSync(brandedPng)) return brandedPng;
  return undefined;
}

// Avoid Windows "Unable to create cache" / "Gpu Cache Creation failed" errors
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('disable-software-rasterizer');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

const settingsStore = require(path.join(__dirname, 'src', 'utils', 'settingsStore.js'));
const favoritesStore = require(path.join(__dirname, 'src', 'utils', 'favoritesStore.js'));
const CatalogService = require(path.join(__dirname, 'src', 'services', 'CatalogService.js'));
const PlaybackBridgeService = require(path.join(__dirname, 'src', 'services', 'PlaybackBridgeService.js'));
const config = require(path.join(__dirname, 'config.js'));
const updateService = require(path.join(__dirname, 'src', 'services', 'UpdateService.js'));
const DiscordRPCService = require(path.join(__dirname, 'src', 'services', 'DiscordRPCService.js'));

const initialSettings = settingsStore.loadSettings();
if (initialSettings.behavior?.discordClientId === '1300812903823474708') {
  initialSettings.behavior.discordClientId = '1565344513881411667';
  try { settingsStore.saveSettings(initialSettings); } catch (_) {}
}
const discordRPC = new DiscordRPCService({
  enabled: initialSettings.behavior?.discordRPC !== false,
  partySync: initialSettings.behavior?.discordPartySync !== false,
  clientId: initialSettings.behavior?.discordClientId || '1565344513881411667',
});

function getDynamicDockHeight(display) {
  const d = display || screen.getPrimaryDisplay();
  const bounds = d.bounds || { width: 1920, height: 1080 };
  const h = bounds.height || 1080;
  // Dynamic responsive dock height proportional to display resolution (~17.2% of screen height)
  // Perfectly and freely fits 3 queue songs with header, NowPlaying and synced lyrics
  // Scales across all systems (e.g. 1080p -> 186px, 1143p -> 197px, 1440p -> 248px, 4K -> 280px)
  const calculated = Math.round(h * 0.172);
  return Math.min(Math.max(calculated, 185), 280);
}

function getTargetDisplay(preferredDisplayId) {
  try {
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    if (preferredDisplayId) {
      const found = displays.find((d) => String(d.id) === String(preferredDisplayId));
      if (found) return found;
    }
    const settings = settingsStore.loadSettings();
    const target = settings.position?.targetDisplay || 'all';

    if (target === 'cursor' || target === 'all') {
      const cursorPt = screen.getCursorScreenPoint();
      return screen.getDisplayNearestPoint(cursorPt) || primary;
    }

    if (target && target !== 'primary') {
      const found = displays.find((d) => String(d.id) === String(target));
      if (found) return found;
    }

    return primary;
  } catch (_) {
    return screen.getPrimaryDisplay();
  }
}

function getActiveDisplaysForDock() {
  try {
    const settings = settingsStore.loadSettings();
    const target = settings.position?.targetDisplay || 'all';
    const allDisplays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();

    if (target === 'all') {
      return allDisplays.length > 0 ? allDisplays : [primary];
    }
    if (target === 'cursor') {
      const cursorPt = screen.getCursorScreenPoint();
      return [screen.getDisplayNearestPoint(cursorPt) || primary];
    }
    if (target === 'primary') {
      return [primary];
    }
    const found = allDisplays.find((d) => String(d.id) === String(target));
    if (found) {
      return [found];
    }
    return allDisplays.length > 0 ? allDisplays : [primary];
  } catch (_) {
    return [screen.getPrimaryDisplay()];
  }
}

let isCompactMode = false;

function getCompactDockBounds(display) {
  const d = display || getTargetDisplay();
  const b = d.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
  const compactW = 340;
  const compactH = 62;
  const compactX = Math.round(b.x + (b.width - compactW) / 2);
  const compactY = Math.round(b.y + 14);
  return { x: compactX, y: compactY, width: compactW, height: compactH, mode: 'top' };
}

function toggleCompactMode() {
  isCompactMode = !isCompactMode;
  for (const [dispId, win] of dockWindowsMap.entries()) {
    if (win && !win.isDestroyed()) {
      const disp = screen.getAllDisplays().find((d) => String(d.id) === dispId) || screen.getPrimaryDisplay();
      if (isCompactMode) {
        const cb = getCompactDockBounds(disp);
        win.setBounds({ x: cb.x, y: cb.y, width: cb.width, height: cb.height }, true);
        win.webContents.send('dock-dimensions', { width: cb.width, height: cb.height, mode: cb.mode });
        win.webContents.send('compact-mode-changed', { isCompact: true });
      } else {
        const normalBounds = getDockBounds(disp);
        win.setBounds(normalBounds, true);
        win.webContents.send('dock-dimensions', { width: normalBounds.width, height: normalBounds.height, mode: normalBounds.mode });
        win.webContents.send('compact-mode-changed', { isCompact: false });
      }
    }
  }
  return { isCompact: isCompactMode };
}

function getDockBounds(display) {
  const d = display || getTargetDisplay();
  const b = d.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
  const settings = settingsStore.loadSettings();
  const mode = settings.position?.mode || 'top';
  
  if (mode === 'left') {
    const w = Math.min(Math.max(settings.position?.sidebarWidth || 340, 260), 520);
    return { x: b.x, y: b.y, width: w, height: b.height, mode: 'left' };
  } else if (mode === 'right') {
    const w = Math.min(Math.max(settings.position?.sidebarWidth || 340, 260), 520);
    return { x: b.x + b.width - w, y: b.y, width: w, height: b.height, mode: 'right' };
  } else {
    // top mode
    let h = settings.position?.height || getDynamicDockHeight(d);
    if (settings.position?.style === 'island') {
      const isRectangle = settings.position?.islandShape === 'rectangle';
      const defaultW = isRectangle ? 680 : 480;
      const islandW = Math.min(Math.max(settings.position?.islandWidth || defaultW, 380), 720);
      const islandH = 220;
      const islandX = b.x + Math.round((b.width - islandW) / 2);
      return { x: islandX, y: b.y, width: islandW, height: islandH, mode: 'top' };
    }
    return { x: b.x, y: b.y, width: b.width, height: h, mode: 'top' };
  }
}

let dockWindowsMap = new Map(); // displayId -> BrowserWindow
let mainWindow = null;
let lastBroadcastedPlayerState = null;
let lastBroadcastedVolume = null;
let lastExtractedAccent = null;

function sendToWindow(win, channel, ...args) {
  if (win && !win.isDestroyed() && win.webContents) {
    try {
      win.webContents.send(channel, ...args);
    } catch (_) {}
  }
}

function attachExternalLinkHandler(webContents) {
  if (!webContents) return;
  webContents.setWindowOpenHandler(({ url }) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
}

function broadcastToDocks(channel, ...args) {
  for (const win of dockWindowsMap.values()) {
    sendToWindow(win, channel, ...args);
  }
}

function broadcastToThemeWindows(channel, ...args) {
  broadcastToDocks(channel, ...args);
  sendToWindow(settingsWindow, channel, ...args);
  sendToWindow(peekWindow, channel, ...args);
}

function updateMainWindowRef() {
  const primaryId = String(screen.getPrimaryDisplay().id);
  mainWindow = dockWindowsMap.get(primaryId) || dockWindowsMap.values().next().value || null;
}

let settingsWindow = null;
let peekWindow = null;
let peekDismissTimeout = null;
let tray = null;
let dockWidth = 1920;
let scaledWidth = dockWidth;
let scaledHeight = 190;
let lyricsColor = 'white'; // 'white' or 'black'

// Ensure single instance (prevents multiple dock windows)
const isTestMode = process.env.NODE_ENV === 'test' || process.argv.includes('--test') || process.argv.includes('--test-peek');
const gotTheLock = isTestMode || app.requestSingleInstanceLock();
if (!gotTheLock) {
  console.log('[Main] Another instance is running, quitting.');
  app.quit();
} else {
  app.on('second-instance', () => {
    showDock();
  });
}
let isVisible = false;

// Zero-Wake Idle Deep Sleep state (0% CPU target after 3 mins paused)
let isDeepSleep = false;
let lastActivePlaybackTime = Date.now();
let lastMousePollTime = 0;
let deepSleepPauseTimer = null;
const DEEP_SLEEP_IDLE_MS = 3 * 60 * 1000;

function clearDeepSleepPauseTimer() {
  if (deepSleepPauseTimer) {
    clearTimeout(deepSleepPauseTimer);
    deepSleepPauseTimer = null;
  }
}

function scheduleDeepSleepCheck() {
  clearDeepSleepPauseTimer();
  if (isDeepSleep) return;
  const elapsed = Date.now() - lastActivePlaybackTime;
  const remaining = Math.max(1000, DEEP_SLEEP_IDLE_MS - elapsed);
  deepSleepPauseTimer = setTimeout(() => {
    deepSleepPauseTimer = null;
    const currentlyPlaying = lastBroadcastedPlayerState?.isPlaying !== undefined
      ? !!lastBroadcastedPlayerState.isPlaying
      : (lastBroadcastedPlayerState?.status === 'Playing');
    if (!currentlyPlaying && !isDeepSleep && (Date.now() - lastActivePlaybackTime >= DEEP_SLEEP_IDLE_MS)) {
      enterDeepSleep();
    }
  }, remaining);
}

function enterDeepSleep() {
  clearDeepSleepPauseTimer();
  if (isDeepSleep) return;
  isDeepSleep = true;
  console.log('[Main] Zero-Wake Idle Deep Sleep activated (0% CPU target)');
  broadcastToDocks('deep-sleep-mode', { isSleeping: true });
}

function wakeFromDeepSleep() {
  if (!isDeepSleep) return;
  isDeepSleep = false;
  lastActivePlaybackTime = Date.now();
  console.log('[Main] Waking from Deep Sleep mode');
  broadcastToDocks('deep-sleep-mode', { isSleeping: false });
  const currentlyPlaying = lastBroadcastedPlayerState?.isPlaying !== undefined
    ? !!lastBroadcastedPlayerState.isPlaying
    : (lastBroadcastedPlayerState?.status === 'Playing');
  if (!currentlyPlaying) {
    scheduleDeepSleepCheck();
  }
}

function updatePlaybackDeepSleep(isPlaying) {
  if (isPlaying) {
    lastActivePlaybackTime = Date.now();
    clearDeepSleepPauseTimer();
    if (isDeepSleep) wakeFromDeepSleep();
  } else {
    if (!isDeepSleep && Date.now() - lastActivePlaybackTime >= DEEP_SLEEP_IDLE_MS) {
      enterDeepSleep();
    } else if (!isDeepSleep && !deepSleepPauseTimer) {
      scheduleDeepSleepCheck();
    }
  }
}
let hideTimeout = null;
let showGraceUntil = Date.now() + 6000;
let initialLaunchPending = true;
let startupGraceTimer = null;

function getAutoHideDelayMs(settings) {
  const raw = String(settings?.behavior?.autoHideDelay || '300ms').trim().toLowerCase();
  if (raw === 'instant' || raw === '0' || raw === '0ms') return 0;
  if (raw.endsWith('ms')) {
    const n = parseFloat(raw.slice(0, -2));
    return Number.isFinite(n) && n >= 0 ? Math.min(10000, Math.round(n)) : 300;
  }
  if (raw.endsWith('s')) {
    const n = parseFloat(raw.slice(0, -1));
    return Number.isFinite(n) && n >= 0 ? Math.min(10000, Math.round(n * 1000)) : 300;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.min(10000, Math.round(n)) : 300;
}

let smtcProcess = null;
const platformTrackHistory = new Map(); // platformId -> chronological track array [oldest..newest] (max 25)
const platformCurrentTrackKey = new Map(); // platformId -> normKey of active item

function recordPlatformTrack(state) {
  if (!state || !state.title || state.type === 'noSession') return;
  const platform = (state.platform || 'spotify').toLowerCase();
  const list = platformTrackHistory.get(platform) || [];
  const normKey = `${state.title.toLowerCase().trim()}:::${(state.artist || '').toLowerCase().trim()}`;
  const prevCurKey = platformCurrentTrackKey.get(platform) || null;
  const prevCurIdx = prevCurKey ? list.findIndex((t) => t.normKey === prevCurKey) : -1;
  const existingIdx = list.findIndex((t) => t.normKey === normKey);
  const entry = {
    id: `history-${platform}-${normKey}`,
    normKey,
    title: state.title,
    artist: state.artist || 'Unknown Artist',
    album: state.album || '',
    albumArt: state.artBase64 || state.albumArt || null,
    duration_ms: state.durationMs || 0,
    platform,
    appName: state.appName || platform,
    isHistory: true,
    playedAt: Date.now(),
  };

  if (existingIdx >= 0) {
    // Keep existing artwork if new update omitted it, or prefer data: base64 over external url
    const prevArt = list[existingIdx].albumArt;
    if (!entry.albumArt && prevArt) entry.albumArt = prevArt;
    list[existingIdx] = entry;
  } else {
    // If stepping forward to a brand-new track while positioned back in history, trim stale forward branch
    if (prevCurIdx >= 0 && prevCurIdx < list.length - 1) {
      list.splice(prevCurIdx + 1);
    }
    list.push(entry);
    if (list.length > 25) {
      list.splice(0, list.length - 25);
    }
  }
  platformCurrentTrackKey.set(platform, normKey);
  platformTrackHistory.set(platform, list);
}
let cachedSystemVolume = typeof initialSettings.audio?.lastSystemVolume === 'number'
  ? initialSettings.audio.lastSystemVolume
  : null;
let cachedSystemMute = typeof initialSettings.audio?.lastSystemMuted === 'boolean'
  ? initialSettings.audio.lastSystemMuted
  : false;
let cachedSpotifyVolume = typeof initialSettings.audio?.lastSpotifyVolume === 'number'
  ? initialSettings.audio.lastSpotifyVolume
  : null;
let cachedAudioDevices = [];
let hasReceivedRealSystemVolume = false;
let pendingSystemVolumeResolvers = [];
let pendingAppVolumeResolvers = [];
let pendingAudioDevicesResolvers = [];
let lastSetSpotifyVolumeTime = 0;
let lastSetSystemVolumeTime = 0;

function resolveDevSmtcExePath(compressedPath, defaultDevPath) {
  const candidates = [compressedPath, defaultDevPath].filter((p) => {
    try { return fs.existsSync(p); } catch (_) { return false; }
  });
  if (candidates.length === 0) return compressedPath;
  if (candidates.length === 1) return candidates[0];
  candidates.sort((a, b) => {
    try {
      return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs;
    } catch (_) {
      return 0;
    }
  });
  return candidates[0];
}

function startSmtcSidecar() {
  if (config.playbackBackend !== 'smtc') return;
  if (process.platform !== 'win32') return;

  const compressedPath = path.join(__dirname, 'smtc-bridge', 'bin', 'Release', 'net10.0-windows10.0.19041.0', 'win-x64', 'publish_compressed', 'smtc-bridge.exe');
  const defaultDevPath = path.join(__dirname, 'smtc-bridge', 'bin', 'Release', 'net10.0-windows10.0.19041.0', 'win-x64', 'publish', 'smtc-bridge.exe');
  const exePath = app.isPackaged
    ? path.join(process.resourcesPath, 'smtc-bridge.exe')
    : resolveDevSmtcExePath(compressedPath, defaultDevPath);
  
  if (!fs.existsSync(exePath)) {
    console.error('[SMTC] Executable not found at:', exePath);
    return;
  }

  smtcProcess = spawn(exePath, [], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  if (smtcProcess.stderr) {
    smtcProcess.stderr.on('data', () => {});
  }

  let smtcBuffer = '';
  const smtcDecoder = new StringDecoder('utf8');
  smtcProcess.stdout.on('data', (data) => {
    smtcBuffer += smtcDecoder.write(data);
    const lines = smtcBuffer.split('\n');
    smtcBuffer = lines.pop(); // Keep the last partial line in the buffer
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const state = JSON.parse(line);
        if (state.type === 'systemVolume') {
          if (Date.now() - lastSetSystemVolumeTime < 2500) {
            // Suppress echo bounce during active user adjustments without dropping subsequent chunk lines
            continue;
          }
          if (typeof state.volume === 'number') cachedSystemVolume = state.volume;
          if (typeof state.isMuted === 'boolean') cachedSystemMute = state.isMuted;
          hasReceivedRealSystemVolume = true;
          while (pendingSystemVolumeResolvers.length > 0) {
            const resolve = pendingSystemVolumeResolvers.shift();
            resolve({ volume: cachedSystemVolume, isMuted: cachedSystemMute });
          }
          lastBroadcastedVolume = {
            volume: cachedSystemVolume,
            isMuted: cachedSystemMute,
          };
          broadcastToDocks('system-volume-changed', lastBroadcastedVolume);
          try {
            settingsStore.saveSettings({
              audio: {
                lastSystemVolume: cachedSystemVolume,
                lastSystemMuted: cachedSystemMute,
              }
            });
          } catch (_) {}
        } else if (state.type === 'spotifyVolume' || state.type === 'appVolume') {
          const validVol = typeof state.volume === 'number' && state.volume >= 0;
          if (pendingAppVolumeResolvers.length > 0) {
            const resolvedVol = validVol ? state.volume : (cachedSpotifyVolume ?? 50);
            while (pendingAppVolumeResolvers.length > 0) {
              const resolve = pendingAppVolumeResolvers.shift();
              resolve({ volume: resolvedVol, unavailable: !validVol });
            }
          }
          if (!validVol) continue;
          if (Date.now() - lastSetSpotifyVolumeTime < 2500) {
            // Suppress echo bounce during active user adjustments without dropping subsequent chunk lines
            continue;
          }
          cachedSpotifyVolume = state.volume;
          const appVolPayload = {
            volume: cachedSpotifyVolume,
            platform: state.platform || lastBroadcastedPlayerState?.platform || 'spotify',
            appName: state.appName || lastBroadcastedPlayerState?.appName || 'Media Player',
          };
          broadcastToDocks('app-volume-changed', appVolPayload);
          broadcastToDocks('spotify-volume-changed', appVolPayload);
          try {
            settingsStore.saveSettings({
              audio: {
                lastSpotifyVolume: cachedSpotifyVolume,
              }
            });
          } catch (_) {}
        } else if (state.type === 'audioDevices') {
          cachedAudioDevices = Array.isArray(state.devices) ? state.devices : [];
          while (pendingAudioDevicesResolvers.length > 0) {
            const resolve = pendingAudioDevicesResolvers.shift();
            resolve(cachedAudioDevices);
          }
          broadcastToDocks('audio-devices-changed', cachedAudioDevices);
          sendToWindow(settingsWindow, 'audio-devices-changed', cachedAudioDevices);
        } else if (state.type === 'appVolumeResult') {
          if (state.success === false) {
            console.warn('[SMTC] setAppVolume failed to match an active audio session for platform:', state.platform);
          }
        } else if (state.type === 'nowPlaying' || state.type === 'noSession' || state.title !== undefined) {
          const enrichedState = PlaybackBridgeService.enrichSmtcState(state);
          lastBroadcastedPlayerState = enrichedState;
          recordPlatformTrack(enrichedState);
          broadcastToDocks('smtc-player-state', enrichedState);
          sendToWindow(settingsWindow, 'smtc-player-state', enrichedState);

          // If an active or revealing track peek lacks artwork or SMTC delayed-retry delivered updated artBase64, patch in-place
          if (
            enrichedState.type === 'nowPlaying' &&
            enrichedState.artBase64 &&
            lastTrackPeekData &&
            enrichedState.artBase64 !== lastTrackPeekData.albumArt &&
            peekWindow &&
            !peekWindow.isDestroyed() &&
            (peekWindow.isVisible() || pendingPeekReveal) &&
            normalizeTrackKey(enrichedState.title, enrichedState.artist) === normalizeTrackKey(lastTrackPeekData.title, lastTrackPeekData.artist)
          ) {
            lastTrackPeekData = { ...lastTrackPeekData, albumArt: enrichedState.artBase64 };
            sendToWindow(peekWindow, 'track-peek-data', { ...lastTrackPeekData, isArtPatch: true });
          }

          const isPlaying = enrichedState.isPlaying !== undefined ? !!enrichedState.isPlaying : (enrichedState.status === 'Playing');
          updatePlaybackDeepSleep(isPlaying);
          if (enrichedState.title && discordRPC) {
            discordRPC.updateTrackActivity({
              title: enrichedState.title,
              artist: enrichedState.artist,
              album: enrichedState.album,
              albumArt: enrichedState.artBase64 || enrichedState.thumbnail,
              durationMs: enrichedState.durationMs,
              positionMs: enrichedState.positionMs,
              isPlaying: isPlaying,
              trackId: enrichedState.trackId,
              platform: enrichedState.platform,
              appName: enrichedState.appName,
            });
          }
        }
      } catch (err) {
        console.error('[SMTC] JSON parse error:', err.message);
      }
    }
  });

  smtcProcess.on('exit', (code) => {
    console.log('[SMTC] exited with code', code);
    smtcProcess = null;
    if (!app.isQuiting) {
      setTimeout(startSmtcSidecar, 3000); // restart on unexpected exit
    }
  });

  syncSmtcPlatformConfig();
}

function syncSmtcPlatformConfig(settingsOverride = null) {
  if (!smtcProcess || !smtcProcess.stdin) return;
  try {
    const s = settingsOverride || settingsStore.loadSettings();
    const pCfg = s.platforms || {};
    const enabledMap = pCfg.enabled || {};
    const enabledPlatforms = Object.keys(enabledMap).filter((k) => enabledMap[k] !== false);
    sendSmtcCommand({
      cmd: 'setPlatformConfig',
      switchMode: pCfg.switchMode || 'auto',
      pinnedPlatform: pCfg.pinnedPlatform || 'auto',
      enabledPlatforms: enabledPlatforms.length > 0
        ? enabledPlatforms
        : ['spotify', 'ytmusic', 'applemusic', 'tidal', 'deezer', 'soundcloud', 'amazonmusic', 'local'],
    });
  } catch (err) {
    console.warn('[SMTC] syncSmtcPlatformConfig warning:', err.message);
  }
}

function openPlatformTarget(platformId) {
  const targetMap = {
    spotify: 'spotify:',
    ytmusic: 'https://music.youtube.com',
    applemusic: 'https://music.apple.com',
    tidal: 'https://listen.tidal.com',
    deezer: 'https://www.deezer.com',
    soundcloud: 'https://soundcloud.com',
    amazonmusic: 'https://music.amazon.com',
    youtube: 'https://www.youtube.com',
  };
  const key = (platformId || lastBroadcastedPlayerState?.platform || 'spotify').toLowerCase();
  const target = targetMap[key] || 'spotify:';
  shell.openExternal(target);
  return { ok: true };
}

function sendSmtcCommand(cmdObj) {
  if (smtcProcess && smtcProcess.stdin) {
    console.log('[Main] sendSmtcCommand:', cmdObj);
    smtcProcess.stdin.write(JSON.stringify(cmdObj) + '\n');
  } else {
    console.warn('[Main] sendSmtcCommand failed: smtcProcess or stdin unavailable');
  }
}


function createDockWindowForDisplay(display) {
  const b = isCompactMode ? getCompactDockBounds(display) : getDockBounds(display);
  const dispId = String(display.id);

  console.log(`[Dock Window Create] Display ${dispId} (${b.width}x${b.height} at ${b.x},${b.y})`);

  const win = new BrowserWindow({
    width: b.width,
    height: b.height,
    x: b.x,
    y: b.y,
    icon: getAppIcon(),
    title: `ksync - ${dispId}`,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    useContentSize: false,
    alwaysOnTop: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    hasShadow: false,
    skipTaskbar: true,
    focusable: false,
    show: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
    autoHideMenuBar: true,
  });

  const appIcon = getAppIcon();
  if (appIcon && win.setIcon) {
    try {
      win.setIcon(appIcon);
    } catch (_) {}
  }

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setContentProtection(false);
  win.setIgnoreMouseEvents(false);
  win.setOpacity(isVisible ? 1 : 0);
  win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height }, false);

  const loadOptions = lastExtractedAccent ? {
    query: {
      accent: lastExtractedAccent.hex || '',
      rgb: lastExtractedAccent.rgb || '',
      soft: lastExtractedAccent.soft || '',
      glow: lastExtractedAccent.glow || '',
    }
  } : undefined;

  attachExternalLinkHandler(win.webContents);
  win.loadFile(path.join(__dirname, 'dist', 'index.html'), loadOptions);

  win.webContents.once('did-finish-load', () => {
    win.webContents.send('dock-dimensions', { width: b.width, height: b.height, mode: b.mode });
    win.webContents.send('compact-mode-changed', { isCompact: isCompactMode });
    win.webContents.send('dock-visible', isVisible);
    win.webContents.send('lyrics-color-changed', lyricsColor);
    if (lastBroadcastedPlayerState) {
      win.webContents.send('smtc-player-state', lastBroadcastedPlayerState);
    }
    if (lastBroadcastedVolume) {
      win.webContents.send('system-volume-changed', lastBroadcastedVolume);
    } else if (cachedSystemVolume !== null) {
      win.webContents.send('system-volume-changed', { volume: cachedSystemVolume, isMuted: cachedSystemMute });
    }
    if (cachedSpotifyVolume !== null) {
      const initAppVol = {
        volume: cachedSpotifyVolume,
        platform: lastBroadcastedPlayerState?.platform || 'spotify',
        appName: lastBroadcastedPlayerState?.appName || 'Media Player',
      };
      win.webContents.send('app-volume-changed', initAppVol);
      win.webContents.send('spotify-volume-changed', initAppVol);
    }
    if (cachedAudioDevices.length > 0) {
      win.webContents.send('audio-devices-changed', cachedAudioDevices);
    }
    if (lastExtractedAccent) {
      win.webContents.send('extracted-accent-sync', lastExtractedAccent);
    }
    win.webContents.send('bridge-status-changed', PlaybackBridgeService.getStatus());
    if (isSettingsOpen()) {
      win.webContents.send('settings-window-state', { isOpen: true });
    }
  });

  win.webContents.on('console-message', (event, level, message, line, sourceId) => {
    console.log(`[Renderer ${dispId} ${level}] ${message} (${path.basename(sourceId || '')}:${line})`);
  });

  win.webContents.on('render-process-gone', (_, details) => {
    console.error(`[Main ${dispId}] Renderer crashed:`, details.reason, details.exitCode);
  });

  win.webContents.on('did-fail-load', (_, code, desc, url) => {
    console.error(`[Main ${dispId}] Load failed:`, code, desc, url);
  });

  win.on('restore', () => {
    if (!win.isDestroyed()) {
      const settings = settingsStore.loadSettings();
      const targetDisp = settings.position?.targetDisplay === 'cursor'
        ? (screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) || display)
        : display;
      const curB = isCompactMode ? getCompactDockBounds(targetDisp) : getDockBounds(targetDisp);
      win.setBounds({ x: curB.x, y: curB.y, width: curB.width, height: curB.height }, false);
      win.setAlwaysOnTop(true, 'screen-saver');
    }
  });

  win.on('minimize', (e) => {
    e.preventDefault();
    if (!win.isDestroyed() && win.isMinimized()) {
      win.restore();
    }
  });

  win.on('close', (event) => {
    if (!app.isQuiting) {
      event.preventDefault();
      hideDock();
    }
  });

  win.on('closed', () => {
    dockWindowsMap.delete(dispId);
    updateMainWindowRef();
  });

  return win;
}

function syncDockWindows() {
  const settings = settingsStore.loadSettings();
  const target = settings.position?.targetDisplay || 'all';
  const activeDisplays = getActiveDisplaysForDock();

  // In 'cursor' (mouse travel) mode, keep exactly ONE dock window that follows the cursor
  // seamlessly between displays without destroying or remounting the React tree.
  if (target === 'cursor') {
    const activeDisp = activeDisplays[0] || screen.getPrimaryDisplay();
    const activeDispId = String(activeDisp.id);
    const b = getDockBounds(activeDisp);

    // Reuse any existing window
    let winToKeep = null;
    for (const [dispId, win] of dockWindowsMap.entries()) {
      if (win && !win.isDestroyed()) {
        if (!winToKeep) {
          winToKeep = win;
        } else {
          try { win.destroy(); } catch (_) {}
        }
      }
    }

    dockWindowsMap.clear();

    if (!winToKeep || winToKeep.isDestroyed()) {
      winToKeep = createDockWindowForDisplay(activeDisp);
    } else if (!isCompactMode) {
      const cur = winToKeep.getBounds();
      if (cur.x !== b.x || cur.y !== b.y || cur.width !== b.width || cur.height !== b.height) {
        winToKeep.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height }, false);
        sendToWindow(winToKeep, 'dock-dimensions', { width: b.width, height: b.height, mode: b.mode });
      }
      if (isVisible) {
        winToKeep.setOpacity(1);
        if (winToKeep.showInactive) winToKeep.showInactive();
        else winToKeep.show();
        winToKeep.setAlwaysOnTop(true, 'screen-saver');
      }
    }

    dockWindowsMap.set(activeDispId, winToKeep);
    updateMainWindowRef();
    return;
  }

  const activeDisplayIds = new Set(activeDisplays.map((d) => String(d.id)));

  // 1. Remove windows for displays no longer active
  for (const [dispId, win] of dockWindowsMap.entries()) {
    if (!activeDisplayIds.has(dispId)) {
      if (win && !win.isDestroyed()) {
        try {
          win.destroy();
        } catch (_) {}
      }
      dockWindowsMap.delete(dispId);
    }
  }

  // 2. Create or update windows for active displays
  for (const disp of activeDisplays) {
    const dispId = String(disp.id);
    const b = getDockBounds(disp);
    let win = dockWindowsMap.get(dispId);

    if (!win || win.isDestroyed()) {
      win = createDockWindowForDisplay(disp);
      dockWindowsMap.set(dispId, win);
    } else if (!isCompactMode) {
      const cur = win.getBounds();
      if (cur.x !== b.x || cur.y !== b.y || cur.width !== b.width || cur.height !== b.height) {
        win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height }, false);
        sendToWindow(win, 'dock-dimensions', { width: b.width, height: b.height, mode: b.mode });
      }
    }
  }

  updateMainWindowRef();
}

let mousePollInterval = null;
let screenListenersRegistered = false;
let ipcHandlersRegistered = false;
let updateServiceInitialized = false;

function createWindow() {
  const primary = screen.getPrimaryDisplay();
  const initBounds = getDockBounds(primary);
  dockWidth = initBounds.width;
  scaledWidth = initBounds.width;
  scaledHeight = initBounds.height;

  console.log('[Dock Init Responsive Multi-Display]', {
    initBounds,
    dockWidth,
    scaledWidth,
    scaledHeight,
  });

  try {
    isVisible = true;
    syncDockWindows();
    if (!startupGraceTimer) {
      startupGraceTimer = setTimeout(() => {
        startupGraceTimer = null;
        initialLaunchPending = false;
      }, 6500);
    }
    if (!deepSleepPauseTimer && !isDeepSleep) {
      scheduleDeepSleepCheck();
    }

    // Initialize OTA Auto-Updater (once)
    if (!updateServiceInitialized) {
      updateServiceInitialized = true;
      try {
        updateService.init(
          () => [...Array.from(dockWindowsMap.values()), settingsWindow].filter(Boolean),
          () => updateTrayMenu()
        );
      } catch (updaterErr) {
        console.warn('[Main] AutoUpdater init warning:', updaterErr.message);
      }
    }

    // Auto-hide functionality: fast 25ms polling loop across all active displays
    let mouseY = 0;
    let mouseX = 0;
    let lastCursorDisplayId = null;
    let triggerZoneEnterTime = 0;
    if (mousePollInterval) clearInterval(mousePollInterval);
    mousePollInterval = setInterval(() => {
      try {
        const settings = settingsStore.loadSettings();
        const mousePosition = screen.getCursorScreenPoint();
        mouseX = mousePosition.x;
        mouseY = mousePosition.y;

        // Multi-display mouse travel mode: seamlessly follow cursor monitor transitions
        const target = settings.position?.targetDisplay || 'all';
        if (target === 'cursor') {
          const currentDisp = screen.getDisplayNearestPoint(mousePosition);
          const currentDispId = currentDisp ? String(currentDisp.id) : null;
          if (currentDispId && currentDispId !== lastCursorDisplayId) {
            lastCursorDisplayId = currentDispId;
            syncDockWindows();
          }
        }

        if (settings.position?.pinned) {
          return;
        }

        // Throttle edge polling during Zero-Wake Deep Sleep when dock is hidden
        if (isDeepSleep && !isVisible) {
          const now = Date.now();
          if (now - lastMousePollTime < 350) return;
          lastMousePollTime = now;
        }

        const mode = settings.position?.mode || 'top';
        const rawTriggerDist = settings.position?.triggerDistance;
        const triggerDist = typeof rawTriggerDist === 'number' && rawTriggerDist >= 1 ? Math.min(60, Math.round(rawTriggerDist)) : 4;
        const triggerSpan = settings.position?.triggerSpan || 'full';
        const triggerWidthPct = typeof settings.position?.triggerWidthPct === 'number' ? settings.position.triggerWidthPct : 60;
        const triggerOffsetPct = typeof settings.position?.triggerOffsetPct === 'number' ? settings.position.triggerOffsetPct : 50;
        const triggerDelayMs = typeof settings.position?.triggerDelayMs === 'number' ? settings.position.triggerDelayMs : 0;

        let isInsideAnyDock = false;
        let isAnyTriggerZone = false;

        const activeDisplays = getActiveDisplaysForDock();
        for (const disp of activeDisplays) {
          const curBounds = disp.bounds;
          let insideThis = false;
          let triggerThis = false;

          if (mode === 'left') {
            const w = Math.min(Math.max(settings.position?.sidebarWidth || 340, 260), 520);
            insideThis =
              mouseX >= curBounds.x &&
              mouseX <= curBounds.x + w &&
              mouseY >= curBounds.y &&
              mouseY <= curBounds.y + curBounds.height;

            let inSpan = true;
            if (triggerSpan === 'compact') {
              const spanH = curBounds.height * 0.35;
              const minY = curBounds.y + (curBounds.height - spanH) / 2;
              inSpan = mouseY >= minY && mouseY <= (minY + spanH);
            } else if (triggerSpan === 'center') {
              const spanH = curBounds.height * 0.60;
              const minY = curBounds.y + (curBounds.height - spanH) / 2;
              inSpan = mouseY >= minY && mouseY <= (minY + spanH);
            } else if (triggerSpan === 'left') {
              const spanH = curBounds.height * 0.35;
              inSpan = mouseY >= curBounds.y && mouseY <= (curBounds.y + spanH);
            } else if (triggerSpan === 'right') {
              const spanH = curBounds.height * 0.35;
              inSpan = mouseY >= (curBounds.y + curBounds.height - spanH) && mouseY <= (curBounds.y + curBounds.height);
            } else if (triggerSpan === 'custom') {
              const heightFrac = Math.max(10, Math.min(100, triggerWidthPct)) / 100;
              const offsetFrac = Math.max(0, Math.min(100, triggerOffsetPct)) / 100;
              const spanH = curBounds.height * heightFrac;
              const minY = curBounds.y + (curBounds.height - spanH) * offsetFrac;
              inSpan = mouseY >= minY && mouseY <= (minY + spanH);
            } else {
              inSpan = true; // 'full'
            }

            triggerThis =
              mouseX >= (curBounds.x - 4) &&
              mouseX <= curBounds.x + triggerDist &&
              inSpan;
          } else if (mode === 'right') {
            const w = Math.min(Math.max(settings.position?.sidebarWidth || 340, 260), 520);
            insideThis =
              mouseX >= curBounds.x + curBounds.width - w &&
              mouseX <= curBounds.x + curBounds.width &&
              mouseY >= curBounds.y &&
              mouseY <= curBounds.y + curBounds.height;

            let inSpan = true;
            if (triggerSpan === 'compact') {
              const spanH = curBounds.height * 0.35;
              const minY = curBounds.y + (curBounds.height - spanH) / 2;
              inSpan = mouseY >= minY && mouseY <= (minY + spanH);
            } else if (triggerSpan === 'center') {
              const spanH = curBounds.height * 0.60;
              const minY = curBounds.y + (curBounds.height - spanH) / 2;
              inSpan = mouseY >= minY && mouseY <= (minY + spanH);
            } else if (triggerSpan === 'left') {
              const spanH = curBounds.height * 0.35;
              inSpan = mouseY >= curBounds.y && mouseY <= (curBounds.y + spanH);
            } else if (triggerSpan === 'right') {
              const spanH = curBounds.height * 0.35;
              inSpan = mouseY >= (curBounds.y + curBounds.height - spanH) && mouseY <= (curBounds.y + curBounds.height);
            } else if (triggerSpan === 'custom') {
              const heightFrac = Math.max(10, Math.min(100, triggerWidthPct)) / 100;
              const offsetFrac = Math.max(0, Math.min(100, triggerOffsetPct)) / 100;
              const spanH = curBounds.height * heightFrac;
              const minY = curBounds.y + (curBounds.height - spanH) * offsetFrac;
              inSpan = mouseY >= minY && mouseY <= (minY + spanH);
            } else {
              inSpan = true; // 'full'
            }

            triggerThis =
              mouseX >= curBounds.x + curBounds.width - triggerDist &&
              mouseX <= (curBounds.x + curBounds.width + 4) &&
              inSpan;
          } else {
            // top mode: strictly check mouseY >= curBounds.y to prevent multi-monitor vertical bleed
            const b = getDockBounds(disp);
            insideThis =
              mouseX >= b.x &&
              mouseX <= b.x + b.width &&
              mouseY >= b.y &&
              mouseY <= b.y + b.height;

            let inSpan = true;
            if (triggerSpan === 'dock') {
              inSpan = mouseX >= (b.x - 20) && mouseX <= (b.x + b.width + 20);
            } else if (triggerSpan === 'compact') {
              const spanW = curBounds.width * 0.35;
              const minX = curBounds.x + (curBounds.width - spanW) / 2;
              inSpan = mouseX >= minX && mouseX <= (minX + spanW);
            } else if (triggerSpan === 'center') {
              const spanW = curBounds.width * 0.60;
              const minX = curBounds.x + (curBounds.width - spanW) / 2;
              inSpan = mouseX >= minX && mouseX <= (minX + spanW);
            } else if (triggerSpan === 'left') {
              const spanW = curBounds.width * 0.35;
              inSpan = mouseX >= curBounds.x && mouseX <= (curBounds.x + spanW);
            } else if (triggerSpan === 'right') {
              const spanW = curBounds.width * 0.35;
              inSpan = mouseX >= (curBounds.x + curBounds.width - spanW) && mouseX <= (curBounds.x + curBounds.width);
            } else if (triggerSpan === 'custom') {
              const widthFrac = Math.max(10, Math.min(100, triggerWidthPct)) / 100;
              const offsetFrac = Math.max(0, Math.min(100, triggerOffsetPct)) / 100;
              const spanW = curBounds.width * widthFrac;
              const minX = curBounds.x + (curBounds.width - spanW) * offsetFrac;
              inSpan = mouseX >= minX && mouseX <= (minX + spanW);
            } else {
              inSpan = true; // 'full'
            }

            triggerThis =
              mouseY >= (curBounds.y - 4) &&
              mouseY <= curBounds.y + triggerDist &&
              inSpan;
          }

          if (insideThis) isInsideAnyDock = true;
          if (triggerThis) isAnyTriggerZone = true;
        }

        if (typeof mouseX === 'number' && typeof mouseY === 'number' && !isNaN(mouseX) && !isNaN(mouseY)) {
          if (isAnyTriggerZone) {
            if (triggerZoneEnterTime === 0) {
              triggerZoneEnterTime = Date.now();
            }
            const dwellPassed = (Date.now() - triggerZoneEnterTime) >= triggerDelayMs;
            if (dwellPassed) {
              initialLaunchPending = false;
              showGraceUntil = 0;
              cancelHide();
              if (!isVisible) {
                showDock();
              }
            }
          } else {
            triggerZoneEnterTime = 0;
            if (isInsideAnyDock) {
              initialLaunchPending = false;
              showGraceUntil = 0;
              cancelHide();
            } else {
              if (initialLaunchPending) return;
              if (Date.now() < showGraceUntil) return;
              if (isVisible) {
                const delayMs = getAutoHideDelayMs(settings);
                if (delayMs <= 0) performHide();
                else scheduleHide(delayMs);
              }
            }
          }
        }
      } catch (_) {}
    }, 25);

    // Dynamic screen display event listeners for hot-plugging & scaling
    if (!screenListenersRegistered) {
      screenListenersRegistered = true;
      screen.on('display-added', (event, newDisplay) => {
        console.log('[Screen] Display connected:', newDisplay.id);
        syncDockWindows();
        if (isVisible) showDock();
        updateTrayMenu();
      });

      screen.on('display-removed', (event, oldDisplay) => {
        console.log('[Screen] Display disconnected:', oldDisplay.id);
        syncDockWindows();
        if (isVisible) showDock();
        updateTrayMenu();
      });

      screen.on('display-metrics-changed', (event, display, changedMetrics) => {
        console.log('[Screen] Display metrics changed:', display.id, changedMetrics);
        syncDockWindows();
        if (isVisible) showDock();
        updateTrayMenu();
      });
    }

    if (!ipcHandlersRegistered) {
      ipcHandlersRegistered = true;

    // Handle mouse enter/leave events from renderer
    ipcMain.on('mouse-enter', () => {
      initialLaunchPending = false;
      showGraceUntil = 0;
      cancelHide();
    });

    ipcMain.on('mouse-leave', () => {
      if (isVisible) {
        const delayMs = getAutoHideDelayMs(settingsStore.loadSettings());
        if (delayMs <= 0) performHide();
        else scheduleHide(delayMs);
      }
    });

    ipcMain.on('scroll-hide', () => {
      performHide(true);
    });

    ipcMain.handle('get-dock-visibility', () => isVisible);
    ipcMain.handle('show-dock', () => showDock());
    ipcMain.handle('hide-dock', (_, force) => hideDock(force));

  // Live Bridge Queue -> Session History -> Public Catalog fallback
  async function handleGetMediaQueue(_, currentTrack) {
    try {
      const activeTrack = currentTrack || lastBroadcastedPlayerState;
      const activePlatform = (activeTrack?.platform || lastBroadcastedPlayerState?.platform || 'spotify').toLowerCase();
      const rawHistoryList = platformTrackHistory.get(activePlatform) || [];
      const bridgeStatus = PlaybackBridgeService.getStatus();
      const appLabel = activeTrack?.appName || activePlatform;
      const curHistKey = platformCurrentTrackKey.get(activePlatform) || null;
      const curHistIdx = curHistKey ? rawHistoryList.findIndex((t) => t.normKey === curHistKey) : (rawHistoryList.length - 1);
      const startHistIdx = rawHistoryList.length > 10
        ? Math.max(0, Math.min(rawHistoryList.length - 10, Math.max(0, curHistIdx - 6)))
        : 0;
      const chronologicalHistory = rawHistoryList
        .slice(startHistIdx, startHistIdx + 10)
        .map(({ normKey, ...rest }, idx, arr) => ({
          ...rest,
          isHistory: true,
          isCurrent: curHistKey ? normKey === curHistKey : (idx === arr.length - 1),
        }));

      const liveQueue = await PlaybackBridgeService.getLiveQueue(activePlatform, activeTrack);
      const isLiveQueue = Boolean(liveQueue && Array.isArray(liveQueue.items) && liveQueue.items.length > 0);

      const seen = new Set();
      const merged = [];
      const keyOf = (item) => `${(item?.title || '').toLowerCase().trim()}:::${(item?.artist || '').toLowerCase().trim()}`;

      if (isLiveQueue) {
        const liveKeys = new Set(liveQueue.items.map(keyOf));
        const liveHasCurrent = liveQueue.items.some((it) => it.isCurrent);
        for (const item of chronologicalHistory) {
          const key = keyOf(item);
          if (key && !liveKeys.has(key) && !seen.has(key)) {
            seen.add(key);
            merged.push(liveHasCurrent ? { ...item, isCurrent: false } : item);
          }
        }
        for (const item of liveQueue.items) {
          const key = keyOf(item);
          if (key && !seen.has(key)) {
            seen.add(key);
            merged.push({
              ...item,
              isLiveQueue: true,
              isBridgeQueue: true,
            });
          }
        }
        return {
          items: merged.slice(0, 40),
          source: liveQueue.source || `Up Next · ${appLabel}`,
          platform: liveQueue.platform || activePlatform,
          appName: liveQueue.appName || appLabel,
          isLiveQueue: true,
          isBridgeQueue: true,
          bridgeConnected: bridgeStatus.connected,
          bridgeStatus,
        };
      }

      let related = { items: [], source: 'Queue' };
      const title = activeTrack?.title || activeTrack?.name || '';
      const artist = activeTrack?.artist || '';
      const album = activeTrack?.album || '';
      if (title) {
        related = await CatalogService.getRelatedQueue(title, artist, album);
      }

      for (const item of chronologicalHistory) {
        const key = keyOf(item);
        if (key && !seen.has(key)) {
          seen.add(key);
          merged.push(item);
        }
      }

      for (const item of (related?.items || [])) {
        const key = keyOf(item);
        if (key && !seen.has(key)) {
          seen.add(key);
          merged.push({
            ...item,
            isRelated: true,
          });
        }
      }

      const source = (related?.items?.length > 0 && related.source && related.source !== 'Queue')
        ? related.source
        : (chronologicalHistory.length > 0 ? `Session History · ${appLabel}` : 'Queue');

      return {
        items: merged.slice(0, 30),
        source,
        platform: activePlatform,
        appName: appLabel,
        isLiveQueue: false,
        isBridgeQueue: false,
        bridgeConnected: bridgeStatus.connected,
        bridgeStatus,
      };
    } catch (err) {
      console.error('[main] media-get-queue fatal:', err.message);
      return {
        items: [],
        source: 'Queue',
        isLiveQueue: false,
        isBridgeQueue: false,
        bridgeConnected: false,
        bridgeStatus: PlaybackBridgeService.getStatus(),
      };
    }
  }

  ipcMain.handle('media-get-queue', handleGetMediaQueue);
  ipcMain.handle('spotify-get-queue', handleGetMediaQueue);

  async function executeSmtcSteps(cmd, count) {
    const steps = Math.min(Math.max(1, count || 1), 30);
    if (cmd === 'previous' && (lastBroadcastedPlayerState?.positionMs || 0) > 2500 && lastBroadcastedPlayerState?.canSeek !== false) {
      sendSmtcCommand({ cmd: 'seek', positionMs: 0 });
      await new Promise((r) => setTimeout(r, 150));
    }
    for (let i = 0; i < steps; i++) {
      sendSmtcCommand({ cmd });
      if (i < steps - 1) {
        await new Promise((r) => setTimeout(r, 280));
      }
    }
    return { ok: true };
  }

  ipcMain.handle('media-play-track', async (_, payload = {}) => {
    const { uri, queueOffset, track, contextUri } = payload || {};
    const activePlatform = (track?.platform || lastBroadcastedPlayerState?.platform || 'spotify').toLowerCase();

    // 1. Restart currently playing track silently in-app via SMTC seek + play
    if (track?.isCurrent || (queueOffset === 0 && !track?.isBridgeQueue)) {
      sendSmtcCommand({ cmd: 'seek', positionMs: 0 });
      sendSmtcCommand({ cmd: 'play' });
      return { ok: true, method: 'smtc-restart', platform: activePlatform, needsBridge: false };
    }

    // 2. Step back/forward inside SMTC session history without opening any browser/app
    if (track?.isHistory && !track?.isBridgeQueue && Number.isFinite(queueOffset) && queueOffset !== 0) {
      if (queueOffset < 0) {
        await executeSmtcSteps('previous', Math.abs(queueOffset));
        return { ok: true, method: 'smtc-skip-prev', platform: activePlatform, needsBridge: false };
      }
      await executeSmtcSteps('next', queueOffset);
      return { ok: true, method: 'smtc-skip-next', platform: activePlatform, needsBridge: false };
    }

    // 3. Route through Zero-Tab Local Playback Bridge (Pear Desktop / Extension / Search fallback)
    return PlaybackBridgeService.playTrack({
      track,
      queueOffset,
      contextUri,
      uri,
      activeState: lastBroadcastedPlayerState,
    });
  });

  ipcMain.handle('get-bridge-status', () => PlaybackBridgeService.getStatus());

  ipcMain.handle('open-bridge-extension-folder', async () => {
    const extPath = PlaybackBridgeService.getExtensionFolderPath(app);
    try {
      const errMsg = await shell.openPath(extPath);
      if (!errMsg) {
        return { ok: true, path: extPath };
      }
      const manifestPath = path.join(extPath, 'manifest.json');
      if (fs.existsSync(manifestPath)) {
        shell.showItemInFolder(manifestPath);
        return { ok: true, path: extPath };
      }
      return { ok: false, path: extPath, error: errMsg };
    } catch (err) {
      return { ok: false, path: extPath, error: err.message };
    }
  });

  function cleanLyricsString(str) {
    if (!str) return '';
    return str
      .replace(/\s*[\(\[](feat|ft|with|remaster|mix|version|deluxe|bonus|radio|edit|live|mono|stereo|anniversary|from|ost|original|soundtrack).*?[\)\]]/gi, '')
      .replace(/\s*-\s*(remaster|mix|version|radio|edit|live|mono|stereo|bonus|deluxe|from|ost|soundtrack).*$/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeLyricsStr(str) {
    if (!str) return '';
    return cleanLyricsString(str)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\p{L}\p{N}]/gu, '')
      .trim();
  }

  function lyricsLevenshtein(s1, s2) {
    if (!s1 || !s2) return 0;
    if (s1 === s2) return 1.0;
    const m = s1.length;
    const n = s2.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    const maxLen = Math.max(m, n);
    return 1 - (dp[m][n] / maxLen);
  }

  function matchLyricsTitle(target, candidate) {
    const nTarget = normalizeLyricsStr(target);
    const nCand = normalizeLyricsStr(candidate);
    if (!nTarget || !nCand) return 0;
    if (nTarget === nCand) return 1.0;
    return lyricsLevenshtein(nTarget, nCand);
  }

  function matchLyricsArtist(target, candidate) {
    const nTarget = normalizeLyricsStr(target);
    const nCand = normalizeLyricsStr(candidate);
    if (!nTarget || !nCand) return 0;
    if (nTarget === nCand) return 1.0;
    const tArtists = (target || '').toLowerCase().split(/[,&/]/).map(s => normalizeLyricsStr(s)).filter(Boolean);
    const cArtists = (candidate || '').toLowerCase().split(/[,&/]/).map(s => normalizeLyricsStr(s)).filter(Boolean);
    for (const t of tArtists) {
      for (const c of cArtists) {
        if (t === c || lyricsLevenshtein(t, c) >= 0.82) return 0.95;
      }
    }
    return lyricsLevenshtein(nTarget, nCand);
  }

  function parseLrcText(lrcText) {
    if (!lrcText) return [];
    const lines = [];
    const tagRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const parts = lrcText.split(/\r?\n/);
    for (const line of parts) {
      tagRe.lastIndex = 0;
      const timestamps = [];
      let m;
      let lastEnd = 0;
      while ((m = tagRe.exec(line)) !== null) {
        const min = parseInt(m[1], 10);
        const sec = parseInt(m[2], 10);
        const ms = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) : 0;
        timestamps.push(min * 60 + sec + ms / 1000);
        lastEnd = tagRe.lastIndex;
      }
      if (timestamps.length === 0) continue;
      const text = line.slice(lastEnd).replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '').trim();
      if (!text) continue;
      for (const startTime of timestamps) {
        lines.push({ text, startTime });
      }
    }
    lines.sort((a, b) => a.startTime - b.startTime);
    return lines;
  }

  function validateLyricsCandidate(item, title, artist, targetDurationSec) {
    if (!item) return { valid: false, reason: 'No item' };
    const candTitle = item.trackName || item.name || '';
    const candArtist = item.artistName || '';
    const candDuration = item.duration || 0;
    const hasTargetArtist = Boolean(normalizeLyricsStr(artist));

    // Gate 1: Title Verification (stricter when target artist metadata is empty)
    const titleScore = matchLyricsTitle(title, candTitle);
    const minTitleScore = hasTargetArtist ? 0.78 : 0.86;
    if (titleScore < minTitleScore) {
      return { valid: false, reason: `Title mismatch: ${titleScore.toFixed(2)} (${candTitle} vs ${title})` };
    }

    // Gate 2: Artist Verification (skipped if source track has no artist metadata)
    const artistScore = hasTargetArtist ? matchLyricsArtist(artist, candArtist) : 0.75;
    if (hasTargetArtist && artistScore < 0.70) {
      return { valid: false, reason: `Artist mismatch: ${artistScore.toFixed(2)} (${candArtist} vs ${artist})` };
    }

    // Gate 3: Duration Tolerance Check (strict: within 4.5 seconds)
    let durationScore = 1.0;
    if (targetDurationSec && targetDurationSec > 0 && candDuration > 0) {
      const durDelta = Math.abs(candDuration - targetDurationSec);
      if (durDelta > 4.5) {
        return { valid: false, reason: `Duration delta too large: ${durDelta.toFixed(1)}s` };
      }
      durationScore = Math.max(0, 1 - (durDelta / 4.5));
    }

    // Gate 4: Real Synchronized LRC Timestamps Required
    // Live karaoke requires verified timestamps. Never fake timestamps for plain lyrics.
    if (!item.syncedLyrics || item.syncedLyrics.trim().length === 0) {
      return { valid: false, reason: 'No verified synced LRC timestamps available' };
    }

    const lines = parseLrcText(item.syncedLyrics);
    if (lines.length < 3) return { valid: false, reason: 'Too few lines' };

    // Gate 5: Non-decreasing timestamps verification
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].startTime < lines[i - 1].startTime) return { valid: false, reason: 'Non-monotonic LRC' };
    }

    // Gate 6: Plausible timestamp span relative to song duration
    if (targetDurationSec && targetDurationSec > 0) {
      const firstTs = lines[0].startTime;
      const lastTs = lines[lines.length - 1].startTime;
      if (firstTs > targetDurationSec * 0.75) {
        return { valid: false, reason: 'First LRC line starts too late' };
      }
      if (lastTs > targetDurationSec + 8 || lastTs < targetDurationSec * 0.40) {
        return { valid: false, reason: `LRC timing span invalid (${lastTs}s vs ${targetDurationSec}s)` };
      }
    }

    const totalScore = (titleScore * 40) + (artistScore * 40) + (durationScore * 20);
    return { valid: true, lines, isSynced: true, score: totalScore };
  }

  const lyricsCache = new Map(); // cacheKey -> { value, expiresAt }
  const lyricsInFlight = new Map();

  function setLyricsCache(key, value, ttlMs) {
    if (lyricsCache.has(key)) lyricsCache.delete(key);
    else if (lyricsCache.size >= 150) {
      const oldest = lyricsCache.keys().next().value;
      if (oldest !== undefined) lyricsCache.delete(oldest);
    }
    lyricsCache.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  async function fetchVerifiedLyrics(track) {
    const rawTitle = track.title || track.name || '';
    const rawArtist = track.artist || (track.artists ? track.artists.map((a) => a.name).join(', ') : '');
    const duration = track.duration || (track.durationMs ? track.durationMs / 1000 : (track.duration_ms ? track.duration_ms / 1000 : 0));
    const cleanAlbum = cleanLyricsString(track.album || '');

    const cleanTitle = cleanLyricsString(rawTitle) || rawTitle.trim();
    const cleanArtist = cleanLyricsString(rawArtist);
    const primaryArtist = cleanArtist.split(/[,&/]/)[0].trim();
    const userAgent = 'ksync/1.0.0 (https://github.com/kiru-studio/Ksync)';

    console.log('[Lyrics Multi-Layer] Checking:', { cleanTitle, cleanArtist, primaryArtist, duration });

    // Layer 1: Exact GET signature match
    if (cleanTitle && cleanArtist && (cleanArtist !== primaryArtist || cleanAlbum || duration > 0)) {
      try {
        let url = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}`;
        if (duration > 0) url += `&duration=${Math.round(duration)}`;
        if (cleanAlbum) url += `&album_name=${encodeURIComponent(cleanAlbum)}`;
        const res = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(4000) });
        if (res.ok) {
          const data = await res.json();
          const v = validateLyricsCandidate(data, rawTitle, rawArtist, duration);
          if (v.valid && v.isSynced) {
            console.log('[Lyrics] Layer 1 Exact Match found:', v.lines.length, 'lines');
            return { lines: v.lines, provider: 'LRCLIB (Exact Synced)' };
          }
        }
      } catch (_) {}
    }

    // Layer 2: Clean Title + Primary Artist + Duration via GET
    if (cleanTitle && primaryArtist) {
      try {
        let url = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(primaryArtist)}`;
        if (duration > 0) url += `&duration=${Math.round(duration)}`;
        const res = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(4000) });
        if (res.ok) {
          const data = await res.json();
          const v = validateLyricsCandidate(data, rawTitle, rawArtist, duration);
          if (v.valid && v.isSynced) {
            console.log('[Lyrics] Layer 2 Primary Artist Match found:', v.lines.length, 'lines');
            return { lines: v.lines, provider: 'LRCLIB (Synced)' };
          }
        }
      } catch (_) {}
    }

    // Layer 3: Clean Title + Primary Artist (only when Layer 2 included duration)
    if (cleanTitle && primaryArtist && duration > 0) {
      try {
        const url = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(primaryArtist)}`;
        const res = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(4000) });
        if (res.ok) {
          const data = await res.json();
          const v = validateLyricsCandidate(data, rawTitle, rawArtist, duration);
          if (v.valid && v.isSynced) {
            console.log('[Lyrics] Layer 3 Match found:', v.lines.length, 'lines');
            return { lines: v.lines, provider: 'LRCLIB (Synced)' };
          }
        }
      } catch (_) {}
    }

    // Layer 4: Field Search (/api/search?track_name=...&artist_name=...)
    if (cleanTitle) {
      try {
        let url = `https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle)}`;
        if (primaryArtist) url += `&artist_name=${encodeURIComponent(primaryArtist)}`;
        const res = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(4000) });
        if (res.ok) {
          const results = await res.json();
          if (Array.isArray(results) && results.length > 0) {
            const candidates = [];
            for (const item of results) {
              const v = validateLyricsCandidate(item, rawTitle, rawArtist, duration);
              if (v.valid) candidates.push(v);
            }
            if (candidates.length > 0) {
              candidates.sort((a, b) => b.score - a.score);
              const best = candidates[0];
              console.log('[Lyrics] Layer 4 Field Search Match found:', best.lines.length, 'lines');
              return { lines: best.lines, provider: best.isSynced ? 'LRCLIB (Synced)' : 'LRCLIB' };
            }
          }
        }
      } catch (_) {}
    }

    // Layer 5: Fallback Full Search with Strict Multi-Layer Scoring
    if (cleanTitle) {
      try {
        const query = `${cleanTitle} ${primaryArtist}`.trim();
        const url = `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`;
        const res = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(4000) });
        if (res.ok) {
          const results = await res.json();
          if (Array.isArray(results) && results.length > 0) {
            const candidates = [];
            for (const item of results) {
              const v = validateLyricsCandidate(item, rawTitle, rawArtist, duration);
              if (v.valid) candidates.push(v);
            }
            if (candidates.length > 0) {
              candidates.sort((a, b) => b.score - a.score);
              const best = candidates[0];
              console.log('[Lyrics] Layer 5 Search Match found:', best.lines.length, 'lines');
              return { lines: best.lines, provider: best.isSynced ? 'LRCLIB (Synced)' : 'LRCLIB' };
            }
          }
        }
      } catch (_) {}
    }

    console.log('[Lyrics] Multi-layer verification exhausted. No verified lyrics found for track:', cleanTitle);
    return { lines: [], provider: null };
  }

  async function handleGetLyrics(_, track) {
    if (!track || (!track.title && !track.name)) {
      return { lines: [], provider: null };
    }
    const rawTitle = track.title || track.name || '';
    const rawArtist = track.artist || (track.artists ? track.artists.map((a) => a.name).join(', ') : '');
    const duration = track.duration || (track.durationMs ? track.durationMs / 1000 : (track.duration_ms ? track.duration_ms / 1000 : 0));
    const cacheKey = `${normalizeLyricsStr(rawTitle) || rawTitle.toLowerCase().trim()}:::${normalizeLyricsStr(rawArtist) || rawArtist.toLowerCase().trim()}:::${Math.round(duration || 0)}`;

    const cached = lyricsCache.get(cacheKey);
    if (cached) {
      if (Date.now() < cached.expiresAt) {
        return cached.value;
      }
      lyricsCache.delete(cacheKey);
    }

    if (lyricsInFlight.has(cacheKey)) {
      return lyricsInFlight.get(cacheKey);
    }

    const job = fetchVerifiedLyrics(track)
      .then((res) => {
        const hasLines = Array.isArray(res?.lines) && res.lines.length > 0;
        setLyricsCache(cacheKey, res, hasLines ? 15 * 60 * 1000 : 2 * 60 * 1000);
        return res;
      })
      .finally(() => {
        lyricsInFlight.delete(cacheKey);
      });

    lyricsInFlight.set(cacheKey, job);
    return job;
  }

  ipcMain.handle('media-get-lyrics', handleGetLyrics);
  ipcMain.handle('spotify-get-lyrics', handleGetLyrics);

  // Per-App Audio Session Volume (Pure Windows WASAPI via smtc-bridge)
  function handleSetAppVolume(_, payload) {
    const rawVolume = typeof payload === 'object' && payload !== null ? payload.volume : payload;
    const parsed = Number(rawVolume);
    if (!Number.isFinite(parsed)) {
      return { ok: false, error: 'Invalid volume' };
    }
    const clamped = Math.max(0, Math.min(100, Math.round(parsed)));
    cachedSpotifyVolume = clamped;
    lastSetSpotifyVolumeTime = Date.now();

    if (smtcProcess && smtcProcess.stdin) {
      sendSmtcCommand({ cmd: 'setAppVolume', volume: clamped });
    }

    const activePlatform = (lastBroadcastedPlayerState?.platform || 'spotify').toLowerCase();
    const appName = lastBroadcastedPlayerState?.appName || 'Media Player';
    const volPayload = {
      volume: clamped,
      platform: activePlatform,
      appName,
    };
    broadcastToDocks('app-volume-changed', volPayload);
    broadcastToDocks('spotify-volume-changed', volPayload);

    try {
      settingsStore.saveSettings({ audio: { lastSpotifyVolume: clamped } });
    } catch (_) {}

    return { ok: true, volume: clamped };
  }

  async function handleGetAppVolume() {
    if (smtcProcess && smtcProcess.stdin) {
      sendSmtcCommand({ cmd: 'getAppVolume' });
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          resolve({ volume: cachedSpotifyVolume ?? 50 });
        }, 400);
        pendingAppVolumeResolvers.push((val) => {
          clearTimeout(timer);
          resolve(val);
        });
      });
    }
    return { volume: cachedSpotifyVolume ?? 50 };
  }

  ipcMain.handle('set-app-volume', handleSetAppVolume);
  ipcMain.handle('spotify-set-volume', handleSetAppVolume);
  ipcMain.handle('get-app-volume', handleGetAppVolume);
  ipcMain.handle('get-spotify-volume', handleGetAppVolume);

  // Local Persistent Favorites IPCs
  ipcMain.handle('favorites-list', () => favoritesStore.getFavorites());
  ipcMain.handle('favorites-check', (_, payload) => favoritesStore.isFavorite(payload));
  ipcMain.handle('favorites-toggle', (_, payload, shouldSave) => {
    const result = favoritesStore.toggleFavorite(payload, shouldSave);
    if (result && result.ok) {
      const eventPayload = {
        favorites: result.favorites,
        isFavorite: result.isFavorite,
        item: result.item || null,
      };
      broadcastToDocks('favorites-changed', eventPayload);
      if (settingsWindow && !settingsWindow.isDestroyed() && settingsWindow.webContents) {
        try {
          settingsWindow.webContents.send('favorites-changed', eventPayload);
        } catch (_) {}
      }
    }
    return result;
  });

  // Windows CoreAudio Output Device Enumeration & Switching IPCs
  ipcMain.handle('get-audio-devices', async () => {
    if (smtcProcess && smtcProcess.stdin) {
      sendSmtcCommand({ cmd: 'getAudioDevices' });
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          resolve(cachedAudioDevices);
        }, 800);
        pendingAudioDevicesResolvers.push((devs) => {
          clearTimeout(timer);
          resolve(devs);
        });
      });
    }
    return cachedAudioDevices;
  });

  ipcMain.handle('set-audio-device', async (_, payload) => {
    const deviceId = typeof payload === 'string' ? payload : payload?.deviceId;
    if (!deviceId || typeof deviceId !== 'string') {
      return { ok: false, error: 'deviceId is required' };
    }
    if (!smtcProcess || !smtcProcess.stdin) {
      return { ok: false, error: 'SMTC audio bridge unavailable' };
    }
    sendSmtcCommand({ cmd: 'setAudioDevice', deviceId });
    const updatedDevices = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve(cachedAudioDevices);
      }, 800);
      pendingAudioDevicesResolvers.push((devs) => {
        clearTimeout(timer);
        resolve(devs);
      });
    });
    return { ok: true, deviceId, devices: updatedDevices };
  });

  // SMTC IPC Commands
  ipcMain.handle('smtc-play', () => sendSmtcCommand({ cmd: 'play' }));
  ipcMain.handle('smtc-pause', () => sendSmtcCommand({ cmd: 'pause' }));
  ipcMain.handle('smtc-play-pause', () => sendSmtcCommand({ cmd: 'playPause' }));
  ipcMain.handle('smtc-skip-next', () => sendSmtcCommand({ cmd: 'next' }));
  ipcMain.handle('smtc-skip-previous', () => sendSmtcCommand({ cmd: 'previous' }));
  ipcMain.handle('smtc-skip-n', async (_, count) => {
    console.log('[Main] smtc-skip-n called with count:', count);
    return executeSmtcSteps('next', count);
  });
  ipcMain.handle('smtc-skip-prev-n', async (_, count) => {
    console.log('[Main] smtc-skip-prev-n called with count:', count);
    return executeSmtcSteps('previous', count);
  });
  ipcMain.handle('smtc-seek', (_, positionMs) => sendSmtcCommand({ cmd: 'seek', positionMs }));
  ipcMain.handle('smtc-set-shuffle', (_, state) => {
    sendSmtcCommand({ cmd: 'setShuffle', state: !!state });
    return { ok: true, state: !!state };
  });
  ipcMain.handle('smtc-set-repeat', (_, state) => {
    const normalized = state === 'track' ? 'track' : (state === 'context' || state === 'list' ? 'context' : 'off');
    sendSmtcCommand({ cmd: 'setRepeat', state: normalized });
    return { ok: true, state: normalized };
  });
  ipcMain.handle('smtc-switch-session', (_, sessionId) => {
    sendSmtcCommand({ cmd: 'switchSession', sessionId });
    return { ok: true };
  });
  ipcMain.handle('smtc-get-state', () => lastBroadcastedPlayerState);

  ipcMain.handle('get-playback-backend', () => config.playbackBackend || 'smtc');

  // Windows Master Audio System Volume IPC Commands
  ipcMain.handle('get-system-volume', async () => {
    if (smtcProcess && smtcProcess.stdin) {
      sendSmtcCommand({ cmd: 'getSystemVolume' });
    }
    if (!hasReceivedRealSystemVolume && smtcProcess) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          resolve({ volume: cachedSystemVolume ?? 50, isMuted: cachedSystemMute });
        }, 800);
        pendingSystemVolumeResolvers.push((val) => {
          clearTimeout(timer);
          resolve(val);
        });
      });
    }
    return { volume: cachedSystemVolume ?? 50, isMuted: cachedSystemMute };
  });

  ipcMain.handle('set-system-volume', async (_, volume) => {
    const clamped = Math.max(0, Math.min(100, Math.round(volume)));
    cachedSystemVolume = clamped;
    lastSetSystemVolumeTime = Date.now();
    if (smtcProcess && smtcProcess.stdin) {
      sendSmtcCommand({ cmd: 'setSystemVolume', volume: clamped });
    }
    lastBroadcastedVolume = {
      volume: cachedSystemVolume,
      isMuted: cachedSystemMute,
    };
    broadcastToDocks('system-volume-changed', lastBroadcastedVolume);
    return { volume: cachedSystemVolume, isMuted: cachedSystemMute };
  });

  ipcMain.handle('set-system-mute', async (_, isMuted) => {
    cachedSystemMute = !!isMuted;
    if (smtcProcess && smtcProcess.stdin) {
      sendSmtcCommand({ cmd: 'setSystemMute', isMuted: cachedSystemMute });
    }
    lastBroadcastedVolume = {
      volume: cachedSystemVolume,
      isMuted: cachedSystemMute,
    };
    broadcastToDocks('system-volume-changed', lastBroadcastedVolume);
    return { volume: cachedSystemVolume, isMuted: cachedSystemMute };
  });

  // Multi-Monitor & Windows 11 Integration
  ipcMain.handle('get-all-displays', () => {
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    return displays.map((d, index) => ({
      id: String(d.id),
      index: index + 1,
      isPrimary: d.id === primary.id,
      width: d.bounds.width,
      height: d.bounds.height,
      label: `Display ${index + 1}${d.id === primary.id ? ' (Primary)' : ''} · ${d.bounds.width}×${d.bounds.height}`,
    }));
  });

  ipcMain.handle('wake-from-deep-sleep', () => wakeFromDeepSleep());
  ipcMain.handle('toggle-compact-mode', () => toggleCompactMode());
  ipcMain.handle('get-compact-mode', () => isCompactMode);

  ipcMain.handle('update-discord-rpc', (_, trackInfo) => {
    if (discordRPC) {
      discordRPC.updateTrackActivity(trackInfo);
    }
    return { ok: true };
  });

  ipcMain.handle('trigger-track-peek', (_, trackData) => {
    showTrackPeek(trackData);
    return { ok: true };
  });

  ipcMain.handle('get-current-peek-data', () => lastTrackPeekData);
  ipcMain.handle('get-current-accent', () => lastExtractedAccent);

  ipcMain.handle('dismiss-track-peek', (_, force = true) => {
    dismissTrackPeek(force !== false);
    return { ok: true };
  });

  ipcMain.on('save-extracted-accent', (event, accent) => {
    if (accent && accent.hex) {
      lastExtractedAccent = accent;
      broadcastToThemeWindows('extracted-accent-sync', accent);
    }
  });

  // Settings & Positioning IPC
  ipcMain.handle('get-settings', () => settingsStore.loadSettings());
  ipcMain.handle('save-settings', (_, newSettings) => {
    const updated = settingsStore.saveSettings(newSettings);
    syncDockWindows();
    broadcastToThemeWindows('settings-changed', updated);
    if (isSettingsActive()) showDock();
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      const b = getDockBounds(screen.getPrimaryDisplay());
      settingsWindow.webContents.send('dock-dimensions', { width: b.width, height: b.height, mode: b.mode });
    }
    if (newSettings && newSettings.behavior && discordRPC) {
      if (typeof newSettings.behavior.discordRPC === 'boolean') {
        discordRPC.setEnabled(newSettings.behavior.discordRPC);
      }
      if (typeof newSettings.behavior.discordPartySync === 'boolean') {
        discordRPC.setPartySync(newSettings.behavior.discordPartySync);
      }
      if (newSettings.behavior.discordClientId) {
        discordRPC.setClientId(newSettings.behavior.discordClientId);
      }
    }
    if (newSettings && newSettings.platforms) {
      syncSmtcPlatformConfig(updated);
    }
    updateTrayMenu();
    return updated;
  });
  ipcMain.handle('reset-settings', () => {
    const def = settingsStore.resetSettings();
    syncSmtcPlatformConfig(def);
    syncDockWindows();
    broadcastToThemeWindows('settings-changed', def);
    if (isSettingsActive()) showDock();
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      const b = getDockBounds(screen.getPrimaryDisplay());
      settingsWindow.webContents.send('dock-dimensions', { width: b.width, height: b.height, mode: b.mode });
    }
    if (discordRPC && def.behavior) {
      discordRPC.setEnabled(!!def.behavior.discordRPC);
      discordRPC.setPartySync(!!def.behavior.discordPartySync);
      if (def.behavior.discordClientId) {
        discordRPC.setClientId(def.behavior.discordClientId);
      }
    }
    updateTrayMenu();
    return def;
  });
  ipcMain.handle('toggle-pin', () => {
    const s = settingsStore.loadSettings();
    const isPinned = !s.position?.pinned;
    const updated = settingsStore.saveSettings({ position: { pinned: isPinned } });
    broadcastToThemeWindows('settings-changed', updated);
    if (isPinned) {
      showDock();
    }
    updateTrayMenu();
    return isPinned;
  });
  ipcMain.handle('set-dock-height', (_, height) => {
    const clamped = Math.min(Math.max(Number(height) || 190, 140), 320);
    const updated = settingsStore.saveSettings({ position: { height: clamped } });
    syncDockWindows();
    broadcastToThemeWindows('settings-changed', updated);
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      const b = getDockBounds(screen.getPrimaryDisplay());
      settingsWindow.webContents.send('dock-dimensions', { width: b.width, height: b.height, mode: b.mode });
    }
    return clamped;
  });
  ipcMain.handle('set-sidebar-width', (_, width) => {
    const clamped = Math.min(Math.max(Number(width) || 340, 260), 520);
    const updated = settingsStore.saveSettings({ position: { sidebarWidth: clamped } });
    syncDockWindows();
    broadcastToThemeWindows('settings-changed', updated);
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      const b = getDockBounds(screen.getPrimaryDisplay());
      settingsWindow.webContents.send('dock-dimensions', { width: b.width, height: b.height, mode: b.mode });
    }
    return clamped;
  });
  ipcMain.handle('open-spotify-app', () => {
    shell.openExternal('spotify:');
    return { ok: true };
  });
  ipcMain.handle('open-platform-app', (_, platformId) => openPlatformTarget(platformId));
  ipcMain.handle('open-external-url', (_, targetUrl) => {
    if (typeof targetUrl === 'string' && (targetUrl.startsWith('https://') || targetUrl.startsWith('http://'))) {
      shell.openExternal(targetUrl);
      return { ok: true };
    }
    return { ok: false, error: 'Invalid URL' };
  });
  ipcMain.handle('copy-text', (_, text) => {
    try {
      clipboard.writeText(String(text ?? ''));
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('open-settings-window', () => {
    openSettingsWindow();
    return { ok: true };
  });
  ipcMain.handle('open-settings-tab', (_, tab, focusSection) => {
    openSettingsWindow({ tab, focusSection });
    return { ok: true };
  });
  ipcMain.handle('is-settings-open', () => isSettingsOpen());
  ipcMain.handle('close-settings', () => {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.close();
    }
    broadcastSettingsState();
    return { ok: true };
  });
  ipcMain.handle('minimize-settings', () => {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.minimize();
    }
    broadcastSettingsState();
    const settings = settingsStore.loadSettings();
    if (!settings.position?.pinned) {
      performHide(true);
    }
    return { ok: true };
  });
  ipcMain.handle('get-dock-dimensions', (event) => {
    try {
      const senderWin = BrowserWindow.fromWebContents(event.sender);
      for (const [dispId, win] of dockWindowsMap.entries()) {
        if (win === senderWin) {
          const disp = screen.getAllDisplays().find((d) => String(d.id) === dispId);
          const b = getDockBounds(disp);
          return { width: b.width, height: b.height, mode: b.mode, x: b.x, y: b.y };
        }
      }
    } catch (_) {}
    const b = getDockBounds();
    return { width: b.width, height: b.height, mode: b.mode, x: b.x, y: b.y };
  });

  // OTA Auto-Updater IPC Handlers
  ipcMain.handle('check-for-updates', () => updateService.checkForUpdates(true));
  ipcMain.handle('download-update', () => updateService.downloadUpdate());
  ipcMain.handle('quit-and-install', () => updateService.quitAndInstall());
  ipcMain.handle('quit-app', () => quitApp());
  ipcMain.handle('get-app-version', () => app.getVersion());
  ipcMain.handle('get-update-status', () => updateService.getStatus());

  // Windows Startup / Login Item Settings
  ipcMain.handle('get-login-item-settings', () => {
    try {
      return app.getLoginItemSettings().openAtLogin;
    } catch (_) {
      return false;
    }
  });
  ipcMain.handle('set-login-item-settings', (_, openAtLogin) => {
    try {
      app.setLoginItemSettings({
        openAtLogin: !!openAtLogin,
        path: process.execPath,
      });
      return app.getLoginItemSettings().openAtLogin;
    } catch (err) {
      console.warn('[Main] setLoginItemSettings error:', err.message);
      return false;
    }
  });
    }

  } catch (err) {
    console.error('[Main] createWindow error:', err);
    throw err;
  }
}

function isAnyKsyncWindowFocused() {
  if (settingsWindow && !settingsWindow.isDestroyed() && settingsWindow.isFocused()) return true;
  if (peekWindow && !peekWindow.isDestroyed() && peekWindow.isFocused()) return true;
  for (const win of dockWindowsMap.values()) {
    if (win && !win.isDestroyed() && win.isFocused()) return true;
  }
  return false;
}

function isCursorInsideAnyDock() {
  try {
    const pt = screen.getCursorScreenPoint();
    const activeDisplays = getActiveDisplaysForDock();
    for (const disp of activeDisplays) {
      const b = isCompactMode ? getCompactDockBounds(disp) : getDockBounds(disp);
      const isInside = pt.x >= b.x && pt.x <= (b.x + b.width) && pt.y >= b.y && pt.y <= (b.y + b.height);
      if (isInside) return true;
    }
  } catch (_) {}
  return false;
}

function isSettingsActive() {
  if (!settingsWindow || settingsWindow.isDestroyed()) return false;
  if (settingsWindow.isMinimized() || !settingsWindow.isVisible()) return false;
  return settingsWindow.isFocused();
}

function isSettingsOpen() {
  if (!settingsWindow || settingsWindow.isDestroyed()) return false;
  if (settingsWindow.isMinimized()) return false;
  return settingsWindow.isVisible();
}

function broadcastSettingsState() {
  const open = isSettingsOpen();
  broadcastToDocks('settings-window-state', { isOpen: open });
}

let pendingSettingsNav = null;

function openSettingsWindow(navOptions = null) {
  const primary = screen.getPrimaryDisplay();
  const dockB = getDockBounds(primary);
  if (navOptions && (navOptions.tab || navOptions.focusSection)) {
    pendingSettingsNav = {
      tab: navOptions.tab || null,
      focusSection: navOptions.focusSection || null,
    };
  }

  if (settingsWindow && !settingsWindow.isDestroyed()) {
    if (settingsWindow.isMinimized()) settingsWindow.restore();
    settingsWindow.maximize();
    settingsWindow.show();
    settingsWindow.focus();
    broadcastSettingsState();
    showDock();
    setTimeout(showDock, 150);
    settingsWindow.webContents.send('dock-dimensions', { width: dockB.width, height: dockB.height, mode: dockB.mode });
    sendToWindow(settingsWindow, 'bridge-status-changed', PlaybackBridgeService.getStatus());
    if (lastExtractedAccent) {
      sendToWindow(settingsWindow, 'extracted-accent-sync', lastExtractedAccent);
    }
    if (pendingSettingsNav) {
      sendToWindow(settingsWindow, 'settings-navigate', pendingSettingsNav);
      pendingSettingsNav = null;
    }
    return;
  }

  const b = primary.bounds;

  settingsWindow = new BrowserWindow({
    width: b.width,
    height: b.height,
    minWidth: 800,
    minHeight: 560,
    icon: getAppIcon(),
    title: 'ksync',
    backgroundColor: '#09090b',
    backgroundMaterial: process.platform === 'win32' ? 'mica' : undefined,
    frame: false, // Sleek frameless Tony Stark HUD interface
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  attachExternalLinkHandler(settingsWindow.webContents);
  const query = {};
  if (lastExtractedAccent) {
    query.accent = lastExtractedAccent.hex || '';
    query.rgb = lastExtractedAccent.rgb || '';
    query.soft = lastExtractedAccent.soft || '';
    query.glow = lastExtractedAccent.glow || '';
  }
  if (pendingSettingsNav?.tab) {
    query.tab = String(pendingSettingsNav.tab);
  }
  if (pendingSettingsNav?.focusSection) {
    query.section = String(pendingSettingsNav.focusSection);
  }
  const settingsLoadOptions = {
    hash: 'settings',
    ...(Object.keys(query).length > 0 ? { query } : {}),
  };
  settingsWindow.loadFile(path.join(__dirname, 'dist', 'index.html'), settingsLoadOptions);

  settingsWindow.once('ready-to-show', () => {
    const appIcon = getAppIcon();
    if (appIcon && settingsWindow.setIcon) {
      try {
        settingsWindow.setIcon(appIcon);
      } catch (_) {}
    }
    settingsWindow.setContentProtection(false);
    settingsWindow.maximize();
    settingsWindow.show();
    broadcastSettingsState();
    showDock();
    setTimeout(showDock, 150);
    const currentDockBounds = getDockBounds(screen.getPrimaryDisplay());
    settingsWindow.webContents.send('dock-dimensions', {
      width: currentDockBounds.width,
      height: currentDockBounds.height,
      mode: currentDockBounds.mode,
    });
    if (lastExtractedAccent) {
      sendToWindow(settingsWindow, 'extracted-accent-sync', lastExtractedAccent);
    }
    sendToWindow(settingsWindow, 'bridge-status-changed', PlaybackBridgeService.getStatus());
    if (lastBroadcastedPlayerState) {
      settingsWindow.webContents.send('smtc-player-state', lastBroadcastedPlayerState);
    }
    if (cachedAudioDevices.length > 0) {
      settingsWindow.webContents.send('audio-devices-changed', cachedAudioDevices);
    }
    if (pendingSettingsNav) {
      sendToWindow(settingsWindow, 'settings-navigate', pendingSettingsNav);
      pendingSettingsNav = null;
    }
  });

  // Keep dock visible and unminimized whenever settings window is restored, shown, focused, or maximized
  settingsWindow.on('restore', () => {
    broadcastSettingsState();
    showDock();
    setTimeout(showDock, 150);
  });

  settingsWindow.on('focus', () => {
    broadcastSettingsState();
    showDock();
  });

  settingsWindow.on('blur', () => {
    setTimeout(() => {
      if (!isAnyKsyncWindowFocused() && !isCursorInsideAnyDock()) {
        const settings = settingsStore.loadSettings();
        if (!settings.position?.pinned) {
          console.log('[Main] Settings blurred and navigated away -> hiding dock');
          showGraceUntil = 0;
          performHide(true);
        }
      }
    }, 120);
  });

  settingsWindow.on('show', () => {
    broadcastSettingsState();
    showDock();
    setTimeout(showDock, 150);
  });

  settingsWindow.on('maximize', () => {
    broadcastSettingsState();
    showDock();
    setTimeout(showDock, 150);
  });

  settingsWindow.on('minimize', () => {
    broadcastSettingsState();
    const settings = settingsStore.loadSettings();
    if (!settings.position?.pinned) {
      performHide(true);
    }
  });

  settingsWindow.on('closed', () => {
    settingsWindow = null;
    broadcastSettingsState();
    scheduleHide(800);
  });
}

function normalizeTrackKey(title, artist) {
  return `${String(title || '').toLowerCase().trim()}:::${String(artist || '').toLowerCase().trim()}`;
}

function findCachedTrackArt(title, artist) {
  const targetKey = normalizeTrackKey(title, artist);
  if (!title) return null;
  if (
    lastBroadcastedPlayerState &&
    lastBroadcastedPlayerState.artBase64 &&
    normalizeTrackKey(lastBroadcastedPlayerState.title, lastBroadcastedPlayerState.artist) === targetKey
  ) {
    return lastBroadcastedPlayerState.artBase64;
  }
  for (const list of platformTrackHistory.values()) {
    const match = list.find((t) => t.normKey === targetKey && t.albumArt);
    if (match) return match.albumArt;
  }
  return null;
}

function getOrCreatePeekWindow() {
  if (peekWindow && !peekWindow.isDestroyed()) {
    return peekWindow;
  }

  const d = getTargetDisplay();
  const b = d.bounds;
  const peekW = 380;
  const peekH = 76;
  const peekX = Math.round(b.x + (b.width - peekW) / 2);
  const peekY = Math.round(b.y + 12);

  peekWindow = new BrowserWindow({
    width: peekW,
    height: peekH,
    x: peekX,
    y: peekY,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    focusable: false,
    hasShadow: false,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  peekWindow.setAlwaysOnTop(true, 'screen-saver');
  attachExternalLinkHandler(peekWindow.webContents);
  const loadOptions = {
    hash: 'peek',
    ...(lastExtractedAccent ? {
      query: {
        accent: lastExtractedAccent.hex || '',
        rgb: lastExtractedAccent.rgb || '',
        soft: lastExtractedAccent.soft || '',
        glow: lastExtractedAccent.glow || '',
      }
    } : {}),
  };
  peekWindow.loadFile(path.join(__dirname, 'dist', 'index.html'), loadOptions);

  peekWindow.webContents.once('did-finish-load', () => {
    sendToWindow(peekWindow, 'settings-changed', settingsStore.loadSettings());
    if (lastExtractedAccent) {
      sendToWindow(peekWindow, 'extracted-accent-sync', lastExtractedAccent);
    }
  });

  peekWindow.on('closed', () => {
    peekWindow = null;
  });

  return peekWindow;
}

let lastTrackPeekData = null;
let lastPeekShowTimestamp = 0;
let peekRequestToken = 0;
let pendingPeekReveal = false;
let pendingPeekRevealTimeout = null;

function showTrackPeek(trackData) {
  if (!trackData || !trackData.title) return;

  const settings = settingsStore.loadSettings();
  if (settings.behavior?.trackChangePeek === false) return;
  if (isVisible && !process.argv.includes('--test-peek')) return; // Do not peek if dock is already open/visible
  if (isSettingsOpen() && !process.argv.includes('--test-peek')) return; // Do not peek if settings window is open

  const fallbackArt = trackData.albumArt || findCachedTrackArt(trackData.title, trackData.artist) || null;
  const enrichedTrack = {
    ...trackData,
    albumArt: fallbackArt,
  };
  delete enrichedTrack.isArtPatch;

  const prevKey = lastTrackPeekData ? normalizeTrackKey(lastTrackPeekData.title, lastTrackPeekData.artist) : null;
  const nextKey = normalizeTrackKey(enrichedTrack.title, enrichedTrack.artist);
  const isSameTrack = Boolean(prevKey && prevKey === nextKey);
  const incomingIsArtPatch = Boolean(trackData.isArtPatch);

  const win = getOrCreatePeekWindow();
  const isCurrentlyActive = Boolean(win && !win.isDestroyed() && (win.isVisible() || pendingPeekReveal));

  // Explicit in-place art patch from renderer (must match active track; never re-opens dismissed peek)
  if (incomingIsArtPatch) {
    if (!isSameTrack || !isCurrentlyActive) return;
    if (enrichedTrack.albumArt && enrichedTrack.albumArt !== lastTrackPeekData.albumArt) {
      lastTrackPeekData = { ...lastTrackPeekData, albumArt: enrichedTrack.albumArt };
      sendToWindow(win, 'track-peek-data', { ...lastTrackPeekData, isArtPatch: true });
    }
    return;
  }

  // Deduplicate rapid multi-monitor triggerTrackPeek calls for the same track
  if (isSameTrack && (isCurrentlyActive || Date.now() - lastPeekShowTimestamp < 2500)) {
    if (enrichedTrack.albumArt && enrichedTrack.albumArt !== lastTrackPeekData.albumArt && isCurrentlyActive) {
      lastTrackPeekData = { ...lastTrackPeekData, albumArt: enrichedTrack.albumArt };
      sendToWindow(win, 'track-peek-data', { ...lastTrackPeekData, isArtPatch: true });
    }
    return;
  }

  lastTrackPeekData = enrichedTrack;
  const reqToken = ++peekRequestToken;
  lastPeekShowTimestamp = Date.now();

  if (pendingPeekRevealTimeout) {
    clearTimeout(pendingPeekRevealTimeout);
    pendingPeekRevealTimeout = null;
  }
  pendingPeekReveal = !win.isVisible();

  // Position at top center of target display only when bounds actually change
  const d = getTargetDisplay();
  const b = d.bounds;
  const peekW = 380;
  const peekH = 76;
  const peekX = Math.round(b.x + (b.width - peekW) / 2);
  const peekY = Math.round(b.y + 12);

  try {
    const curBounds = win.getBounds();
    if (curBounds.x !== peekX || curBounds.y !== peekY || curBounds.width !== peekW || curBounds.height !== peekH) {
      win.setBounds({ x: peekX, y: peekY, width: peekW, height: peekH }, false);
    }
  } catch (_) {}

  const deliverAndReveal = () => {
    if (!win || win.isDestroyed() || reqToken !== peekRequestToken) {
      pendingPeekReveal = false;
      return;
    }
    if (!process.argv.includes('--test-peek') && (isVisible || isSettingsOpen())) {
      pendingPeekReveal = false;
      return;
    }

    sendToWindow(win, 'settings-changed', settingsStore.loadSettings());
    if (lastExtractedAccent) {
      sendToWindow(win, 'extracted-accent-sync', lastExtractedAccent);
    }
    sendToWindow(win, 'track-peek-data', {
      ...lastTrackPeekData,
      isArtPatch: false,
    });

    if (!win.isVisible()) {
      pendingPeekRevealTimeout = setTimeout(() => {
        pendingPeekRevealTimeout = null;
        pendingPeekReveal = false;
        if (!win || win.isDestroyed() || reqToken !== peekRequestToken) return;
        if (!process.argv.includes('--test-peek') && (isVisible || isSettingsOpen())) return;
        win.setAlwaysOnTop(true, 'screen-saver');
        if (win.showInactive) {
          win.showInactive();
        } else {
          win.show();
        }
      }, 24);
    } else {
      pendingPeekReveal = false;
    }
  };

  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', deliverAndReveal);
  } else {
    deliverAndReveal();
  }

  // If artwork is still missing, resolve via CatalogService and patch in-place without flickering
  if (!enrichedTrack.albumArt && CatalogService && typeof CatalogService.resolveTrackMetadata === 'function') {
    CatalogService.resolveTrackMetadata(enrichedTrack.title, enrichedTrack.artist, enrichedTrack.album)
      .then((meta) => {
        if (!meta?.albumArt) return;
        if (reqToken !== peekRequestToken) return;
        if (!lastTrackPeekData || normalizeTrackKey(lastTrackPeekData.title, lastTrackPeekData.artist) !== nextKey) return;
        if (lastTrackPeekData.albumArt) return;
        lastTrackPeekData = { ...lastTrackPeekData, albumArt: meta.albumArt };
        if (win && !win.isDestroyed()) {
          sendToWindow(win, 'track-peek-data', { ...lastTrackPeekData, isArtPatch: true });
        }
      })
      .catch(() => {});
  }

  if (peekDismissTimeout) {
    clearTimeout(peekDismissTimeout);
    peekDismissTimeout = null;
  }
}

function dismissTrackPeek(force = false) {
  if (!force && Date.now() - lastPeekShowTimestamp < 850) {
    return;
  }
  pendingPeekReveal = false;
  if (pendingPeekRevealTimeout) {
    clearTimeout(pendingPeekRevealTimeout);
    pendingPeekRevealTimeout = null;
  }
  if (peekDismissTimeout) {
    clearTimeout(peekDismissTimeout);
    peekDismissTimeout = null;
  }
  if (peekWindow && !peekWindow.isDestroyed() && peekWindow.isVisible()) {
    peekWindow.hide();
  }
}

function showDock() {
  dismissTrackPeek(true);
  cancelHide();
  showGraceUntil = Date.now() + 600;
  isVisible = true;

  syncDockWindows();

  for (const [dispId, win] of dockWindowsMap.entries()) {
    if (win && !win.isDestroyed()) {
      const disp = screen.getAllDisplays().find((d) => String(d.id) === dispId) || screen.getPrimaryDisplay();
      const b = isCompactMode ? getCompactDockBounds(disp) : getDockBounds(disp);

      if (win.isMinimized()) {
        win.restore();
      }
      win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height }, false);
      if (win.webContents) {
        win.webContents.send('dock-dimensions', { width: b.width, height: b.height, mode: b.mode });
        win.webContents.send('compact-mode-changed', { isCompact: isCompactMode });
        win.webContents.send('dock-visible', true);
      }
      win.setOpacity(1);
      if (win.showInactive) {
        win.showInactive();
      } else {
        win.show();
      }
      win.setIgnoreMouseEvents(false);
      win.setAlwaysOnTop(true, 'screen-saver');
      win.moveTop();
    }
  }

  updateTrayMenu();
}

function scheduleHide(delayMs = 30) {
  const settings = settingsStore.loadSettings();
  if (settings.position?.pinned) return;
  if (isSettingsActive()) return; // Keep dock visible as live preview while settings is actively in use
  if (initialLaunchPending || Date.now() < showGraceUntil) return;
  if (delayMs <= 0) {
    performHide();
    return;
  }
  if (hideTimeout) return;
  hideTimeout = setTimeout(() => {
    hideTimeout = null;
    performHide();
  }, delayMs);
}

function cancelHide() {
  if (hideTimeout) {
    clearTimeout(hideTimeout);
    hideTimeout = null;
  }
}

function performHide(force = false) {
  const settings = settingsStore.loadSettings();
  if (!force && settings.position?.pinned) return;
  if (!force && isSettingsActive()) return; // Keep dock visible as live preview while settings is actively in use
  if (!isVisible) return;
  if (!force && (initialLaunchPending || Date.now() < showGraceUntil)) return;

  try {
    const pt = screen.getCursorScreenPoint();
    const activeDisplays = getActiveDisplaysForDock();
    for (const disp of activeDisplays) {
      const b = isCompactMode ? getCompactDockBounds(disp) : getDockBounds(disp);
      const isActuallyInside = pt.x >= b.x && pt.x <= (b.x + b.width) && pt.y >= b.y && pt.y <= (b.y + b.height);
      if (!force && isActuallyInside) {
        return;
      }
    }
  } catch (_) {}

  cancelHide();
  isVisible = false;
  console.log('[Main] Hiding dock smoothly across all active displays.');

  for (const win of dockWindowsMap.values()) {
    if (win && !win.isDestroyed() && win.webContents) {
      win.webContents.send('dock-visible', false);
      win.setIgnoreMouseEvents(true);
    }
  }

  setTimeout(() => {
    if (!isVisible) {
      for (const win of dockWindowsMap.values()) {
        if (win && !win.isDestroyed()) {
          win.setAlwaysOnTop(false);
          win.setOpacity(0);
          win.hide();
        }
      }
    }
  }, 240);

  updateTrayMenu();
}

function hideDock(force = false) {
  if (force) {
    performHide(true);
  } else {
    performHide();
  }
}

function buildTrayMenu() {
  const settings = settingsStore.loadSettings();
  const isPinned = !!settings.position?.pinned;
  const allDisplays = screen.getAllDisplays();
  const displayMenuItems = allDisplays.length > 1 ? [
    {
      label: 'Target Displays',
      submenu: [
        {
          label: 'All Displays (All Screens)',
          type: 'radio',
          checked: (settings.position?.targetDisplay || 'all') === 'all',
          click: () => {
            const updated = settingsStore.saveSettings({ position: { targetDisplay: 'all' } });
            syncDockWindows();
            broadcastToThemeWindows('settings-changed', updated);
            showDock();
            updateTrayMenu();
          },
        },
        {
          label: 'Primary Display',
          type: 'radio',
          checked: settings.position?.targetDisplay === 'primary',
          click: () => {
            const updated = settingsStore.saveSettings({ position: { targetDisplay: 'primary' } });
            syncDockWindows();
            broadcastToThemeWindows('settings-changed', updated);
            showDock();
            updateTrayMenu();
          },
        },
        {
          label: 'Follow Mouse Cursor',
          type: 'radio',
          checked: settings.position?.targetDisplay === 'cursor',
          click: () => {
            const updated = settingsStore.saveSettings({ position: { targetDisplay: 'cursor' } });
            syncDockWindows();
            broadcastToThemeWindows('settings-changed', updated);
            showDock();
            updateTrayMenu();
          },
        },
        ...allDisplays.map((disp, idx) => ({
          label: `Display ${idx + 1}${disp.id === screen.getPrimaryDisplay().id ? ' (Primary)' : ''} · ${disp.bounds.width}×${disp.bounds.height}`,
          type: 'radio',
          checked: String(settings.position?.targetDisplay) === String(disp.id),
          click: () => {
            const updated = settingsStore.saveSettings({ position: { targetDisplay: disp.id } });
            syncDockWindows();
            broadcastToThemeWindows('settings-changed', updated);
            showDock();
            updateTrayMenu();
          },
        })),
      ],
    },
    { type: 'separator' },
  ] : [];

  return Menu.buildFromTemplate([
    {
      label: 'Open Settings & Configurator',
      click: () => openSettingsWindow(),
    },
    { type: 'separator' },
    {
      label: isVisible ? 'Hide dock (Ctrl+Alt+S)' : 'Show dock (Ctrl+Alt+S)',
      click: () => {
        if (isVisible) hideDock(true);
        else showDock();
      },
    },
    {
      label: isPinned ? '✓ Dock Pinned (Always Open)' : 'Pin Dock (Always Open)',
      click: () => {
        const updated = settingsStore.saveSettings({ position: { pinned: !isPinned } });
        broadcastToThemeWindows('settings-changed', updated);
        if (!isPinned) showDock();
        updateTrayMenu();
      },
    },
    { type: 'separator' },
    ...displayMenuItems,
    {
      label: 'Dock Position',
      submenu: [
        {
          label: 'Top Bar Dock',
          type: 'radio',
          checked: (settings.position?.mode || 'top') === 'top',
          click: () => {
            const updated = settingsStore.saveSettings({ position: { mode: 'top' } });
            syncDockWindows();
            broadcastToThemeWindows('settings-changed', updated);
            showDock();
            updateTrayMenu();
          },
        },
        {
          label: 'Left Sidebar',
          type: 'radio',
          checked: settings.position?.mode === 'left',
          click: () => {
            const updated = settingsStore.saveSettings({ position: { mode: 'left' } });
            syncDockWindows();
            broadcastToThemeWindows('settings-changed', updated);
            showDock();
            updateTrayMenu();
          },
        },
        {
          label: 'Right Sidebar',
          type: 'radio',
          checked: settings.position?.mode === 'right',
          click: () => {
            const updated = settingsStore.saveSettings({ position: { mode: 'right' } });
            syncDockWindows();
            broadcastToThemeWindows('settings-changed', updated);
            showDock();
            updateTrayMenu();
          },
        },
      ],
    },
    { type: 'separator' },
    {
      label: `Open ${lastBroadcastedPlayerState?.appName || 'Music Player'}`,
      click: () => openPlatformTarget(lastBroadcastedPlayerState?.platform),
    },
    { type: 'separator' },
    ...getUpdateTrayMenuItems(),
    { type: 'separator' },
    { label: 'Quit', click: () => quitApp() },
  ]);
}

function getUpdateTrayMenuItems() {
  const status = updateService.getStatus();
  if (status.state === 'downloaded') {
    return [
      {
        label: `✓ Restart to Update (v${status.version || ''})`,
        click: () => updateService.quitAndInstall(),
      },
    ];
  }
  if (status.state === 'downloading') {
    return [
      {
        label: `Downloading update (${status.percent}%)...`,
        enabled: false,
      },
    ];
  }
  if (status.state === 'available') {
    return [
      {
        label: `Update Available (v${status.version})`,
        click: () => updateService.downloadUpdate(),
      },
    ];
  }
  if (status.state === 'checking') {
    return [
      {
        label: 'Checking for updates...',
        enabled: false,
      },
    ];
  }
  return [
    {
      label: 'Check for Updates...',
      click: () => updateService.checkForUpdates(true),
    },
  ];
}

function updateTrayMenu() {
  if (tray && !tray.isDestroyed()) tray.setContextMenu(buildTrayMenu());
}

function createTray() {
  const trayIconPath = path.join(__dirname, 'assets', 'tray-icon.png');
  const whiteLogoPath = path.join(__dirname, 'assets', 'k-logo-white.png');
  const blackLogoPath = path.join(__dirname, 'assets', 'k-logo-black.png');
  const fallbackPath = path.join(__dirname, 'assets', 'tray-fallback.png');
  let iconPath = fs.existsSync(trayIconPath) ? trayIconPath : (fs.existsSync(whiteLogoPath) ? whiteLogoPath : (fs.existsSync(blackLogoPath) ? blackLogoPath : null));
  if (!iconPath && !fs.existsSync(fallbackPath)) {
    const assetsDir = path.join(__dirname, 'assets');
    if (!fs.existsSync(assetsDir)) fs.mkdirSync(assetsDir, { recursive: true });
    const iconBase64 = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAOklEQVQ4T2NkYGD4z0ABYBzVMKoBBQMMAwz/Gf4z/Gf8z8jAwMTAwMTAwMTAwMTAwMTAwAAAohIHf2R0d3MAAAAASUVORK5CYII=';
    fs.writeFileSync(fallbackPath, Buffer.from(iconBase64, 'base64'));
  }
  if (!iconPath) iconPath = fallbackPath;
  let icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) {
    icon = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAOklEQVQ4T2NkYGD4z0ABYBzVMKoBBQMMAwz/Gf4z/Gf8z8jAwMTAwMTAwMTAwMTAwMTAwAAAohIHf2R0d3MAAAAASUVORK5CYII=');
  }
  // Windows tray needs a small icon (16x16) or it may not show
  const size = process.platform === 'win32' ? 16 : 22;
  const resized = icon.getSize().width > size ? icon.resize({ width: size, height: size }) : icon;
  tray = new Tray(resized.isEmpty() ? icon : resized);
  tray.setToolTip('ksync (Ctrl+Alt+S to toggle)');
  tray.setContextMenu(buildTrayMenu());

  tray.on('click', () => {
    if (isVisible) hideDock();
    else showDock();
  });
}

process.on('uncaughtException', (err) => {
  console.error('[Fatal]', err);
});

app.whenReady().then(() => {
  PlaybackBridgeService.on('status', (status) => {
    broadcastToDocks('bridge-status-changed', status);
    sendToWindow(settingsWindow, 'bridge-status-changed', status);
  });
  PlaybackBridgeService.start(app);
  startSmtcSidecar();
  createWindow();
  createTray();

  try {
    globalShortcut.register('CommandOrControl+Alt+S', () => {
      if (isVisible) hideDock();
      else showDock();
    });
    console.log('[Main] Hotkey Ctrl+Alt+S registered');

    globalShortcut.register('CommandOrControl+Shift+M', () => {
      toggleCompactMode();
    });
    console.log('[Main] Hotkey Ctrl+Shift+M registered for Compact Dynamic Island Mode');
  } catch (err) {
    console.warn('[Main] Failed to register global shortcut:', err.message);
  }
}).catch((err) => {
  console.error('[App ready error]', err);
});

function quitApp() {
  if (app.isQuiting) return;
  console.log('[Main] Quitting ksync application completely...');
  app.isQuiting = true;

  // Flush any debounced settings writes before destroying windows/exiting
  try {
    settingsStore.flushSettings();
  } catch (_) {}

  clearDeepSleepPauseTimer();
  if (startupGraceTimer) {
    clearTimeout(startupGraceTimer);
    startupGraceTimer = null;
  }

  // 1. Destroy tray icon immediately so it vanishes from Windows notification area
  if (tray && !tray.isDestroyed()) {
    try {
      tray.destroy();
      tray = null;
    } catch (_) {}
  }

  // 2. Clear polling timer & unregister global shortcuts
  if (mousePollInterval) {
    clearInterval(mousePollInterval);
    mousePollInterval = null;
  }
  try {
    globalShortcut.unregisterAll();
  } catch (_) {}

  // 3. Destroy RPC, playback bridge, and child processes
  if (discordRPC) {
    try { discordRPC.destroy(); } catch (_) {}
  }
  try { PlaybackBridgeService.stop(); } catch (_) {}
  if (smtcProcess) {
    try { smtcProcess.kill(); } catch (_) {}
    smtcProcess = null;
  }

  // 4. Destroy all open windows immediately
  for (const win of dockWindowsMap.values()) {
    if (win && !win.isDestroyed()) {
      try { win.destroy(); } catch (_) {}
    }
  }
  dockWindowsMap.clear();

  if (settingsWindow && !settingsWindow.isDestroyed()) {
    try { settingsWindow.destroy(); } catch (_) {}
    settingsWindow = null;
  }

  if (peekWindow && !peekWindow.isDestroyed()) {
    try { peekWindow.destroy(); } catch (_) {}
    peekWindow = null;
  }

  // 5. Exit application process cleanly
  try {
    app.quit();
  } catch (_) {}

  setTimeout(() => {
    try {
      process.exit(0);
    } catch (_) {}
  }, 150);
}

app.on('window-all-closed', () => {
  if (app.isQuiting) {
    quitApp();
    return;
  }
  console.log('[Main] window-all-closed – recreating window in 1s');
  mainWindow = null;
  setTimeout(() => {
    if (!mainWindow && !app.isQuiting) {
      createWindow();
    }
  }, 1000);
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// Handle app quit
app.on('before-quit', () => {
  quitApp();
});
