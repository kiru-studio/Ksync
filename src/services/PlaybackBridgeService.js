/**
 * Localhost Zero-Tab Playback & Live Queue Bridge for Ksync (CommonJS, Node built-ins only).
 * Hosts an HTTP + RFC 6455 WebSocket server strictly on 127.0.0.1:47293 for the Ksync browser
 * extension and also integrates silently with Pear Desktop (th-ch/youtube-music) on 127.0.0.1:26538.
 */
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const { EventEmitter } = require('events');
const CatalogService = require('./CatalogService');

const BRIDGE_HOST = '127.0.0.1';
const BRIDGE_PORT = 47293;
const PEAR_API_BASE = 'http://127.0.0.1:26538';
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_PAYLOAD_BYTES = 2 * 1024 * 1024;
const COMMAND_TIMEOUT_MS = 4500;
const PEAR_POLL_INTERVAL_MS = 5000;

function isAllowedOrigin(origin) {
  if (!origin || typeof origin !== 'string' || !origin.trim()) {
    return true;
  }
  return /^(chrome-extension|edge-extension|moz-extension):\/\/[a-z0-9._-]+$/i.test(origin.trim());
}

function extractVideoId(urlOrUri) {
  if (!urlOrUri || typeof urlOrUri !== 'string') return null;
  try {
    const u = new URL(urlOrUri);
    const v = u.searchParams.get('v');
    if (v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) return v;
    if (/youtu\.be$/i.test(u.hostname)) {
      const seg = u.pathname.replace(/^\/+/, '').split('/')[0];
      if (seg && /^[A-Za-z0-9_-]{6,20}$/.test(seg)) return seg;
    }
    const shortsMatch = u.pathname.match(/\/shorts\/([A-Za-z0-9_-]{6,20})/);
    if (shortsMatch) return shortsMatch[1];
  } catch (_) {}
  const direct = urlOrUri.match(/(?:[?&]v=|youtu\.be\/)([A-Za-z0-9_-]{6,20})/);
  return direct ? direct[1] : null;
}

function normalizeMatchPair(title, artist) {
  const nt = CatalogService.normalizeText(title || '') || String(title || '').toLowerCase().trim();
  const na = CatalogService.normalizeText(CatalogService.extractPrimaryArtist(artist || '')) || String(artist || '').toLowerCase().trim();
  return { nt, na };
}

function tracksMatch(a, b) {
  if (!a || !b) return false;
  if (a.videoId && b.videoId && a.videoId === b.videoId) return true;
  const pa = normalizeMatchPair(a.title, a.artist);
  const pb = normalizeMatchPair(b.title, b.artist);
  if (!pa.nt || !pb.nt) return false;
  if (pa.nt === pb.nt) {
    if (!pa.na || !pb.na) return true;
    return pa.na === pb.na || pa.na.includes(pb.na) || pb.na.includes(pa.na);
  }
  const score = CatalogService.scoreCandidate(a.title || '', a.artist || '', a.album || '', b.title || '', b.artist || '', b.album || '');
  return score >= 80;
}

function encodeWsFrame(opcode, payloadBuffer) {
  const len = payloadBuffer.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuffer]);
}

function sendWsJson(socket, obj) {
  if (!socket || socket.destroyed || !socket.writable) return false;
  try {
    const payload = Buffer.from(JSON.stringify(obj), 'utf8');
    socket.write(encodeWsFrame(0x1, payload));
    return true;
  } catch (_) {
    return false;
  }
}

function normalizeDurationMs(rawDuration) {
  if (typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0) {
    return rawDuration > 1000 ? Math.round(rawDuration) : Math.round(rawDuration * 1000);
  }
  if (typeof rawDuration === 'string') {
    const parts = rawDuration.trim().split(':').map((p) => parseInt(p, 10));
    if (parts.every((n) => Number.isFinite(n))) {
      if (parts.length === 2) return (parts[0] * 60 + parts[1]) * 1000;
      if (parts.length === 3) return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
    }
  }
  return 0;
}

