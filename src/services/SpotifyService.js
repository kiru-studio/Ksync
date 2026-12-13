/**
 * Zero-API Media Facade for Renderer.
 * Routes playback, queue, lyrics, favorites, per-app WASAPI volume, and Windows
 * CoreAudio output device routing through Electron IPC (SMTC + Public Catalog + Local Stores).
 */
import LyricsService from './LyricsService';
import SMTCService from './SMTCService';

const api = typeof window !== 'undefined' && window.electronAPI;

const MediaService = {
  backend: 'smtc',
  isInitialized: false,

  onStateChange(cb) {
    return SMTCService.onStateChange(cb);
  },

  async init() {
    try {
      if (api && api.getPlaybackBackend) {
        this.backend = await api.getPlaybackBackend();
      }
      await SMTCService.init();
      this.isInitialized = true;
    } catch (_) {
      this.isInitialized = true;
    }
  },

  async getCurrentTrack() {
    return SMTCService.getCurrentTrack();
  },

  async getQueue(currentTrack = null) {
    if (!api || !api.mediaGetQueue) return { items: [], source: 'Queue' };
    try {
      const data = await api.mediaGetQueue(currentTrack);
      return data && Array.isArray(data.items) ? data : { items: [], source: 'Queue' };
    } catch (err) {
      console.warn('[MediaService] getQueue error:', err.message);
      return { items: [], source: 'Queue' };
    }
  },

  async getLyrics(trackId, track = null) {
    if (!trackId && !track?.title) return { lines: [], provider: null };
    const trackPayload = {
      trackId,
      title: track?.title,
      artist: track?.artist,
      album: track?.album,
      duration: track?.duration || (track?.durationMs ? track.durationMs / 1000 : (track?.duration_ms ? track.duration_ms / 1000 : 0)),
    };
    if (api && api.mediaGetLyrics) {
      try {
        const res = await api.mediaGetLyrics(trackPayload);
        if (res && res.lines && res.lines.length) return res;
      } catch (err) {
        console.error('[MediaService] IPC getLyrics error:', err);
      }
    }
    try {
      const result = await LyricsService.getLyrics(trackPayload);
      if (!result) return { lines: [], provider: null };
      return { lines: result.lines || [], provider: result.provider || null };
    } catch (_) {
      return { lines: [], provider: null };
    }
  },

  async play() {
    return SMTCService.play();
  },

  async pause() {
    return SMTCService.pause();
  },

  async playPause() {
    return SMTCService.playPause();
  },

  async skipNext() {
    return SMTCService.skipNext();
  },

  async skipPrevious() {
    return SMTCService.skipPrevious();
  },

  async skipN(count) {
    return SMTCService.skipN(count);
  },

  async skipPrevN(count) {
    return SMTCService.skipPrevN(count);
  },

  async setVolume(volume) {
    const val = typeof volume === 'object' && volume !== null ? volume.volume : volume;
    if (!api || !api.setAppVolume) return { ok: false };
    try {
      return await api.setAppVolume(val);
    } catch (err) {
      console.error('[MediaService] Error setting app volume:', err);
      return { ok: false };
    }
  },

  async getAppVolume() {
    if (!api || !api.getAppVolume) return { volume: 50 };
    try {
      return await api.getAppVolume();
    } catch (_) {
      return { volume: 50 };
    }
  },

  onAppVolumeChanged(callback) {
    if (api && api.onAppVolumeChanged) {
      return api.onAppVolumeChanged(callback);
    }
    return () => {};
  },

  async seek(positionSeconds) {
    return SMTCService.seek(positionSeconds);
  },

  async setShuffle(state) {
    return SMTCService.setShuffle(state);
  },

  async setRepeat(state) {
    return SMTCService.setRepeat(state);
  },

  async switchSession(sessionId) {
    return SMTCService.switchSession(sessionId);
  },

  // Windows CoreAudio Output Devices
  async getAudioDevices() {
    if (!api || !api.getAudioDevices) return [];
    try {
      const devices = await api.getAudioDevices();
      return Array.isArray(devices) ? devices : [];
    } catch (err) {
      console.warn('[MediaService] getAudioDevices error:', err);
      return [];
    }
  },

  async setAudioDevice(deviceId) {
    if (!api || !api.setAudioDevice || !deviceId) {
      return { ok: false, error: 'Audio device switching unavailable' };
    }
    try {
      return await api.setAudioDevice(deviceId);
    } catch (err) {
      console.error('[MediaService] setAudioDevice error:', err);
      return { ok: false, error: err.message || 'Failed to switch output device' };
    }
  },

  onAudioDevicesChanged(callback) {
    if (api && api.onAudioDevicesChanged) {
      return api.onAudioDevicesChanged(callback);
    }
    return () => {};
  },

  // Local Persistent Favorites
  async getFavorites() {
    if (!api || !api.favoritesList) return [];
    try {
      const list = await api.favoritesList();
      return Array.isArray(list) ? list : [];
    } catch (_) {
      return [];
    }
  },

  async isFavorite(payload) {
    if (!api || !api.favoritesCheck || !payload) return false;
    try {
      return !!(await api.favoritesCheck(payload));
    } catch (_) {
      return false;
    }
  },

  async toggleFavorite(payload, shouldSave) {
    if (!api || !api.favoritesToggle || !payload) {
      return { ok: false, isFavorite: false, favorites: [] };
    }
    try {
      return await api.favoritesToggle(payload, shouldSave);
    } catch (err) {
      console.warn('[MediaService] toggleFavorite error:', err);
      return { ok: false, isFavorite: false, favorites: [] };
    }
  },

  onFavoritesChanged(callback) {
    if (api && api.onFavoritesChanged) {
      return api.onFavoritesChanged(callback);
    }
    return () => {};
  },

  async playTrack(payload = {}) {
    if (!api || !api.mediaPlayTrack) {
      return { ok: false, needsBridge: false, reason: 'unavailable' };
    }
    try {
      const res = await api.mediaPlayTrack(payload);
      return res || { ok: false, needsBridge: false };
    } catch (err) {
      console.warn('[MediaService] playTrack error:', err);
      return { ok: false, needsBridge: false, reason: err?.message || 'error' };
    }
  },

  async getBridgeStatus() {
    const fallback = {
      connected: false,
      extensionConnected: false,
      pearConnected: false,
      platforms: { ytmusic: false, youtube: false, spotify: false },
      activeTabs: [],
    };
    if (!api || !api.getBridgeStatus) return fallback;
    try {
      const status = await api.getBridgeStatus();
      return status || fallback;
    } catch (err) {
      console.warn('[MediaService] getBridgeStatus error:', err);
      return fallback;
    }
  },

  onBridgeStatusChanged(callback) {
    if (api && api.onBridgeStatusChanged) {
      return api.onBridgeStatusChanged(callback);
    }
    return () => {};
  },

  async openBridgeExtensionFolder() {
    if (!api || !api.openBridgeExtensionFolder) return { ok: false };
    try {
      return (await api.openBridgeExtensionFolder()) || { ok: true };
    } catch (err) {
      console.warn('[MediaService] openBridgeExtensionFolder error:', err);
      return { ok: false };
    }
  },

  async openSettingsTab(tab = 'platforms', focusSection = 'bridge') {
    if (!api || !api.openSettingsTab) return { ok: false };
    try {
      return (await api.openSettingsTab(tab, focusSection)) || { ok: true };
    } catch (err) {
      console.warn('[MediaService] openSettingsTab error:', err);
      return { ok: false };
    }
  },

  async copyText(text) {
    const value = String(text ?? '');
    if (api && api.copyText) {
      try {
        const res = await api.copyText(value);
        if (res?.ok !== false) return { ok: true };
      } catch (err) {
        console.warn('[MediaService] copyText IPC error:', err);
      }
    }
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        return { ok: true };
      }
    } catch (err) {
      console.warn('[MediaService] clipboard fallback error:', err);
    }
    return { ok: false };
  },
};

export { MediaService };
export default MediaService;
