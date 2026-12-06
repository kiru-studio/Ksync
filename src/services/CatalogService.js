/**
 * Zero-auth public music catalog service for Ksync (CommonJS, Electron main process).
 * Uses public Deezer and iTunes Search/Lookup APIs with TTL caching and short timeouts.
 */

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const NEGATIVE_CACHE_TTL_MS = 60 * 1000; // 1 minute for empty/failed lookups
const MAX_CACHE_ENTRIES = 250;
const REQUEST_TIMEOUT_MS = 4000;

const queueCache = new Map();
const metadataCache = new Map();

function getCached(cache, key) {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
}

function setCached(cache, key, value, ttlMs = CACHE_TTL_MS) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function createTimeoutSignal(timeoutMs = REQUEST_TIMEOUT_MS) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return { signal: AbortSignal.timeout(timeoutMs), cleanup: null };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
  };
}

async function fetchJson(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const { signal, cleanup } = createTimeoutSignal(timeoutMs);
  try {
    const res = await fetch(url, {
      signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ksync/2.6.0 (https://github.com/kiru-studio/Ksync)',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  } finally {
    if (cleanup) cleanup();
  }
}

function cleanTrackTitle(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/\s*[\(\[](feat|ft|with|remaster|mix|version|deluxe|bonus|radio|edit|live|mono|stereo|anniversary|explicit|clean).*?[\)\]]/gi, '')
    .replace(/[\(\[]from\s+["']?[^"'\)\]]+["']?[\)\]]/gi, '')
    .replace(/\s*-\s*(remaster|mix|version|radio|edit|live|mono|stereo|bonus|deluxe|single).*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPrimaryArtist(artist) {
  if (!artist || typeof artist !== 'string') return '';
  return artist
    .replace(/\s*-\s*Topic$/i, '')
    .split(/[,&/]|\b(?:feat\.?|ft\.?|featuring|with)\b/i)[0]
    .trim();
}

function normalizeText(str) {
  if (!str || typeof str !== 'string') return '';
  return cleanTrackTitle(str)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function isSameTrack(candidateTitle, targetTitle) {
  const normCand = normalizeText(candidateTitle);
  const normTarget = normalizeText(targetTitle);
  if (!normCand || !normTarget) return false;
  return normCand === normTarget;
}

function scoreCandidate(candTitle, candArtist, candAlbum, targetTitle, targetArtist, targetAlbum) {
  let score = 0;
  const nTargetTitle = normalizeText(targetTitle);
  const nCandTitle = normalizeText(candTitle);
  const nTargetArtist = normalizeText(extractPrimaryArtist(targetArtist));
  const nCandArtist = normalizeText(candArtist);
  const nTargetAlbum = normalizeText(targetAlbum);
  const nCandAlbum = normalizeText(candAlbum);

  if (nTargetTitle && nCandTitle) {
    if (nCandTitle === nTargetTitle) score += 50;
    else if (nCandTitle.includes(nTargetTitle) || nTargetTitle.includes(nCandTitle)) score += 25;
  }

  if (nTargetArtist && nCandArtist) {
    if (nCandArtist === nTargetArtist) score += 45;
    else if (nCandArtist.includes(nTargetArtist) || nTargetArtist.includes(nCandArtist)) score += 30;
  } else if (!nTargetArtist) {
    score += 10;
  }

  if (nTargetAlbum && nCandAlbum) {
    if (nCandAlbum === nTargetAlbum) score += 20;
    else if (nCandAlbum.includes(nTargetAlbum) || nTargetAlbum.includes(nCandAlbum)) score += 10;
  } else if (nCandAlbum && nTargetTitle && nCandAlbum !== nTargetTitle) {
    // Slightly prefer full albums over single-track releases when no album was specified
    score += 5;
  }

  const rawTargetLower = String(targetTitle || '').toLowerCase();
  const rawCandLower = `${candTitle || ''} ${candAlbum || ''}`.toLowerCase();
  if (!/\b(karaoke|tribute|instrumental|cover)\b/.test(rawTargetLower) && /\b(karaoke|tribute|instrumental|cover)\b/.test(rawCandLower)) {
    score -= 40;
  }
  if (!/\blive\b/.test(rawTargetLower) && /\blive\b/.test(rawCandLower)) {
    score -= 15;
  }
  if (String(candTitle || '').toLowerCase().trim() === rawTargetLower.trim()) {
    score += 8;
  }

  return score;
}

function getDeezerCover(albumObj, fallbackMd5 = null) {
  if (albumObj) {
    const cover = albumObj.cover_xl || albumObj.cover_big || albumObj.cover_medium || albumObj.cover;
    if (cover) return cover;
  }
  if (fallbackMd5) {
    return `https://e-cdns-images.dzcdn.net/images/cover/${fallbackMd5}/500x500-000000-80-0-0.jpg`;
  }
  return null;
}

function pickBestDeezerHit(list, title, artist, album) {
  if (!Array.isArray(list) || list.length === 0) return null;
  let best = null;
  let bestScore = -1;
  for (const hit of list) {
    if (!hit || !hit.title) continue;
    const s = scoreCandidate(
      hit.title,
      hit.artist?.name || '',
      hit.album?.title || '',
      title,
      artist,
      album
    );
    if (s > bestScore) {
      bestScore = s;
      best = hit;
    }
  }
  return bestScore >= 30 ? best : list[0];
}

function pickBestItunesHit(list, title, artist, album) {
  if (!Array.isArray(list) || list.length === 0) return null;
  let best = null;
  let bestScore = -1;
  for (const hit of list) {
    if (!hit || !hit.trackName) continue;
    const s = scoreCandidate(
      hit.trackName,
      hit.artistName || '',
      hit.collectionName || '',
      title,
      artist,
      album
    );
    if (s > bestScore) {
      bestScore = s;
      best = hit;
    }
  }
  return bestScore >= 30 ? best : list[0];
}

function deduplicateItems(items, excludeTitle) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    if (!item || !item.title) continue;
    if (excludeTitle && isSameTrack(item.title, excludeTitle)) continue;
    const key = `${normalizeText(item.title)}:::${normalizeText(item.artist)}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= 25) break;
  }
  return result;
}

async function getDeezerRelatedQueue(title, artist, album) {
  const cleanedTitle = cleanTrackTitle(title) || title.trim();
  const primaryArtist = extractPrimaryArtist(artist);
  const query = `${cleanedTitle} ${primaryArtist}`.trim();

  let json = await fetchJson(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=10`);
  if ((!json || !Array.isArray(json.data) || json.data.length === 0) && json?.total === 0 && primaryArtist) {
    json = await fetchJson(`https://api.deezer.com/search?q=${encodeURIComponent(cleanedTitle)}&limit=10`);
  }
  const searchHits = Array.isArray(json?.data) ? json.data : [];

  if (searchHits.length === 0) return null;

  const hit = pickBestDeezerHit(searchHits, title, artist, album);
  if (!hit) return null;

  const hitCover = getDeezerCover(hit.album, hit.md5_image);
  const hitAlbumName = hit.album?.title || album || '';

  // 1. Try album tracklist first (preferring a multi-track album hit if top hit is a 1-track single)
  const albumCandidates = [];
  if (hit.album?.id) albumCandidates.push(hit);
  for (const other of searchHits) {
    if (
      other?.album?.id &&
      other.album.id !== hit.album?.id &&
      normalizeText(other.artist?.name) === normalizeText(hit.artist?.name)
    ) {
      albumCandidates.push(other);
    }
  }

  for (const candidate of albumCandidates.slice(0, 2)) {
    const albumJson = await fetchJson(`https://api.deezer.com/album/${candidate.album.id}/tracks?limit=30`);
    const rawTracks = albumJson?.data;
    if (Array.isArray(rawTracks) && rawTracks.length > 1) {
      const candidateCover = getDeezerCover(candidate.album, candidate.md5_image) || hitCover;
      const candidateAlbumTitle = candidate.album?.title || hitAlbumName;
      const mapped = rawTracks.map((t) => ({
        id: `dz-${t.id}`,
        title: t.title || t.title_short || 'Unknown Title',
        artist: t.artist?.name || candidate.artist?.name || primaryArtist || 'Unknown Artist',
        album: candidateAlbumTitle,
        albumArt: getDeezerCover(t.album, t.md5_image) || candidateCover,
        duration_ms: typeof t.duration === 'number' ? t.duration * 1000 : 0,
        sourceUrl: t.link || `https://www.deezer.com/track/${t.id}`,
      }));
      const items = deduplicateItems(mapped, title);
      if (items.length >= 2) {
        return {
          items,
          source: candidateAlbumTitle ? `Album: ${candidateAlbumTitle}` : 'Album Tracks',
        };
      }
    }
  }

  // 2. Fallback to artist top tracks
  if (hit.artist?.id) {
    const topJson = await fetchJson(`https://api.deezer.com/artist/${hit.artist.id}/top?limit=25`);
    const rawTop = topJson?.data;
    if (Array.isArray(rawTop) && rawTop.length > 0) {
      const mapped = rawTop.map((t) => ({
        id: `dz-${t.id}`,
        title: t.title || t.title_short || 'Unknown Title',
        artist: t.artist?.name || hit.artist?.name || primaryArtist || 'Unknown Artist',
        album: t.album?.title || '',
        albumArt: getDeezerCover(t.album, t.md5_image) || hitCover,
        duration_ms: typeof t.duration === 'number' ? t.duration * 1000 : 0,
        sourceUrl: t.link || `https://www.deezer.com/track/${t.id}`,
      }));
      const items = deduplicateItems(mapped, title);
      if (items.length > 0) {
        return {
          items,
          source: `Artist: ${hit.artist.name || primaryArtist} Top Tracks`,
        };
      }
    }
  }

  return null;
}

function getItunesArtwork(artworkUrl) {
  if (!artworkUrl || typeof artworkUrl !== 'string') return null;
  return artworkUrl.replace(/100x100bb/gi, '600x600bb');
}

async function getItunesRelatedQueue(title, artist, album) {
  const cleanedTitle = cleanTrackTitle(title) || title.trim();
  const primaryArtist = extractPrimaryArtist(artist);
  const primaryQuery = `${cleanedTitle} ${primaryArtist}`.trim();
  const candidateUrls = [
    `https://itunes.apple.com/search?term=${encodeURIComponent(primaryQuery)}&media=music&entity=song&limit=10`,
    `https://itunes.apple.com/search?term=${encodeURIComponent(primaryQuery)}&country=IN&media=music&entity=song&limit=10`,
    `https://itunes.apple.com/search?term=${encodeURIComponent(cleanedTitle)}&media=music&entity=song&limit=10`,
  ];

  let searchHits = [];
  for (const url of candidateUrls) {
    const json = await fetchJson(url);
    if (json && Array.isArray(json.results) && json.results.length > 0) {
      searchHits = json.results;
      break;
    }
  }

  if (searchHits.length === 0) return null;

  const hit = pickBestItunesHit(searchHits, title, artist, album);
  if (!hit) return null;

  // 1. Try album lookup via collectionId
  if (hit.collectionId) {
    const lookupJson = await fetchJson(
      `https://itunes.apple.com/lookup?id=${encodeURIComponent(hit.collectionId)}&entity=song&limit=30`
    );
    const tracks = (lookupJson?.results || []).filter(
      (r) => r && r.wrapperType === 'track' && r.trackName
    );
    if (tracks.length > 1) {
      const mapped = tracks.map((t) => ({
        id: `it-${t.trackId}`,
        title: t.trackName,
        artist: t.artistName || hit.artistName || primaryArtist || 'Unknown Artist',
        album: t.collectionName || hit.collectionName || album || '',
        albumArt: getItunesArtwork(t.artworkUrl100 || hit.artworkUrl100),
        duration_ms: typeof t.trackTimeMillis === 'number' ? t.trackTimeMillis : 0,
        sourceUrl: t.trackViewUrl || t.collectionViewUrl || null,
      }));
      const items = deduplicateItems(mapped, title);
      if (items.length >= 2) {
        return {
          items,
          source: hit.collectionName ? `Album: ${hit.collectionName}` : 'Album Tracks',
        };
      }
    }
  }

  // 2. Fallback to artist top songs lookup via artistId
  if (hit.artistId) {
    const artistJson = await fetchJson(
      `https://itunes.apple.com/lookup?id=${encodeURIComponent(hit.artistId)}&entity=song&limit=25`
    );
    const tracks = (artistJson?.results || []).filter(
      (r) => r && r.wrapperType === 'track' && r.trackName
    );
    if (tracks.length > 0) {
      const mapped = tracks.map((t) => ({
        id: `it-${t.trackId}`,
        title: t.trackName,
        artist: t.artistName || hit.artistName || primaryArtist || 'Unknown Artist',
        album: t.collectionName || '',
        albumArt: getItunesArtwork(t.artworkUrl100 || hit.artworkUrl100),
        duration_ms: typeof t.trackTimeMillis === 'number' ? t.trackTimeMillis : 0,
        sourceUrl: t.trackViewUrl || t.collectionViewUrl || null,
      }));
      const items = deduplicateItems(mapped, title);
      if (items.length > 0) {
        return {
          items,
          source: `Artist: ${hit.artistName || primaryArtist} Top Tracks`,
        };
      }
    }
  }

  return null;
}

/**
 * Fetch related queue tracks (album tracklist first, then artist top tracks)
 * using zero-auth Deezer and iTunes public APIs.
 *
 * @param {string} title
 * @param {string} artist
 * @param {string} album
 * @returns {Promise<{ items: Array<{ id: string, title: string, artist: string, album: string, albumArt: string|null, duration_ms: number, sourceUrl: string|null }>, source: string }>}
 */
async function getRelatedQueue(title, artist = '', album = '') {
  if (!title || typeof title !== 'string' || !title.trim()) {
    return { items: [], source: 'Queue' };
  }

  const cacheKey = `${normalizeText(title)}:::${normalizeText(artist)}:::${normalizeText(album)}`;
  const cached = getCached(queueCache, cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  try {
    const deezerResult = await getDeezerRelatedQueue(title, artist, album);
    if (deezerResult && Array.isArray(deezerResult.items) && deezerResult.items.length > 0) {
      setCached(queueCache, cacheKey, deezerResult, CACHE_TTL_MS);
      return deezerResult;
    }

    const itunesResult = await getItunesRelatedQueue(title, artist, album);
    if (itunesResult && Array.isArray(itunesResult.items) && itunesResult.items.length > 0) {
      setCached(queueCache, cacheKey, itunesResult, CACHE_TTL_MS);
      return itunesResult;
    }
  } catch (err) {
    console.warn('[CatalogService] getRelatedQueue error:', err.message);
  }

  const empty = { items: [], source: 'Queue' };
  setCached(queueCache, cacheKey, empty, NEGATIVE_CACHE_TTL_MS);
  return empty;
}

/**
 * Resolve public track artwork, album name, and release URL for Discord RPC.
 *
 * @param {string} title
 * @param {string} artist
 * @param {string} album
 * @returns {Promise<{ albumArt: string|null, album: string|null, releaseUrl: string|null }>}
 */
async function resolveTrackMetadata(title, artist = '', album = '') {
  if (!title || typeof title !== 'string' || !title.trim()) {
    return { albumArt: null, album: album || null, releaseUrl: null };
  }

  const cacheKey = `${normalizeText(title)}:::${normalizeText(artist)}:::${normalizeText(album)}`;
  const cached = getCached(metadataCache, cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const cleanedTitle = cleanTrackTitle(title) || title.trim();
  const primaryArtist = extractPrimaryArtist(artist);
  const query = `${cleanedTitle} ${primaryArtist}`.trim();

  // Query Deezer and iTunes primary endpoints in parallel for minimal latency
  const [dzJson, itJson] = await Promise.all([
    fetchJson(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=5`),
    fetchJson(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=5`),
  ]);

  const dzHit = pickBestDeezerHit(dzJson?.data, title, artist, album);
  if (dzHit) {
    const albumArt = getDeezerCover(dzHit.album, dzHit.md5_image);
    const result = {
      albumArt,
      album: dzHit.album?.title || album || null,
      releaseUrl: dzHit.link || (dzHit.id ? `https://www.deezer.com/track/${dzHit.id}` : null),
    };
    if (result.albumArt || result.releaseUrl) {
      setCached(metadataCache, cacheKey, result, CACHE_TTL_MS);
      return result;
    }
  }

  const itHit = pickBestItunesHit(itJson?.results, title, artist, album);
  if (itHit) {
    const albumArt = getItunesArtwork(itHit.artworkUrl100);
    const result = {
      albumArt,
      album: itHit.collectionName || album || null,
      releaseUrl: itHit.trackViewUrl || itHit.collectionViewUrl || null,
    };
    if (result.albumArt || result.releaseUrl) {
      setCached(metadataCache, cacheKey, result, CACHE_TTL_MS);
      return result;
    }
  }

  // Regional / clean-title fallback on iTunes
  try {
    const fallbackUrls = [
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&country=IN&media=music&entity=song&limit=5`,
      `https://itunes.apple.com/search?term=${encodeURIComponent(cleanedTitle)}&media=music&entity=song&limit=5`,
    ];
    for (const url of fallbackUrls) {
      const json = await fetchJson(url);
      const hit = pickBestItunesHit(json?.results, title, artist, album);
      if (hit) {
        const albumArt = getItunesArtwork(hit.artworkUrl100);
        const result = {
          albumArt,
          album: hit.collectionName || album || null,
          releaseUrl: hit.trackViewUrl || hit.collectionViewUrl || null,
        };
        if (result.albumArt || result.releaseUrl) {
          setCached(metadataCache, cacheKey, result, CACHE_TTL_MS);
          return result;
        }
      }
    }
  } catch (_) {}

  const fallback = { albumArt: null, album: album || null, releaseUrl: null };
  setCached(metadataCache, cacheKey, fallback, NEGATIVE_CACHE_TTL_MS);
  return fallback;
}

module.exports = {
  getRelatedQueue,
  resolveTrackMetadata,
  cleanTrackTitle,
  extractPrimaryArtist,
};