function mapPearQueueItems(rawData) {
  const list = Array.isArray(rawData?.items) ? rawData.items : (Array.isArray(rawData) ? rawData : []);
  const mapped = [];
  list.forEach((entry, idx) => {
    const renderer =
      entry?.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer ||
      entry?.playlistPanelVideoRenderer ||
      entry;
    if (!renderer) return;

    const titleRuns = renderer.title?.runs;
    const title = renderer.title?.simpleText ||
      (Array.isArray(titleRuns) ? titleRuns.map((r) => r.text || '').join('') : (typeof renderer.title === 'string' ? renderer.title : ''));

    if (!title) return;

    let artist = renderer.artist || renderer.author || '';
    if (!artist && Array.isArray(renderer.longBylineText?.runs)) {
      artist = renderer.longBylineText.runs
        .filter((r) => {
          const t = (r.text || '').trim();
          return t && t !== '•' && t !== '·' && t !== '&' && !/^\d+:\d{2}$/.test(t);
        })
        .slice(0, 1)
        .map((r) => r.text)
        .join('');
    }
    if (!artist && Array.isArray(renderer.shortBylineText?.runs)) {
      artist = renderer.shortBylineText.runs.map((r) => r.text || '').join('').trim();
    }

    const thumbs = renderer.thumbnail?.thumbnails;
    const albumArt = renderer.albumArt || renderer.imageSrc ||
      (Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1].url : null);

    const videoId = renderer.videoId || renderer.navigationEndpoint?.watchEndpoint?.videoId || null;
    const durationMs = normalizeDurationMs(renderer.durationMs || renderer.duration_ms || renderer.duration || renderer.lengthText?.simpleText || renderer.lengthText?.runs?.[0]?.text);
    const isCurrent = Boolean(renderer.selected || entry?.selected);

    mapped.push({
      id: videoId ? `pear:${videoId}` : `pear:${idx}:${title}`,
      title: title.trim(),
      artist: String(artist || '').trim(),
      album: renderer.album || '',
      albumArt: albumArt || null,
      duration_ms: durationMs,
      durationMs,
      videoId,
      queueIndex: idx,
      isCurrent,
      isLiveQueue: true,
      isBridgeQueue: true,
      platform: 'ytmusic',
      sourceUrl: videoId ? `https://music.youtube.com/watch?v=${videoId}` : null,
    });
  });
  return mapped;
}

class PlaybackBridgeService extends EventEmitter {
  constructor(options = {}) {
    super();
    this.host = options.host || BRIDGE_HOST;
    this.port = Number.isInteger(options.port) ? options.port : BRIDGE_PORT;
    this.disablePearPoll = Boolean(options.disablePearPoll);
    this.pearApiBase = options.pearApiBase || PEAR_API_BASE;
    this.appRef = options.app || null;

    this.server = null;
    this.started = false;
    this.clientSeq = 0;
    this.clients = new Map(); // clientId -> { id, socket, browser, extensionVersion }
    this.tabs = new Map(); // `${clientId}:${tabId}` -> tabState
    this.pendingCommands = new Map(); // reqId -> { resolve, timer, clientId }

    this.pearConnected = false;
    this.pearQueueCache = null;
    this.pearCacheAt = 0;
    this.pearPollTimer = null;
    this.lastStatusFingerprint = '';
  }

  getExtensionFolderPath(appObj = this.appRef) {
    const targetApp = appObj || this.appRef;
    const isPackaged = Boolean(targetApp && targetApp.isPackaged);
    if (isPackaged && process.resourcesPath) {
      return path.join(process.resourcesPath, 'browser-extension');
    }
    return path.join(__dirname, '..', '..', 'browser-extension');
  }

  start(appObj = null) {
    if (appObj) this.appRef = appObj;
    if (this.server) return Promise.resolve({ ok: true, port: this.port });

    return new Promise((resolve) => {
      const server = http.createServer((req, res) => this.handleHttpRequest(req, res));
      server.on('upgrade', (req, socket) => this.handleWsUpgrade(req, socket));
      server.on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
          console.warn(`[PlaybackBridge] Port ${this.port} already in use; localhost WS bridge disabled for this instance.`);
          this.started = false;
          this.server = null;
          resolve({ ok: false, error: 'EADDRINUSE' });
          return;
        }
        console.warn('[PlaybackBridge] Server error:', err.message);
        if (!this.started) {
          resolve({ ok: false, error: err.message });
        }
      });

