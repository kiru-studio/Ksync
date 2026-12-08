const net = require('net');
const crypto = require('crypto');

const DEFAULT_CLIENT_ID = '1565344513881411667'; // ksync Discord Application ID
const DEFAULT_PUBLIC_KEY = '830403cc06e95f9d1cd3ef64cb4e1eac37327e5a819b6aeca518cc020e8528f7';
const KSYNC_ICON_URL = 'https://cdn.discordapp.com/app-icons/1565344513881411667/2bbdab2f3f952153b750582c3abb1b79.png';

let CatalogService = null;
try {
  CatalogService = require('./CatalogService.js');
} catch (_) {}

const OPCODES = {
  HANDSHAKE: 0,
  FRAME: 1,
  CLOSE: 2,
  PING: 3,
  PONG: 4,
};

class DiscordRPCService {
  constructor(options = {}) {
    this.clientId = options.clientId || DEFAULT_CLIENT_ID;
    this.enabled = options.enabled !== false;
    this.partySync = options.partySync !== false;
    this.socket = null;
    this.isConnected = false;
    this.isConnecting = false;
    this.isReady = false;
    this.pendingActivity = null;
    this.reconnectTimer = null;
    this.lastActivity = null;
    this.lastSentTimestamp = 0;
    this.throttleTimer = null;
    this.currentTrackData = null;
    this.trackCache = new Map();
    this.maxCacheEntries = 300;
    this.negativeCacheTtlMs = 5 * 60 * 1000;

    if (this.enabled) {
      this.connect();
    }
  }

  formatMs(ms) {
    if (!ms || ms <= 0) return '';
    const totalSec = Math.round(ms / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }

  getTrackCache(cacheKey) {
    if (!cacheKey || !this.trackCache.has(cacheKey)) return null;
    const entry = this.trackCache.get(cacheKey);
    if (entry && entry._isFallback && (Date.now() - entry._cachedAt > this.negativeCacheTtlMs)) {
      this.trackCache.delete(cacheKey);
      return null;
    }
    if (!entry) return null;
    const { _cachedAt, _isFallback, ...clean } = entry;
    return clean;
  }

  setTrackCache(cacheKey, value, isFallback = false) {
    if (!cacheKey) return;
    if (this.trackCache.has(cacheKey)) {
      this.trackCache.delete(cacheKey);
    } else if (this.trackCache.size >= this.maxCacheEntries) {
      const oldestKey = this.trackCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.trackCache.delete(oldestKey);
      }
    }
    this.trackCache.set(cacheKey, {
      ...value,
      _cachedAt: Date.now(),
      _isFallback: Boolean(isFallback),
    });
  }

  async resolveTrackDetails(title, artist, album, currentArt, trackId) {
    if (!title) {
      return {
        albumArt: null,
        releaseUrl: null,
        spotifyUrl: 'https://open.spotify.com',
        album: album || null,
        trackId: null,
      };
    }

    const hasHttpArt = currentArt && typeof currentArt === 'string' && currentArt.startsWith('http');
    const searchUrl = `https://open.spotify.com/search/${encodeURIComponent(`${title} ${artist || ''}`.trim())}`;

    const cacheKey = `${(title || '').toLowerCase().trim()}:::${(artist || '').toLowerCase().trim()}`;
    const cachedHit = this.getTrackCache(cacheKey);
    if (cachedHit) {
      return cachedHit;
    }

    // Strategy 1: Zero-auth public CatalogService (Deezer + iTunes with TTL cache)
    if (CatalogService && typeof CatalogService.resolveTrackMetadata === 'function') {
      try {
        const meta = await CatalogService.resolveTrackMetadata(title, artist, album);
        if (meta && (meta.albumArt || meta.releaseUrl)) {
          const resObj = {
            albumArt: meta.albumArt || (hasHttpArt ? currentArt : null),
            releaseUrl: meta.releaseUrl || null,
            spotifyUrl: searchUrl,
            album: meta.album || album || null,
            trackId: null,
          };
          if (resObj.albumArt) {
            this.setTrackCache(cacheKey, resObj);
            return resObj;
          }
        }
      } catch (_) {}
    }

    // Strategy 2: Multi-Storefront Apple Music / iTunes Search fallback
    try {
      const cleanTitle = (title || '')
        .replace(/\s*[\(\[](feat|ft|with|remaster|mix|version|deluxe|bonus|radio|edit|live).*?[\)\]]/gi, '')
        .replace(/[\(\[]from\s+["']?[^"'\)\]]+["']?[\)\]]/gi, '')
        .trim();
      const primaryArtist = (artist || '').split(/[,&]/)[0].trim();

      const candidateUrls = [
        `https://itunes.apple.com/search?term=${encodeURIComponent(cleanTitle + ' ' + primaryArtist)}&media=music&limit=3`,
        `https://itunes.apple.com/search?term=${encodeURIComponent(cleanTitle)}&country=IN&limit=3`,
        `https://itunes.apple.com/search?term=${encodeURIComponent(cleanTitle)}&media=music&limit=3`,
      ];

      for (const url of candidateUrls) {
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
          if (res.ok) {
            const json = await res.json();
            const hit = json.results?.[0];
            const raw = hit?.artworkUrl100;
            if (raw) {
              const highRes = raw.replace('100x100bb', '600x600bb');
              const resObj = {
                albumArt: highRes,
                releaseUrl: hit?.trackViewUrl || hit?.collectionViewUrl || null,
                spotifyUrl: searchUrl,
                album: hit?.collectionName || album,
                trackId: null,
              };
              this.setTrackCache(cacheKey, resObj);
              return resObj;
            }
          }
        } catch (_) {}
      }
    } catch (_) {}

