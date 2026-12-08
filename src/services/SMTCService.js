/**
 * Bridge to Windows SMTC and CoreAudio/WASAPI IPC for zero-API multi-platform playback control.
 */

const api = typeof window !== 'undefined' && window.electronAPI;

let currentPlayerState = null;
const stateListeners = new Set();

function notifyStateListeners() {
  for (const cb of stateListeners) {
    try { cb(); } catch (_) {}
  }
}

if (api && api.onSmtcPlayerState) {
  api.onSmtcPlayerState((state) => {
    currentPlayerState = state ? { ...state, serverTimestamp: Date.now() } : null;
    notifyStateListeners();
  });
}

export default {
  isInitialized: false,

  onStateChange(cb) {
    if (typeof cb !== 'function') return () => {};
    stateListeners.add(cb);
    return () => stateListeners.delete(cb);
  },

  async init() {
    this.isInitialized = true;
    if (api && api.smtcGetState && !currentPlayerState) {
      try {
        const initial = await api.smtcGetState();
        if (initial) {
          currentPlayerState = { ...initial, serverTimestamp: Date.now() };
          notifyStateListeners();
        }
      } catch (_) {}
    }
  },

  async switchSession(sessionId) {
    if (api && api.smtcSwitchSession && sessionId) {
      try {
        return await api.smtcSwitchSession(sessionId);
      } catch (err) {
        console.error('[SMTCService] Error switching SMTC session:', err);
      }
    }
    return { ok: false };
  },

  async getCurrentTrack() {
    if (!currentPlayerState) return null;
    if (currentPlayerState.type === 'noSession' || !currentPlayerState.title) return null;

    return {
      ...currentPlayerState,
      id: `smtc-${currentPlayerState.platform || 'local'}-${currentPlayerState.title}-${currentPlayerState.artist}`,
      platform: currentPlayerState.platform || 'spotify',
      appName: currentPlayerState.appName || 'Media Player',
      processName: currentPlayerState.processName || '',
      sessionId: currentPlayerState.sessionId || '',
      availableSessions: Array.isArray(currentPlayerState.availableSessions) ? currentPlayerState.availableSessions : [],
      albumArt: currentPlayerState.artBase64 || currentPlayerState.albumArt || null,
      progressMs: currentPlayerState.positionMs ?? 0,
      canSeek: currentPlayerState.canSeek !== false,
      canShuffle: !!currentPlayerState.canShuffle,
      canRepeat: !!currentPlayerState.canRepeat,
      shuffleState: !!currentPlayerState.shuffleState,
      repeatState: currentPlayerState.repeatState || 'off',
    };
  },

  async getQueue(currentTrack = null) {
    if (api && api.mediaGetQueue) {
      try {
        const trackToUse = currentTrack || (currentPlayerState ? {
          title: currentPlayerState.title,
          artist: currentPlayerState.artist,
          album: currentPlayerState.album,
          platform: currentPlayerState.platform,
          appName: currentPlayerState.appName,
          durationMs: currentPlayerState.durationMs,
        } : null);
        const q = await api.mediaGetQueue(trackToUse);
        if (q && Array.isArray(q.items)) return q;
      } catch (_) {}
    }
    return { items: [], source: 'Queue' };
  },

  async play() {
    if (!api || !api.smtcPlay) return;
    try {
      await api.smtcPlay();
    } catch (err) {
      console.error('[SMTCService] Error playing:', err);
    }
  },

  async pause() {
    if (!api || !api.smtcPause) return;
    try {
      await api.smtcPause();
    } catch (err) {
      console.error('[SMTCService] Error pausing:', err);
    }
  },

  async playPause() {
    if (!api || !api.smtcPlayPause) return;
    try {
      await api.smtcPlayPause();
    } catch (err) {
      console.error('[SMTCService] Error toggling play/pause:', err);
    }
  },

  async skipNext() {
    if (!api || !api.smtcSkipNext) return;
    try {
      await api.smtcSkipNext();
    } catch (err) {
      console.error('[SMTCService] Error skipping next:', err);
    }
  },

  async skipPrevious() {
    if (!api || !api.smtcSkipPrevious) return;
    try {
      await api.smtcSkipPrevious();
    } catch (err) {
      console.error('[SMTCService] Error skipping previous:', err);
    }
  },

  async skipN(count) {
    if (!api || !api.smtcSkipN) return;
    try {
      await api.smtcSkipN(count);
    } catch (err) {
      console.error('[SMTCService] Error skipping N tracks:', err);
    }
  },

  async skipPrevN(count) {
    if (!api || !api.smtcSkipPrevN) return;
    try {
      await api.smtcSkipPrevN(count);
    } catch (err) {
      console.error('[SMTCService] Error skipping previous N tracks:', err);
    }
  },

  async setVolume(volume) {
    if (api && api.setAppVolume) {
      try {
        return await api.setAppVolume(volume);
      } catch (_) {}
    }
    return { ok: false };
  },

  async seek(positionSeconds) {
    if (!api || !api.smtcSeek) return;
    try {
      await api.smtcSeek(Math.round(positionSeconds * 1000));
    } catch (err) {
      console.error('[SMTCService] Error seeking:', err);
    }
  },

  async setShuffle(state) {
    if (!api || !api.smtcSetShuffle) return { ok: false, unsupported: true };
    if (currentPlayerState && currentPlayerState.canShuffle === false) {
      return { ok: false, unsupported: true };
    }
    try {
      return await api.smtcSetShuffle(!!state);
    } catch (err) {
      console.error('[SMTCService] Error setting shuffle:', err);
      return { ok: false };
    }
  },

  async setRepeat(state) {
    if (!api || !api.smtcSetRepeat) return { ok: false, unsupported: true };
    if (currentPlayerState && currentPlayerState.canRepeat === false) {
      return { ok: false, unsupported: true };
    }
    const normalized = state === 'track' ? 'track' : (state === 'context' || state === 'list' ? 'context' : 'off');
    try {
      return await api.smtcSetRepeat(normalized);
    } catch (err) {
      console.error('[SMTCService] Error setting repeat:', err);
      return { ok: false };
    }
  },
};