      server.listen(this.port, this.host, () => {
        const addr = server.address();
        if (addr && typeof addr === 'object' && addr.port) {
          this.port = addr.port;
        }
        this.server = server;
        this.started = true;
        console.log(`[PlaybackBridge] Listening on ws://${this.host}:${this.port}`);
        this.startPearPolling();
        resolve({ ok: true, port: this.port });
      });
    });
  }

  stop() {
    this.stopPearPolling();

    for (const [reqId, pending] of this.pendingCommands.entries()) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, reason: 'Bridge stopped' });
      this.pendingCommands.delete(reqId);
    }

    for (const client of this.clients.values()) {
      try {
        if (!client.socket.destroyed) {
          client.socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
          client.socket.destroy();
        }
      } catch (_) {}
    }
    this.clients.clear();
    this.tabs.clear();
    this.pearConnected = false;
    this.pearQueueCache = null;

    if (this.server) {
      const srv = this.server;
      this.server = null;
      this.started = false;
      try {
        srv.close();
      } catch (_) {}
    }
  }

  startPearPolling() {
    if (this.disablePearPoll) return;
    this.stopPearPolling();
    this.probePearDesktop().catch(() => {});
    this.pearPollTimer = setInterval(() => {
      this.probePearDesktop().catch(() => {});
    }, PEAR_POLL_INTERVAL_MS);
    if (this.pearPollTimer.unref) this.pearPollTimer.unref();
  }

  stopPearPolling() {
    if (this.pearPollTimer) {
      clearInterval(this.pearPollTimer);
      this.pearPollTimer = null;
    }
  }

  handleHttpRequest(req, res) {
    const origin = req.headers.origin;
    if (!isAllowedOrigin(origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Forbidden origin' }));
      return;
    }

    const headers = { 'Content-Type': 'application/json' };
    if (origin && isAllowedOrigin(origin)) {
      headers['Access-Control-Allow-Origin'] = origin.trim();
      headers['Vary'] = 'Origin';
    }

    if (req.method === 'GET' && (req.url === '/health' || req.url === '/status')) {
      res.writeHead(200, headers);
      res.end(JSON.stringify({ ok: true, status: this.getStatus() }));
      return;
    }

    res.writeHead(404, headers);
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  }

  handleWsUpgrade(req, socket) {
    const origin = req.headers.origin;
    const upgradeHeader = String(req.headers.upgrade || '').toLowerCase();
    const wsKey = req.headers['sec-websocket-key'];

    if (!isAllowedOrigin(origin) || upgradeHeader !== 'websocket' || !wsKey) {
      try {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      } catch (_) {}
      socket.destroy();
      return;
    }

    const accept = crypto.createHash('sha1').update(wsKey + WS_GUID).digest('base64');
    const handshakeLines = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ];
    socket.write(handshakeLines.join('\r\n'));

    const clientId = ++this.clientSeq;
    const client = {
      id: clientId,
      socket,
      browser: 'unknown',
      extensionVersion: null,
      connectedAt: Date.now(),
    };
    this.clients.set(clientId, client);
    this.emitStatusIfChanged();

    let rxBuffer = Buffer.alloc(0);
    let fragmentedChunks = [];
    let isFragmentedText = false;

    const cleanupClient = () => {
      if (!this.clients.has(clientId)) return;
      this.clients.delete(clientId);
      for (const [tabKey, tab] of this.tabs.entries()) {
        if (tab.clientId === clientId) {
          this.tabs.delete(tabKey);
        }
      }
      for (const [reqId, pending] of this.pendingCommands.entries()) {
        if (pending.clientId === clientId) {
          clearTimeout(pending.timer);
          pending.resolve({ ok: false, reason: 'Extension client disconnected' });
          this.pendingCommands.delete(reqId);
        }
      }
      this.emitStatusIfChanged();
    };

    socket.on('data', (chunk) => {
      rxBuffer = Buffer.concat([rxBuffer, chunk]);
      while (rxBuffer.length >= 2) {
        const b0 = rxBuffer[0];
        const b1 = rxBuffer[1];
        const fin = (b0 & 0x80) !== 0;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (rxBuffer.length < 4) return;
          payloadLen = rxBuffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (rxBuffer.length < 10) return;
          const bigLen = rxBuffer.readBigUInt64BE(2);
          if (bigLen > BigInt(MAX_WS_PAYLOAD_BYTES)) {
            socket.destroy();
            cleanupClient();
            return;
          }
          payloadLen = Number(bigLen);
          offset = 10;
        }

        if (payloadLen > MAX_WS_PAYLOAD_BYTES) {
          socket.destroy();
          cleanupClient();
          return;
        }

        const maskLen = masked ? 4 : 0;
        const totalFrameLen = offset + maskLen + payloadLen;
        if (rxBuffer.length < totalFrameLen) return;

        let payload = Buffer.from(rxBuffer.subarray(offset + maskLen, totalFrameLen));
        if (masked) {
          const maskKey = rxBuffer.subarray(offset, offset + 4);
          for (let i = 0; i < payload.length; i++) {
            payload[i] ^= maskKey[i & 3];
          }
        }
        rxBuffer = rxBuffer.subarray(totalFrameLen);

        if (opcode === 0x8) {
          try {
            if (!socket.destroyed) socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
          } catch (_) {}
          cleanupClient();
          return;
        }
        if (opcode === 0x9) {
          try {
            if (!socket.destroyed) socket.write(encodeWsFrame(0xA, payload));
          } catch (_) {}
          continue;
        }
        if (opcode === 0xA) {
          continue;
        }

        if (opcode === 0x1) {
          if (fin) {
            isFragmentedText = false;
            fragmentedChunks = [];
            this.handleWsTextMessage(client, payload.toString('utf8'));
          } else {
            isFragmentedText = true;
            fragmentedChunks = [payload];
          }
        } else if (opcode === 0x0 && isFragmentedText) {
          fragmentedChunks.push(payload);
          if (fin) {
            const combined = Buffer.concat(fragmentedChunks);
            isFragmentedText = false;
            fragmentedChunks = [];
            this.handleWsTextMessage(client, combined.toString('utf8'));
          }
        }
      }
    });

    socket.on('close', cleanupClient);
    socket.on('error', cleanupClient);
  }

  handleWsTextMessage(client, rawText) {
    let msg;
    try {
      msg = JSON.parse(rawText);
    } catch (_) {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'hello') {
      client.browser = msg.browser || 'chromium';
      client.extensionVersion = msg.extensionVersion || '1.0.0';
      sendWsJson(client.socket, { type: 'welcome', port: this.port, protocol: 1 });
      this.emitStatusIfChanged();
      return;
    }

    if (msg.type === 'ping') {
      sendWsJson(client.socket, { type: 'pong', ts: Date.now() });
      return;
    }

    if (msg.type === 'tabState') {
      if (msg.tabId === undefined || msg.tabId === null) return;
      const tabKey = `${client.id}:${msg.tabId}`;
      const rawQueue = Array.isArray(msg.queue) ? msg.queue : [];
      const platform = String(msg.platform || 'ytmusic').toLowerCase();
      const normalizedQueue = rawQueue
        .filter((item) => item && item.title)
        .slice(0, 60)
        .map((item, idx) => {
          const durationMs = normalizeDurationMs(item.durationMs || item.duration_ms || item.duration);
          const videoId = item.videoId || extractVideoId(item.sourceUrl) || null;
          return {
            id: item.id || (videoId ? `${platform}:${videoId}` : `${platform}:${idx}:${item.title}`),
            title: String(item.title).trim(),
            artist: String(item.artist || '').trim(),
            album: String(item.album || '').trim(),
            albumArt: item.albumArt || null,
            duration_ms: durationMs,
            durationMs,
            videoId,
            queueIndex: Number.isInteger(item.queueIndex) ? item.queueIndex : idx,
            isCurrent: Boolean(item.isCurrent),
            isLiveQueue: true,
            isBridgeQueue: true,
            platform,
            sourceUrl: item.sourceUrl || (videoId && platform === 'ytmusic' ? `https://music.youtube.com/watch?v=${videoId}` : (videoId && platform === 'youtube' ? `https://www.youtube.com/watch?v=${videoId}` : null)),
          };
        });

      this.tabs.set(tabKey, {
        clientId: client.id,
        tabId: msg.tabId,
        windowId: msg.windowId ?? null,
        active: Boolean(msg.active),
        audible: Boolean(msg.audible),
        url: msg.url || '',
        platform,
        title: msg.title ? String(msg.title).trim() : '',
        artist: msg.artist ? String(msg.artist).trim() : '',
        album: msg.album ? String(msg.album).trim() : '',
        albumArt: msg.albumArt || null,
        videoId: msg.videoId || extractVideoId(msg.url) || null,
        isPlaying: Boolean(msg.isPlaying),
        queueSource: msg.queueSource || 'Up Next',
        currentIndex: Number.isInteger(msg.currentIndex) ? msg.currentIndex : normalizedQueue.findIndex((q) => q.isCurrent),
        queue: normalizedQueue,
        updatedAt: Date.now(),
      });
      this.emitStatusIfChanged();
      return;
    }

    if (msg.type === 'tabRemoved') {
      const tabKey = `${client.id}:${msg.tabId}`;
      if (this.tabs.delete(tabKey)) {
        this.emitStatusIfChanged();
      }
      return;
    }

    if (msg.type === 'playResult' && msg.reqId) {
      const pending = this.pendingCommands.get(msg.reqId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingCommands.delete(msg.reqId);
        pending.resolve({
          ok: Boolean(msg.ok),
          method: msg.method || 'browser-extension',
          platform: msg.platform || null,
          reason: msg.reason || msg.error || null,
        });
      }
    }
  }

  async fetchPearJson(endpointPath, options = {}) {
    const timeoutMs = options.timeoutMs || 600;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.pearApiBase}${endpointPath}`, {
        method: options.method || 'GET',
        signal: controller.signal,
        headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      if (!res.ok) return { ok: false, status: res.status, data: null };
      const text = await res.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch (_) {}
      }
      return { ok: true, status: res.status, data };
    } catch (_) {
      return { ok: false, status: 0, data: null };
    } finally {
      clearTimeout(timer);
    }
  }

  async probePearDesktop(force = false) {
    if (!force && this.pearCacheAt && (Date.now() - this.pearCacheAt < 1200)) {
      return this.pearQueueCache;
    }
    const resp = await this.fetchPearJson('/api/v1/queue', { timeoutMs: 600 });
    const prevConnected = this.pearConnected;
    if (resp.ok) {
      this.pearConnected = true;
      this.pearQueueCache = mapPearQueueItems(resp.data);
      this.pearCacheAt = Date.now();
    } else {
      this.pearConnected = false;
      this.pearQueueCache = null;
      this.pearCacheAt = Date.now();
    }
    if (prevConnected !== this.pearConnected) {
      this.emitStatusIfChanged();
    }
    return this.pearQueueCache;
  }

  getStatus() {
    const extensionConnected = this.clients.size > 0;
    const platforms = {
      ytmusic: this.pearConnected,
      youtube: false,
      spotify: false,
    };
    const activeTabs = [];

    for (const tab of this.tabs.values()) {
      if (tab.platform === 'ytmusic') platforms.ytmusic = true;
      else if (tab.platform === 'youtube') platforms.youtube = true;
      else if (tab.platform === 'spotify') platforms.spotify = true;

      activeTabs.push({
        tabId: tab.tabId,
        platform: tab.platform,
        title: tab.title,
        artist: tab.artist,
        isPlaying: tab.isPlaying,
        videoId: tab.videoId,
        queueLength: tab.queue.length,
        active: tab.active,
      });
    }

    return {
      connected: extensionConnected || this.pearConnected,
      extensionConnected,
      pearConnected: this.pearConnected,
      platforms,
      activeTabs,
      extensionPath: this.getExtensionFolderPath(),
      port: this.port,
    };
  }

  emitStatusIfChanged() {
    const status = this.getStatus();
    const fp = JSON.stringify({
      c: status.connected,
      ec: status.extensionConnected,
      pc: status.pearConnected,
      p: status.platforms,
      t: status.activeTabs.map((t) => `${t.tabId}:${t.platform}:${t.videoId || ''}:${t.title}:${t.queueLength}:${t.isPlaying ? 1 : 0}`),
    });
    if (fp !== this.lastStatusFingerprint) {
      this.lastStatusFingerprint = fp;
      this.emit('status', status);
    }
  }

  findBestExtensionTab(platform, activeTrack = null) {
    const requested = String(platform || '').toLowerCase();
    const candidates = Array.from(this.tabs.values()).filter((tab) => {
      if (requested && requested !== 'browser' && requested !== 'local') {
        return tab.platform === requested;
      }
      return true;
    });

    if (candidates.length === 0) return null;

    let best = null;
    let bestRank = -1;
    for (const tab of candidates) {
      let rank = 0;
      if (activeTrack && activeTrack.title && tab.title && tracksMatch(tab, activeTrack)) rank += 100;
      if (requested && tab.platform === requested) rank += 40;
      else if (requested === 'browser' && ['ytmusic', 'youtube', 'spotify'].includes(tab.platform)) rank += 25;
      if (tab.isPlaying) rank += 30;
      if (tab.audible) rank += 20;
      if (tab.active) rank += 10;
      if (tab.queue.length > 0) rank += 5;
      if (rank > bestRank || (rank === bestRank && best && tab.updatedAt > best.updatedAt)) {
        bestRank = rank;
        best = tab;
      }
    }
    return best;
  }

  async getLiveQueue(platform, activeTrack = null) {
    const p = String(platform || activeTrack?.platform || 'spotify').toLowerCase();
    const tab = this.findBestExtensionTab(p, activeTrack);
    const extMatchesTrack = Boolean(
      tab &&
      activeTrack?.title &&
      (tracksMatch(tab, activeTrack) || tab.queue.some((q) => tracksMatch(q, activeTrack)))
    );

    let pearItems = null;
    if (p === 'ytmusic') {
      pearItems = await this.probePearDesktop(true);
    }
    const pearMatchesTrack = Boolean(
      this.pearConnected &&
      Array.isArray(pearItems) &&
      pearItems.length > 0 &&
      (!activeTrack?.title || pearItems.some((q) => tracksMatch(q, activeTrack)))
    );

    if (extMatchesTrack && tab.queue.length > 0 && !pearMatchesTrack) {
      return {
        items: tab.queue,
        source: tab.queueSource || 'Up Next',
        isLiveQueue: true,
        isBridgeQueue: true,
        tabId: tab.tabId,
        platform: tab.platform,
      };
    }

    if (p === 'ytmusic' && this.pearConnected && Array.isArray(pearItems) && pearItems.length > 0 && !extMatchesTrack) {
      return {
        items: pearItems,
        source: 'Up Next · Pear Desktop',
        isLiveQueue: true,
        isBridgeQueue: true,
        platform: 'ytmusic',
        appName: 'YouTube Music',
      };
    }

    if (tab && Array.isArray(tab.queue) && tab.queue.length > 0) {
      return {
        items: tab.queue,
        source: tab.queueSource || 'Up Next',
        isLiveQueue: true,
        isBridgeQueue: true,
        tabId: tab.tabId,
        platform: tab.platform,
      };
    }

    if (p === 'ytmusic' && this.pearConnected && Array.isArray(pearItems) && pearItems.length > 0) {
      return {
        items: pearItems,
        source: 'Up Next · Pear Desktop',
        isLiveQueue: true,
        isBridgeQueue: true,
        platform: 'ytmusic',
        appName: 'YouTube Music',
      };
    }

    return null;
  }

  enrichSmtcState(state) {
    if (!state || !state.title) return state;
    const p = String(state.platform || '').toLowerCase();

    const tab = this.findBestExtensionTab(p, state);
    if (tab && (tab.videoId || tab.queue.length > 0 || (p === 'browser' && tab.isPlaying && tab.platform))) {
      const tabMatches = Boolean(tab.title && tracksMatch(tab, state));
      const qHit = tab.queue.find((q) => tracksMatch(q, state));
      if (tabMatches || qHit || (p === 'browser' && tab.isPlaying && tab.platform)) {
        const upgraded = { ...state };
        if (p === 'browser' && tab.platform) {
          const appNameMap = {
            ytmusic: 'YouTube Music',
            youtube: 'YouTube',
            spotify: 'Spotify Web',
          };
          upgraded.platform = tab.platform;
          if (appNameMap[tab.platform]) {
            upgraded.appName = appNameMap[tab.platform];
          }
        }
        const matchedArt = (tabMatches ? tab.albumArt : null) || qHit?.albumArt || (p === 'browser' ? tab.albumArt : null);
        if (!upgraded.artBase64 && matchedArt) {
          upgraded.artBase64 = matchedArt;
        }
        if (!upgraded.albumArt && (upgraded.artBase64 || matchedArt)) {
          upgraded.albumArt = upgraded.artBase64 || matchedArt;
        }
        const videoId = upgraded.videoId || (tabMatches ? tab.videoId : null) || qHit?.videoId || (p === 'browser' ? tab.videoId : null) || null;
        if (videoId) {
          upgraded.videoId = videoId;
        }
        return upgraded;
      }
    }

    if (p === 'ytmusic' && this.pearConnected && Array.isArray(this.pearQueueCache)) {
      const match = this.pearQueueCache.find((q) => tracksMatch(q, state));
      if (match?.videoId && !state.videoId) {
        return { ...state, videoId: match.videoId };
      }
    }

    return state;
  }

  async playOnPear(track, videoId) {
    const pearQueue = await this.probePearDesktop(true);
    if (!this.pearConnected) {
      return { ok: false, reason: 'Pear Desktop API unreachable' };
    }

    // 1. Check if item is already inside Pear's Up Next queue
    if (Array.isArray(pearQueue) && pearQueue.length > 0) {
      let matchIdx = -1;
      if (Number.isInteger(track?.queueIndex) && track.isBridgeQueue && pearQueue[track.queueIndex]) {
        const atIdx = pearQueue[track.queueIndex];
        if (!track.title || tracksMatch(atIdx, track)) {
          matchIdx = track.queueIndex;
        }
      }
      if (matchIdx < 0) {
        matchIdx = pearQueue.findIndex((q) => (videoId && q.videoId === videoId) || tracksMatch(q, track));
      }
      if (matchIdx >= 0) {
        const patchResp = await this.fetchPearJson('/api/v1/queue', {
          method: 'PATCH',
          body: { index: matchIdx },
          timeoutMs: 1200,
        });
        if (patchResp.ok) {
          return { ok: true, method: 'pear-queue-index', platform: 'ytmusic' };
        }
      }
    }

    // 2. Enqueue resolved videoId after current track and advance silently
    let resolvedVideoId = videoId;
    if (!resolvedVideoId && track?.title) {
      const ytHit = await CatalogService.searchYouTubeMusicVideo(track.title, track.artist || '', track.album || '');
      resolvedVideoId = ytHit?.videoId || null;
    }
    if (!resolvedVideoId) {
      return { ok: false, reason: 'Could not resolve YouTube Music videoId' };
    }

    const addResp = await this.fetchPearJson('/api/v1/queue', {
      method: 'POST',
      body: { videoId: resolvedVideoId, insertPosition: 'INSERT_AFTER_CURRENT_VIDEO' },
      timeoutMs: 1200,
    });
    if (!addResp.ok) {
      return { ok: false, reason: 'Failed to enqueue video on Pear Desktop' };
    }
    const nextResp = await this.fetchPearJson('/api/v1/next', {
      method: 'POST',
      timeoutMs: 1200,
    });
    return {
      ok: nextResp.ok,
      method: 'pear-api-enqueue',
      platform: 'ytmusic',
      reason: nextResp.ok ? null : 'Failed advancing Pear Desktop queue',
    };
  }

  sendPlayCommandToExtension(tab, payload) {
    const client = this.clients.get(tab.clientId);
    if (!client || client.socket.destroyed) {
      return Promise.resolve({ ok: false, reason: 'Extension socket unavailable' });
    }
    const reqId = `play_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingCommands.delete(reqId);
        resolve({ ok: false, reason: 'Extension playback command timed out' });
      }, COMMAND_TIMEOUT_MS);

      this.pendingCommands.set(reqId, { resolve, timer, clientId: tab.clientId });

      const sent = sendWsJson(client.socket, {
        type: 'playTrack',
        reqId,
        tabId: tab.tabId,
        platform: tab.platform,
        ...payload,
      });
      if (!sent) {
        clearTimeout(timer);
        this.pendingCommands.delete(reqId);
        resolve({ ok: false, reason: 'Failed to write to extension socket' });
      }
    });
  }

  async playTrack({ track, queueOffset, contextUri, uri, activeState } = {}) {
    const activePlatform = String(activeState?.platform || '').toLowerCase();
    const trackPlatform = String(track?.platform || '').toLowerCase();
    const primaryPlatform = activePlatform || trackPlatform || 'spotify';
    let videoId = track?.videoId || extractVideoId(track?.sourceUrl || uri || contextUri);

    // Prefer the currently active platform's bridge/Pear session so Favorites/Catalog items play in the active player
    let extTab = this.findBestExtensionTab(primaryPlatform, activeState);
    if (!extTab && trackPlatform && trackPlatform !== primaryPlatform) {
      extTab = this.findBestExtensionTab(trackPlatform, activeState);
    }
    const extMatchesActive = Boolean(
      extTab &&
      activeState?.title &&
      (tracksMatch(extTab, activeState) || extTab.queue.some((q) => tracksMatch(q, activeState)))
    );

    if (!extMatchesActive && (primaryPlatform === 'ytmusic' || (trackPlatform === 'ytmusic' && !extTab))) {
      await this.probePearDesktop();
      if (this.pearConnected) {
        const pearRes = await this.playOnPear(track, videoId);
        if (pearRes.ok) return pearRes;
      }
    }

    // 2. Try matching connected browser extension tab
    if (extTab) {
      const isInTabQueue = Array.isArray(extTab.queue) && extTab.queue.some((q) => tracksMatch(q, track));
      if ((extTab.platform === 'ytmusic' || extTab.platform === 'youtube') && !videoId && !isInTabQueue && track?.title) {
        const ytHit = await CatalogService.searchYouTubeMusicVideo(track.title, track.artist || '', track.album || '');
        if (ytHit?.videoId) videoId = ytHit.videoId;
      }

      const cmdRes = await this.sendPlayCommandToExtension(extTab, {
        videoId: videoId || null,
        queueIndex: Number.isInteger(track?.queueIndex) ? track.queueIndex : null,
        queueOffset: Number.isFinite(queueOffset) ? queueOffset : null,
        title: track?.title || '',
        artist: track?.artist || '',
        album: track?.album || '',
        url: track?.sourceUrl || uri || null,
      });
      if (cmdRes.ok) {
        return {
          ok: true,
          method: cmdRes.method || 'browser-extension',
          platform: extTab.platform,
          needsBridge: false,
        };
      }
      return {
        ok: false,
        needsBridge: false,
        platform: extTab.platform,
        reason: cmdRes.reason || 'Track not found or unable to play in active browser tab',
      };
    }

    // 3. Bridge offline for this platform — NEVER open external browser or activate windows
    return {
      ok: false,
      needsBridge: true,
      platform: primaryPlatform,
      reason: `Connect Browser Bridge for silent playback on ${primaryPlatform}`,
    };
  }
}

const instance = new PlaybackBridgeService();
instance.PlaybackBridgeService = PlaybackBridgeService;
instance.isAllowedOrigin = isAllowedOrigin;
instance.extractVideoId = extractVideoId;

module.exports = instance;
