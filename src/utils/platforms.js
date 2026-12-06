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
