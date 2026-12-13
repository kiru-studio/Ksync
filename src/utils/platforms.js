/**
 * Shared music platform metadata and helper utilities for Ksync.
 */

export const SUPPORTED_PLATFORMS = [
  {
    id: 'spotify',
    name: 'Spotify',
    shortName: 'Spotify',
    color: '#1db954',
    description: 'Spotify Desktop, Microsoft Store, Web Player & Spotify Connect',
    launchTarget: 'spotify:',
  },
  {
    id: 'ytmusic',
    name: 'YouTube Music',
    shortName: 'YT Music',
    color: '#ff0033',
    description: 'YouTube Music Desktop (Pear/YTMDesktop), Chrome/Edge PWA & Web',
    launchTarget: 'https://music.youtube.com',
  },
  {
    id: 'applemusic',
    name: 'Apple Music',
    shortName: 'Apple Music',
    color: '#fa243c',
    description: 'Apple Music Windows App, iTunes & Apple Music Web',
    launchTarget: 'https://music.apple.com',
  },
  {
    id: 'tidal',
    name: 'TIDAL',
    shortName: 'TIDAL',
    color: '#00ffff',
    description: 'TIDAL Desktop App & Web HiFi Player',
    launchTarget: 'https://listen.tidal.com',
  },
  {
    id: 'deezer',
    name: 'Deezer',
    shortName: 'Deezer',
    color: '#a238ff',
    description: 'Deezer Desktop App & Web Player',
    launchTarget: 'https://www.deezer.com',
  },
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    shortName: 'SoundCloud',
    color: '#ff5500',
    description: 'SoundCloud Desktop & Browser Streams',
    launchTarget: 'https://soundcloud.com',
  },
  {
    id: 'amazonmusic',
    name: 'Amazon Music',
    shortName: 'Amazon Music',
    color: '#25d1da',
    description: 'Amazon Music Desktop & Web Player',
    launchTarget: 'https://music.amazon.com',
  },
  {
    id: 'youtube',
    name: 'YouTube',
    shortName: 'YouTube',
    color: '#ff3b30',
    description: 'YouTube browser videos & mixes (off by default to avoid non-music noise)',
    launchTarget: 'https://www.youtube.com',
  },
  {
    id: 'browser',
    name: 'Web Browsers',
    shortName: 'Web',
    color: '#60a5fa',
    description: 'General Chrome, Edge, Brave, Firefox, Arc & Opera tabs (off by default)',
    launchTarget: null,
  },
  {
    id: 'local',
    name: 'Local Players',
    shortName: 'Local',
    color: '#a78bfa',
    description: 'VLC, MusicBee, foobar2000, Plexamp, Media Player & AIMP',
    launchTarget: null,
  },
];

const PLATFORM_MAP = SUPPORTED_PLATFORMS.reduce((acc, p) => {
  acc[p.id] = p;
  return acc;
}, {});

export function getPlatformMeta(platformId, appName = null) {
  const key = (platformId || 'spotify').toLowerCase();
  const base = PLATFORM_MAP[key] || {
    id: key,
    name: appName || 'Media Player',
    shortName: appName || 'Media',
    color: '#1db954',
    description: 'Windows SMTC Media Session',
    launchTarget: null,
  };
  return {
    ...base,
    displayName: appName || base.name,
  };
}

export function getPlatformSearchUrl(platformId, title, artist) {
  const query = encodeURIComponent(`${title || ''} ${artist || ''}`.trim());
  switch ((platformId || '').toLowerCase()) {
    case 'ytmusic':
      return `https://music.youtube.com/search?q=${query}`;
    case 'applemusic':
      return `https://music.apple.com/search?term=${query}`;
    case 'tidal':
      return `https://listen.tidal.com/search?q=${query}`;
    case 'deezer':
      return `https://www.deezer.com/search/${query}`;
    case 'soundcloud':
      return `https://soundcloud.com/search?q=${query}`;
    case 'amazonmusic':
      return `https://music.amazon.com/search/${query}`;
    case 'youtube':
      return `https://www.youtube.com/results?search_query=${query}`;
    case 'spotify':
    default:
      return `https://open.spotify.com/search/${query}`;
  }
}

export const DEFAULT_ALBUM_ART =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">' +
      '<rect fill="#181b24" width="128" height="128" rx="16"/>' +
      '<circle cx="64" cy="64" r="34" fill="none" stroke="#ffffff" stroke-opacity="0.14" stroke-width="6"/>' +
      '<circle cx="64" cy="64" r="12" fill="#1db954" fill-opacity="0.75"/>' +
    '</svg>'
  );

