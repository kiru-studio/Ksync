/**
 * Ksync Live Playback Bridge — ISOLATED Content Script (content.js)
 * Relays sanitized state and playTrack messages between page_bridge.js (MAIN world)
 * and background.js without injecting inline <script> tags (CSP & Trusted Types safe).
 */
(() => {
  const SOURCE_MAIN = 'ksync-page-bridge';
  const SOURCE_ISO = 'ksync-content-bridge';
  if (window.__ksyncContentBridgeLoaded) {
    window.postMessage({ source: SOURCE_ISO, type: 'requestState' }, window.location.origin);
    return;
  }
  window.__ksyncContentBridgeLoaded = true;
  const PLAY_TIMEOUT_MS = 3800;
  const pendingPlayRequests = new Map();

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== SOURCE_MAIN) return;

    if (data.type === 'tabState' && data.payload) {
      try {
        chrome.runtime.sendMessage({
          type: 'tabState',
          payload: data.payload,
        });
      } catch (_) {}
      return;
    }

    if (data.type === 'playResult' && data.reqId) {
      const pending = pendingPlayRequests.get(data.reqId);
      if (pending) {
        clearTimeout(pending.timer);
        pendingPlayRequests.delete(data.reqId);
        pending.resolve({
          ok: Boolean(data.ok),
          method: data.method || 'page-bridge',
          reason: data.reason || null,
        });
      }
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== 'ksync:playTrack') return;

    const reqId = message.reqId || `play_${Date.now()}`;
    const timer = setTimeout(() => {
      pendingPlayRequests.delete(reqId);
      sendResponse({ ok: false, reason: 'In-page player timed out' });
    }, PLAY_TIMEOUT_MS);

    pendingPlayRequests.set(reqId, {
      timer,
      resolve: (result) => sendResponse(result),
    });

    window.postMessage(
      {
        source: SOURCE_ISO,
        type: 'playTrack',
        reqId,
        payload: {
          platform: message.platform,
          videoId: message.videoId || null,
          queueIndex: message.queueIndex,
          queueOffset: message.queueOffset,
          title: message.title || '',
          artist: message.artist || '',
          album: message.album || '',
          url: message.url || null,
        },
      },
      window.location.origin
    );

    return true; // keep sendResponse async channel open
  });

  // Request an initial state push once page_bridge is ready
  window.postMessage({ source: SOURCE_ISO, type: 'requestState' }, window.location.origin);
})();