    // Strategy 3: Deezer public music catalog search fallback (universal, fast, no auth)
    try {
      const cleanTitle = (title || '')
        .replace(/\s*[\(\[](feat|ft|with|remaster|mix|version|deluxe|bonus|radio|edit|live).*?[\)\]]/gi, '')
        .trim();
      const primaryArtist = (artist || '').split(/[,&]/)[0].trim();
      const dzUrl = `https://api.deezer.com/search?q=${encodeURIComponent(cleanTitle + ' ' + primaryArtist)}&limit=1`;
      const dzRes = await fetch(dzUrl, { signal: AbortSignal.timeout(2500) });
      if (dzRes.ok) {
        const dzJson = await dzRes.json();
        const hit = dzJson.data?.[0];
        const cover = hit?.album?.cover_big || hit?.album?.cover_xl || hit?.album?.cover_medium;
        if (cover) {
          const resObj = {
            albumArt: cover,
            releaseUrl: hit?.link || null,
            spotifyUrl: searchUrl,
            album: hit?.album?.title || album,
            trackId: null,
          };
          this.setTrackCache(cacheKey, resObj);
          return resObj;
        }
      }
    } catch (_) {}

    // Fallback: Default search URL and provided HTTP art
    const fallback = {
      albumArt: hasHttpArt ? currentArt : null,
      releaseUrl: null,
      spotifyUrl: searchUrl,
      album,
      trackId: null,
    };
    this.setTrackCache(cacheKey, fallback, !fallback.albumArt && !fallback.releaseUrl);
    return fallback;
  }

  getPipePath(id = 0) {
    if (process.platform === 'win32') {
      return `\\\\.\\pipe\\discord-ipc-${id}`;
    }
    const env = process.env;
    const prefix = env.XDG_RUNTIME_DIR || env.TMPDIR || env.TMP || env.TEMP || '/tmp';
    return `${prefix.replace(/\/$/, '')}/discord-ipc-${id}`;
  }

  connect() {
    if (!this.enabled || this.isConnected || this.isConnecting) return;
    this.isConnecting = true;
    this.tryPipe(0);
  }

  tryPipe(pipeIndex) {
    if (pipeIndex > 9) {
      this.isConnecting = false;
      this.scheduleReconnect(25000);
      return;
    }

    const pipePath = this.getPipePath(pipeIndex);
    const sock = net.connect(pipePath);

    const cleanup = () => {
      sock.removeAllListeners();
      try { sock.destroy(); } catch (_) {}
    };

    sock.once('connect', () => {
      this.socket = sock;
      this.isConnected = true;
      this.isConnecting = false;
      this.isReady = false;
      this.setupSocketListeners();
      this.sendHandshake();
      console.log(`[DiscordRPC] Connected on ${pipePath}, waiting for READY event...`);
    });

    sock.once('error', () => {
      cleanup();
      this.tryPipe(pipeIndex + 1);
    });
  }

  setupSocketListeners() {
    if (!this.socket) return;

    let buffer = Buffer.alloc(0);

    this.socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);

      while (buffer.length >= 8) {
        const opcode = buffer.readInt32LE(0);
        const length = buffer.readInt32LE(4);

        if (buffer.length < 8 + length) {
          break;
        }

        const payloadStr = buffer.slice(8, 8 + length).toString('utf8');
        buffer = buffer.slice(8 + length);

        try {
          const payload = JSON.parse(payloadStr);
          if (payload.cmd === 'DISPATCH' && payload.evt === 'READY') {
            console.log(`[DiscordRPC] Handshake verified with Discord (User: ${payload.data?.user?.username || 'Unknown'})`);
            this.isReady = true;
            if (this.pendingActivity) {
              const pending = this.pendingActivity;
              this.pendingActivity = null;
              this.send(OPCODES.FRAME, pending);
            } else if (this.currentTrackData) {
              this.updateTrackActivity(this.currentTrackData);
            }
          } else if (payload.evt === 'ERROR') {
            console.warn('[DiscordRPC] Discord rejected presence:', payload.data?.message || payloadStr);
          }
        } catch (_) {}
      }
    });

    this.socket.on('close', () => {
      this.handleDisconnect();
    });

    this.socket.on('error', () => {
      this.handleDisconnect();
    });
  }

  handleDisconnect() {
    this.isConnected = false;
    this.isConnecting = false;
    this.isReady = false;
    if (this.socket) {
      try { this.socket.destroy(); } catch (_) {}
      this.socket = null;
    }
    this.scheduleReconnect(15000);
  }

  scheduleReconnect(delayMs = 15000) {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (!this.enabled) return;
    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, delayMs);
  }

  sendHandshake() {
    this.send(OPCODES.HANDSHAKE, {
      v: 1,
      client_id: this.clientId,
    });
  }

  send(opcode, payload) {
    if (!this.socket || !this.isConnected) return;

    try {
      const json = JSON.stringify(payload);
      const jsonLen = Buffer.byteLength(json, 'utf8');
      const packet = Buffer.alloc(8 + jsonLen);

      packet.writeInt32LE(opcode, 0);
      packet.writeInt32LE(jsonLen, 4);
      packet.write(json, 8, jsonLen, 'utf8');

      this.socket.write(packet);
    } catch (err) {
      console.warn('[DiscordRPC] Send error:', err.message);
    }
  }

  updateTrackActivity(data) {
    this.currentTrackData = data;
    if (!this.enabled) return;

    if (!this.isConnected && !this.isConnecting) {
      this.connect();
      return;
    }

    if (!data || !data.title) {
      this.clearActivity();
      return;
    }

    const cacheKey = `${(data.title || '').toLowerCase().trim()}:::${(data.artist || '').toLowerCase().trim()}`;
    const cachedMeta = this.getTrackCache(cacheKey);

    if (cachedMeta) {
      this.throttleDispatch(data, cachedMeta);
    } else {
      this.throttleDispatch(data, null);

      this.resolveTrackDetails(data.title, data.artist, data.album, data.albumArt, data.trackId).then((resolvedMeta) => {
        if (
          resolvedMeta &&
          this.currentTrackData &&
          this.currentTrackData.title === data.title &&
          (this.currentTrackData.artist || '') === (data.artist || '')
        ) {
          this.throttleDispatch(this.currentTrackData, resolvedMeta);
        }
      });
    }
  }

  throttleDispatch(data, meta) {
    const now = Date.now();
    const timeSinceLast = now - this.lastSentTimestamp;

    if (timeSinceLast < 1500) {
      if (this.throttleTimer) clearTimeout(this.throttleTimer);
      this.throttleTimer = setTimeout(() => {
        this.dispatchActivity(this.currentTrackData || data, meta);
      }, 1600 - timeSinceLast);
      return;
    }

    this.dispatchActivity(data, meta);
  }

  dispatchActivity(data, resolvedMeta = null) {
    this.lastSentTimestamp = Date.now();
    const {
      title,
      artist,
      album,
      albumArt,
      durationMs,
      positionMs,
      isPlaying,
      trackId,
      platform,
      appName,
    } = data;

    const cacheKey = `${(title || '').toLowerCase().trim()}:::${(artist || '').toLowerCase().trim()}`;
    const meta = resolvedMeta || this.getTrackCache(cacheKey) || {};

    const activePlatform = (platform || 'spotify').toLowerCase();
    const displayPlatformName = appName || (activePlatform === 'ytmusic' ? 'YouTube Music' : activePlatform === 'applemusic' ? 'Apple Music' : activePlatform === 'tidal' ? 'TIDAL' : activePlatform === 'deezer' ? 'Deezer' : activePlatform === 'soundcloud' ? 'SoundCloud' : activePlatform === 'amazonmusic' ? 'Amazon Music' : activePlatform === 'youtube' ? 'YouTube' : 'Spotify');

    const liveArtUrl = meta.albumArt || (albumArt && typeof albumArt === 'string' && albumArt.startsWith('http') ? albumArt : null);
    const queryStr = encodeURIComponent(`${title || ''} ${artist || ''}`.trim());
    const spotifyUrl = meta.spotifyUrl || `https://open.spotify.com/search/${queryStr}`;

    let listenUrl = spotifyUrl;
    let listenLabel = this.partySync ? '🎧 Listen Along on Spotify' : 'Listen on Spotify';
    if (activePlatform === 'ytmusic') {
      listenUrl = `https://music.youtube.com/search?q=${queryStr}`;
      listenLabel = 'Listen on YouTube Music';
    } else if (activePlatform === 'applemusic') {
      listenUrl = `https://music.apple.com/search?term=${queryStr}`;
      listenLabel = 'Listen on Apple Music';
    } else if (activePlatform === 'tidal') {
      listenUrl = `https://listen.tidal.com/search?q=${queryStr}`;
      listenLabel = 'Listen on TIDAL';
    } else if (activePlatform === 'deezer') {
      listenUrl = `https://www.deezer.com/search/${queryStr}`;
      listenLabel = 'Listen on Deezer';
    } else if (activePlatform === 'soundcloud') {
      listenUrl = `https://soundcloud.com/search?q=${queryStr}`;
      listenLabel = 'Listen on SoundCloud';
    } else if (activePlatform === 'amazonmusic') {
      listenUrl = `https://music.amazon.com/search/${queryStr}`;
      listenLabel = 'Listen on Amazon Music';
    } else if (activePlatform === 'youtube') {
      listenUrl = `https://www.youtube.com/results?search_query=${queryStr}`;
      listenLabel = 'Watch on YouTube';
    } else if (activePlatform === 'browser' || activePlatform === 'local') {
      listenUrl = (meta.releaseUrl && meta.releaseUrl.startsWith('http')) ? meta.releaseUrl : `https://music.youtube.com/search?q=${queryStr}`;
      listenLabel = `Playing on ${displayPlatformName}`.slice(0, 32);
    }

    const displayAlbum = meta.album || album;

    const durStr = this.formatMs(durationMs);
    const largeHoverText = [displayAlbum || title, durStr].filter(Boolean).join(' • ');
    const statusSmallText = isPlaying ? `Playing on ${displayPlatformName} · ksync` : `${displayPlatformName} • Paused`;

    const activity = {
      type: 2, // 2 = "Listening to Ksync"
      details: (title || 'Unknown Track').slice(0, 128),
      state: (artist ? `by ${artist}` : displayPlatformName).slice(0, 128),
      assets: liveArtUrl
        ? {
            large_image: liveArtUrl,
            large_text: largeHoverText.slice(0, 128),
            small_image: KSYNC_ICON_URL,
            small_text: statusSmallText.slice(0, 128),
          }
        : {
            large_image: KSYNC_ICON_URL,
            large_text: (displayAlbum || title || 'ksync').slice(0, 128),
            small_image: KSYNC_ICON_URL,
            small_text: statusSmallText.slice(0, 128),
          },
      instance: false,
    };

    // Calculate dynamic track timestamps for live progress bar on Discord (only when playing)
    if (isPlaying && durationMs && durationMs > 0) {
      const now = Date.now();
      const pos = Math.max(0, positionMs || 0);
      const startSec = Math.floor((now - pos) / 1000);
      const endSec = Math.floor((now + (durationMs - pos)) / 1000);
      activity.timestamps = {
        start: startSec,
        end: endSec,
      };
    }

    // Action buttons (up to 2 allowed by Discord).
    // Note: Discord RPC strictly forbids sending 'party' and 'buttons' together (they are mutually exclusive).
    activity.buttons = [
      {
        label: listenLabel.slice(0, 32),
        url: listenUrl,
      },
      {
        label: 'Get ksync',
        url: 'https://github.com/kiru-studio/Ksync',
      },
    ];

    const payload = {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity,
      },
      nonce: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    };

    if (!this.isConnected || !this.isReady) {
      this.pendingActivity = payload;
      if (!this.isConnected && !this.isConnecting) {
        this.connect();
      }
      return;
    }

    this.send(OPCODES.FRAME, payload);
  }

  clearActivity() {
    this.currentTrackData = null;
    this.pendingActivity = null;
    if (!this.isConnected || !this.isReady) return;

    const payload = {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity: null,
      },
      nonce: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    };

    this.send(OPCODES.FRAME, payload);
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    if (!this.enabled) {
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      if (this.throttleTimer) {
        clearTimeout(this.throttleTimer);
        this.throttleTimer = null;
      }
      this.pendingActivity = null;
      if (this.isConnected && this.isReady) {
        this.clearActivity();
      }
      if (this.socket) {
        try { this.socket.destroy(); } catch (_) {}
        this.socket = null;
      }
      this.isConnected = false;
      this.isConnecting = false;
      this.isReady = false;
    } else {
      this.connect();
    }
  }

  setClientId(clientId) {
    if (clientId && clientId !== this.clientId) {
      this.clientId = clientId;
      if (this.isConnected) {
        this.handleDisconnect();
        this.connect();
      }
    }
  }

  setPartySync(enabled) {
    this.partySync = !!enabled;
    if (this.currentTrackData) {
      this.updateTrackActivity(this.currentTrackData);
    }
  }

  destroy() {
    this.enabled = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.throttleTimer) clearTimeout(this.throttleTimer);
    if (this.socket) {
      try { this.socket.destroy(); } catch (_) {}
      this.socket = null;
    }
  }
}

module.exports = DiscordRPCService;