export function cleanTrackMatchString(str) {
  if (!str) return '';
  return String(str)
    .toLowerCase()
    .replace(/\s*[\(\[](feat|ft|with|from|remaster|mix|version|deluxe|bonus|radio|edit|live|mono|stereo|anniversary).*?[\)\]]/gi, '')
    .replace(/\s*-\s*(from|remaster|mix|version|radio|edit|live|mono|stereo|bonus|deluxe).*$/gi, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .trim();
}

export function isTrackMatch(track, currentTrack) {
  if (!track || !currentTrack) return false;
  const currentObj = typeof currentTrack === 'string' ? { title: currentTrack } : currentTrack;
  if (
    track.id &&
    currentObj.id &&
    !String(track.id).startsWith('smtc-') &&
    !String(currentObj.id).startsWith('smtc-')
  ) {
    if (track.id === currentObj.id) return true;
  }
  if (track.uri && currentObj.uri && track.uri === currentObj.uri) return true;

  const tTitle = cleanTrackMatchString(track.title || track.name);
  const cTitle = cleanTrackMatchString(currentObj.title || currentObj.name);
  if (!tTitle || !cTitle || tTitle !== cTitle) return false;

  const tArtist = cleanTrackMatchString(
    track.artist || (track.artists ? track.artists.map((a) => a.name).join(' ') : '')
  );
  const cArtist = cleanTrackMatchString(currentObj.artist);
  if (tArtist && cArtist) {
    if (tArtist.includes(cArtist) || cArtist.includes(tArtist)) return true;
    return false;
  }
  return true;
}

export function formatTrackDuration(track) {
  if (!track) return '';
  const ms = track.duration_ms ?? track.durationMs;
  if (typeof ms === 'number' && ms > 0) {
    const totalSec = Math.floor(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }
  if (typeof track.duration === 'number' && track.duration > 0) {
    const totalSec = Math.floor(track.duration);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }
  return '';
}

export const BRIDGE_PLATFORM_IDS = new Set(['ytmusic', 'youtube', 'spotify', 'browser']);

export function resolveTrackPlatform(track, fallbackTrack = null) {
  const explicit = String(track?.platform || '').trim().toLowerCase();
  if (explicit) return explicit;
  const rawUri = String(track?.uri || track?.sourceUrl || track?.external_urls?.spotify || '').toLowerCase();
  if (rawUri.startsWith('spotify:') || rawUri.includes('open.spotify.com')) return 'spotify';
  if (rawUri.includes('music.youtube.com')) return 'ytmusic';
  if (rawUri.includes('youtube.com') || rawUri.includes('youtu.be')) return 'youtube';
  const fallback = String(fallbackTrack?.platform || '').trim().toLowerCase();
  return fallback || '';
}

export function isBridgeSupportedPlatform(platform) {
  return BRIDGE_PLATFORM_IDS.has(String(platform || '').trim().toLowerCase());
}

export function isBridgeConnectedForPlatform(bridgeStatus, platform) {
  if (!bridgeStatus) return false;
  const p = String(platform || '').trim().toLowerCase();
  if (!p) return Boolean(bridgeStatus.connected);
  if (p === 'browser') {
    return Boolean(
      bridgeStatus.platforms?.ytmusic ||
        bridgeStatus.platforms?.youtube ||
        bridgeStatus.platforms?.spotify
    );
  }
  if (bridgeStatus.platforms && bridgeStatus.platforms[p]) return true;
  if (p === 'ytmusic' && bridgeStatus.pearConnected) return true;
  return false;
}

export function shouldOfferBridgePrompt(platform, bridgeStatus) {
  return isBridgeSupportedPlatform(platform) && !isBridgeConnectedForPlatform(bridgeStatus, platform);
}

export function isTrackDirectlyPlayable(track, currentTrack, queueItems, bridgeStatus) {
  if (!track) return false;
  if (track.isCurrent || isTrackMatch(track, currentTrack)) return true;
  if (track.isHistory) return true;
  if (Array.isArray(queueItems) && queueItems.some((item) => item?.isHistory && isTrackMatch(item, track))) {
    return true;
  }
  const platform = resolveTrackPlatform(track, currentTrack);
  return isBridgeConnectedForPlatform(bridgeStatus, platform);
}

/**
 * Coordinates smooth 60fps drag seek previews with throttled commit callbacks.
 */
export function startThrottledSeekDrag({
  event,
  trackEl,
  duration,
  fallbackTime = 0,
  onPreview,
  onCommit,
  onEnd,
  throttleMs = 120,
}) {
  if (!trackEl || !duration || duration <= 0) return;
  let lastEmitAt = 0;
  let lastCommitted = null;
  let pendingTimer = null;
  let latestTime = fallbackTime;
  let finished = false;

  const calc = (clientX) => {
    if (!trackEl || !trackEl.isConnected) return { time: latestTime, pct: 0 };
    const rect = trackEl.getBoundingClientRect();
    if (!rect || rect.width <= 0) return { time: latestTime, pct: 0 };
    const x = Math.max(0, Math.min(clientX - rect.left, rect.width));
    const ratio = x / rect.width;
    return {
      time: Math.max(0, Math.min(duration, ratio * duration)),
      pct: ratio * 100,
    };
  };

  const commit = (sec) => {
    if (!onCommit) return;
    lastEmitAt = Date.now();
    lastCommitted = sec;
    onCommit(sec);
  };

  const initial = calc(event.clientX);
  latestTime = initial.time;
  if (onPreview) onPreview(initial.time, initial.pct);
  commit(initial.time);

  const onPointerMove = (me) => {
    if (finished) return;
    const next = calc(me.clientX);
    latestTime = next.time;
    if (onPreview) onPreview(next.time, next.pct);
    if (!onCommit) return;
    const remaining = throttleMs - (Date.now() - lastEmitAt);
    if (remaining <= 0) {
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      commit(next.time);
    } else if (!pendingTimer) {
      pendingTimer = setTimeout(() => {
        pendingTimer = null;
        if (!finished) commit(latestTime);
      }, remaining);
    }
  };

  const onPointerUp = (ue) => {
    if (finished) return;
    finished = true;
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    const clientX = typeof ue?.clientX === 'number' ? ue.clientX : event.clientX;
    const finalRes = calc(clientX);
    latestTime = finalRes.time;
    if (onPreview) onPreview(finalRes.time, finalRes.pct);
    if (lastCommitted === null || Math.abs(finalRes.time - lastCommitted) > 0.05) {
      commit(finalRes.time);
    }
    if (onEnd) onEnd(finalRes.time);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
  };

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
}
