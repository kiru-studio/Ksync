/**
 * Ksync Live Playback Bridge — MV3 Service Worker (background.js)
 * Maintains a localhost WebSocket link to ws://127.0.0.1:47293 and routes
 * silent in-tab queue & playTrack commands without creating tabs or focusing windows.
 */
const WS_URL = 'ws://127.0.0.1:47293';
const KEEPALIVE_ALARM = 'ksync-bridge-keepalive';

let ws = null;
let reconnectTimer = null;
let pingTimer = null;
let reconnectDelayMs = 1500;
const tabStates = new Map(); // tabId -> last normalized payload

function detectBrowserName() {
  const ua = (self.navigator && self.navigator.userAgent) || '';
  if (/Edg\//.test(ua)) return 'edge';
  if (/Brave/i.test(ua)) return 'brave';
  return 'chrome';
}

function isSupportedTabUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return (
    url.startsWith('https://music.youtube.com/') ||
    url.startsWith('https://www.youtube.com/') ||
    url.startsWith('https://open.spotify.com/')
  );
}

function sendToBridge(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch (_) {}
  }
  return false;
}

function flushAllTabStates() {
  for (const state of tabStates.values()) {
    sendToBridge({ type: 'tabState', ...state });
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(15000, Math.round(reconnectDelayMs * 1.5));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWebSocket();
  }, delay);
}

function stopPingLoop() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function startPingLoop() {
  stopPingLoop();
  pingTimer = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      sendToBridge({ type: 'ping' });
    } else {
      connectWebSocket();
    }
  }, 20000);
}

function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    ws = new WebSocket(WS_URL);
  } catch (_) {
    scheduleReconnect();
    return;
  }

  ws.addEventListener('open', () => {
    reconnectDelayMs = 1500;
    sendToBridge({
      type: 'hello',
      extensionVersion: chrome.runtime.getManifest().version,
      browser: detectBrowserName(),
    });
    flushAllTabStates();
    startPingLoop();
  });

  ws.addEventListener('message', async (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch (_) {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'welcome') {
      flushAllTabStates();
      return;
    }

    if (msg.type === 'playTrack') {
      const targetTabId = Number(msg.tabId);
      if (!Number.isInteger(targetTabId) || !msg.reqId) {
        sendToBridge({
          type: 'playResult',
          reqId: msg.reqId,
          ok: false,
          reason: 'Invalid target tabId',
        });
        return;
      }

      try {
        // Strictly execute inside the existing tab; never create tabs or focus windows
        const resp = await chrome.tabs.sendMessage(targetTabId, {
          type: 'ksync:playTrack',
          reqId: msg.reqId,
          platform: msg.platform,
          videoId: msg.videoId || null,
          queueIndex: msg.queueIndex,
          queueOffset: msg.queueOffset,
          title: msg.title || '',
          artist: msg.artist || '',
          album: msg.album || '',
          url: msg.url || null,
        });
        sendToBridge({
          type: 'playResult',
          reqId: msg.reqId,
          ok: Boolean(resp && resp.ok),
          method: resp?.method || 'browser-extension',
          platform: msg.platform,
          reason: resp?.reason || null,
        });
      } catch (err) {
        sendToBridge({
          type: 'playResult',
          reqId: msg.reqId,
          ok: false,
          platform: msg.platform,
          reason: err?.message || 'Failed sending command to tab content script',
        });
      }
    }
  });

  ws.addEventListener('close', () => {
    ws = null;
    stopPingLoop();
    scheduleReconnect();
  });

  ws.addEventListener('error', () => {
    try {
      if (ws) ws.close();
    } catch (_) {}
  });
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || message.type !== 'tabState' || !sender?.tab?.id) return;
  const tab = sender.tab;
  const payload = {
    ...(message.payload || {}),
    tabId: tab.id,
    windowId: tab.windowId,
    active: Boolean(tab.active),
    audible: Boolean(tab.audible),
    url: tab.url || message.payload?.url || '',
  };
  tabStates.set(tab.id, payload);
  connectWebSocket();
  sendToBridge({ type: 'tabState', ...payload });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabStates.delete(tabId)) {
    sendToBridge({ type: 'tabRemoved', tabId });
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url && !isSupportedTabUrl(changeInfo.url)) {
    if (tabStates.delete(tabId)) {
      sendToBridge({ type: 'tabRemoved', tabId });
    }
  } else if (tabStates.has(tabId) && (changeInfo.audible !== undefined || changeInfo.status === 'complete')) {
    const existing = tabStates.get(tabId);
    const updated = {
      ...existing,
      active: Boolean(tab?.active),
      audible: Boolean(tab?.audible),
      url: tab?.url || existing.url,
    };
    tabStates.set(tabId, updated);
    sendToBridge({ type: 'tabState', ...updated });
  }
});

chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === KEEPALIVE_ALARM) {
    connectWebSocket();
    if (ws && ws.readyState === WebSocket.OPEN) {
      sendToBridge({ type: 'ping' });
    }
  }
});

async function injectExistingMusicTabs() {
  if (!chrome.scripting || !chrome.tabs) return;
  try {
    const tabs = await chrome.tabs.query({
      url: [
        'https://music.youtube.com/*',
        'https://www.youtube.com/*',
        'https://open.spotify.com/*',
      ],
    });
    for (const tab of tabs) {
      if (!tab || !tab.id) continue;
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['page_bridge.js'],
          world: 'MAIN',
        });
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content.js'],
          world: 'ISOLATED',
        });
      } catch (_) {}
    }
  } catch (_) {}
}

chrome.runtime.onInstalled.addListener(() => {
  connectWebSocket();
  injectExistingMusicTabs();
});
chrome.runtime.onStartup.addListener(() => {
  connectWebSocket();
  injectExistingMusicTabs();
});
connectWebSocket();
