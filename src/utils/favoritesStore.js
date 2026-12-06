/**
 * Persistent Local Favorites Store for Ksync (CommonJS, Electron main process).
 * Stores liked/favorited tracks locally across all platforms without cloud auth.
 */
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FAVORITES_FILE = 'ksync-favorites.json';
let cachedFavorites = null;

function getFavoritesPath() {
  const baseDir = app && typeof app.getPath === 'function'
    ? app.getPath('userData')
    : os.tmpdir();
  return path.join(baseDir, FAVORITES_FILE);
}

function normalizeKey(payloadOrTitle, artistArg = '') {
  if (!payloadOrTitle) return ':::';
  if (typeof payloadOrTitle === 'string') {
    const t = payloadOrTitle.toLowerCase().trim();
    const rawA = String(artistArg || '').toLowerCase().trim();
    const a = rawA === 'unknown artist' ? '' : rawA;
    return `${t}:::${a}`;
  }
  const title = String(payloadOrTitle.title || payloadOrTitle.name || '').toLowerCase().trim();
  const rawArtist = String(
    payloadOrTitle.artist ||
    (Array.isArray(payloadOrTitle.artists)
      ? payloadOrTitle.artists.map((a) => (typeof a === 'string' ? a : a?.name || '')).filter(Boolean).join(', ')
      : '')
  ).toLowerCase().trim();
  const artist = rawArtist === 'unknown artist' ? '' : rawArtist;
  return `${title}:::${artist}`;
}

function readFromDisk() {
  if (cachedFavorites !== null) return cachedFavorites;
  try {
    const filePath = getFavoritesPath();
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : []);
      cachedFavorites = list
        .filter((item) => item && typeof item === 'object' && (item.title || item.name))
        .map((item) => {
          const title = String(item.title || item.name).trim();
          const artist = String(item.artist || 'Unknown Artist').trim();
          const key = item.key || normalizeKey(title, artist);
          return {
            ...item,
            id: item.id || `fav-${key}`,
            key,
            title,
            artist,
          };
        });
      return cachedFavorites;
    }
  } catch (err) {
    console.error('[FavoritesStore] Failed to load favorites:', err.message);
  }
  cachedFavorites = [];
  return cachedFavorites;
}

function writeToDisk(list) {
  cachedFavorites = list;
  try {
    const filePath = getFavoritesPath();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(list, null, 2), 'utf8');
  } catch (err) {
    console.error('[FavoritesStore] Failed to write favorites:', err.message);
  }
}

function buildFavoriteEntry(payload, existing = null) {
  const title = String(payload.title || payload.name || '').trim();
  const artist = String(
    payload.artist ||
    (Array.isArray(payload.artists)
      ? payload.artists.map((a) => (typeof a === 'string' ? a : a?.name || '')).filter(Boolean).join(', ')
      : '') ||
    'Unknown Artist'
  ).trim();
  const key = normalizeKey(title, artist);
  const durationMs = Number(
    payload.duration_ms ||
    payload.durationMs ||
    (typeof payload.duration === 'number' && payload.duration > 0 ? Math.round(payload.duration * 1000) : 0)
  ) || existing?.duration_ms || 0;

  return {
    id: existing?.id || `fav-${key}`,
    key,
    title,
    artist,
    album: String(payload.album || existing?.album || '').trim(),
    albumArt: payload.albumArt || payload.artBase64 || existing?.albumArt || null,
    duration_ms: durationMs,
    platform: String(payload.platform || existing?.platform || 'local').toLowerCase(),
    appName: String(payload.appName || existing?.appName || '').trim(),
    sourceUrl: payload.sourceUrl || existing?.sourceUrl || null,
    addedAt: existing?.addedAt || Date.now(),
  };
}

function getFavorites() {
  const list = readFromDisk();
  return [...list].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
}

function isFavorite(payload) {
  if (!payload) return false;
  const key = normalizeKey(payload);
  if (key === ':::' || key.startsWith(':::')) return false;
  const list = readFromDisk();
  return list.some((item) => item.key === key);
}

function saveFavorite(payload) {
  if (!payload || (!payload.title && !payload.name)) {
    return { ok: false, isFavorite: false, favorites: getFavorites(), error: 'Track title is required' };
  }
  const key = normalizeKey(payload);
  const list = [...readFromDisk()];
  const idx = list.findIndex((item) => item.key === key);
  const existing = idx >= 0 ? list[idx] : null;
  const entry = buildFavoriteEntry(payload, existing);
  if (idx >= 0) {
    list.splice(idx, 1);
  }
  list.unshift(entry);
  writeToDisk(list);
  return { ok: true, isFavorite: true, item: entry, favorites: getFavorites() };
}

function removeFavorite(payload) {
  if (!payload) {
    return { ok: false, isFavorite: false, favorites: getFavorites(), error: 'Track payload is required' };
  }
  const key = typeof payload === 'object' && payload.key ? payload.key : normalizeKey(payload);
  const list = readFromDisk();
  const next = list.filter((item) => item.key !== key && (!payload.id || item.id !== payload.id));
  if (next.length !== list.length) {
    writeToDisk(next);
  }
  return { ok: true, isFavorite: false, favorites: getFavorites() };
}

function toggleFavorite(payload, shouldSave) {
  if (!payload || (!payload.title && !payload.name && !payload.key)) {
    return { ok: false, isFavorite: false, favorites: getFavorites(), error: 'Track payload is required' };
  }
  const explicit = typeof shouldSave === 'boolean'
    ? shouldSave
    : (typeof payload.shouldSave === 'boolean' ? payload.shouldSave : undefined);

  if (explicit === true) {
    return saveFavorite(payload);
  }
  if (explicit === false) {
    return removeFavorite(payload);
  }
  return isFavorite(payload) ? removeFavorite(payload) : saveFavorite(payload);
}

module.exports = {
  normalizeKey,
  getFavorites,
  isFavorite,
  toggleFavorite,
  saveFavorite,
  removeFavorite,
};
