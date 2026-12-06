import React, { useRef, useEffect, useState, useMemo } from 'react';
import { ListMusic, Play, Heart, Search, X } from 'lucide-react';
import MarqueeText from './MarqueeText';
import MediaService from '../services/SpotifyService';
import { getPlatformMeta } from '../utils/platforms';

function formatDuration(msOrSec) {
  if (!msOrSec) return '';
  const totalSec = msOrSec > 1000 ? Math.floor(msOrSec / 1000) : Math.floor(msOrSec);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatHeaderTitle(rawSource) {
  if (!rawSource) return 'Up Next';
  const isPlaylist = /^playlist:\s*/i.test(rawSource);
  const isAlbum = /^album:\s*/i.test(rawSource);
  const clean = rawSource.replace(/^(playlist:\s*|album:\s*)/i, '').trim();

  if (isPlaylist) return `Playlist · ${clean}`;
  if (isAlbum) return `Album · ${clean}`;
  return clean || 'Up Next';
}

function formatArtists(artistString) {
  if (!artistString) return 'Unknown Artist';
  const parts = artistString.split(',').map((s) => s.trim());
  if (parts.length > 2) {
    return `${parts.slice(0, 2).join(', ')} +${parts.length - 2}`;
  }
  return artistString;
}

function cleanStringForMatch(str) {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/\s*[\(\[](feat|ft|with|from|remaster|mix|version|deluxe|bonus|radio|edit|live|mono|stereo|anniversary).*?[\)\]]/gi, '')
    .replace(/\s*-\s*(from|remaster|mix|version|radio|edit|live|mono|stereo|bonus|deluxe).*$/gi, '')
    .replace(/[^a-z0-9]/gi, '')
    .trim();
}

function isTrackMatch(track, currentTrack) {
  if (!track || !currentTrack) return false;
  if (track.id && currentTrack.id && !String(track.id).startsWith('smtc-') && !String(currentTrack.id).startsWith('smtc-')) {
    if (track.id === currentTrack.id) return true;
  }
  if (track.uri && currentTrack.uri && track.uri === currentTrack.uri) return true;

  const tTitle = cleanStringForMatch(track.title || track.name);
  const cTitle = cleanStringForMatch(currentTrack.title || currentTrack.name);
  if (!tTitle || !cTitle || tTitle !== cTitle) return false;

  const tArtist = cleanStringForMatch(track.artist || (track.artists ? track.artists.map((a) => a.name).join(' ') : ''));
  const cArtist = cleanStringForMatch(currentTrack.artist);
  if (tArtist && cArtist) {
    if (tArtist.includes(cArtist) || cArtist.includes(tArtist)) return true;
    return tTitle.length >= 4;
  }
  return true;
}

const QueuePanel = ({
  queue,
  favorites = [],
  currentTrack,
  isPlaying = false,
  onPlayTrack,
  onToggleFavorite,
}) => {
  const [panelMode, setPanelMode] = useState('queue'); // 'queue' | 'favorites'
  const [favQuery, setFavQuery] = useState('');

  const items = Array.isArray(queue?.items) ? queue.items : (Array.isArray(queue) ? queue : []);
  const meta = queue && !Array.isArray(queue) ? queue : {};
  const rawSource = meta.source || (items.length > 0 ? 'Up Next' : 'Queue');
  const headerTitle = formatHeaderTitle(rawSource);
  const activePlatform = (currentTrack?.platform || 'spotify').toLowerCase();
  const platformMeta = getPlatformMeta(activePlatform, currentTrack?.appName);

  const favList = Array.isArray(favorites) ? favorites : [];
  const filteredFavorites = useMemo(() => {
    const q = favQuery.trim().toLowerCase();
    if (!q) return favList;
    return favList.filter((f) => {
      const t = (f.title || '').toLowerCase();
      const a = (f.artist || '').toLowerCase();
      const al = (f.album || '').toLowerCase();
      const p = (f.appName || f.platform || '').toLowerCase();
      return t.includes(q) || a.includes(q) || al.includes(q) || p.includes(q);
    });
  }, [favList, favQuery]);

  const displayItems = panelMode === 'favorites' ? filteredFavorites : items;

  const nowPlayingRowRef = useRef(null);
  const containerRef = useRef(null);
  const [isUserHovering, setIsUserHovering] = useState(false);

  useEffect(() => {
    if (panelMode === 'queue' && !isUserHovering && nowPlayingRowRef.current) {
      nowPlayingRowRef.current.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth',
      });
    }
  }, [panelMode, currentTrack?.id, currentTrack?.title, isUserHovering]);

  const handleTrackActivate = (track, queueOffset) => {
    if (!onPlayTrack) return;
    const targetRef = track.uri || track.sourceUrl || track.id || null;
    onPlayTrack(targetRef, queueOffset, track, meta.contextUri);
  };

  const handleRemoveFavorite = async (e, favTrack) => {
    e.stopPropagation();
    if (onToggleFavorite) {
      await onToggleFavorite(favTrack, false);
    } else {
      await MediaService.toggleFavorite(favTrack, false);
    }
  };

  const handleCardKeyDown = (e, idx, queueOffset, track) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleTrackActivate(track, queueOffset);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextCard = containerRef.current?.children[idx + 1];
      if (nextCard && typeof nextCard.focus === 'function') {
        nextCard.focus();
        nextCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevCard = containerRef.current?.children[idx - 1];
      if (prevCard && typeof prevCard.focus === 'function') {
        prevCard.focus();
        prevCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      const firstCard = containerRef.current?.children[0];
      if (firstCard && typeof firstCard.focus === 'function') {
        firstCard.focus();
        firstCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    } else if (e.key === 'End') {
      e.preventDefault();
      const lastCard = containerRef.current?.children[displayItems.length - 1];
      if (lastCard && typeof lastCard.focus === 'function') {
        lastCard.focus();
        lastCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  };

  const currentIndex = items.findIndex((t) => isTrackMatch(t, currentTrack));

  return (
    <div
      className="queue-panel-compact"
      onMouseEnter={() => setIsUserHovering(true)}
      onMouseLeave={() => setIsUserHovering(false)}
    >
      {/* Header Bar with Mode Switcher (Up Next / Favorites) and Hide Button */}
      <div className="queue-header-bar">
        <div className="queue-header-info">
          <div className="queue-mode-tabs" role="tablist" aria-label="Queue view">
            <button
              type="button"
              role="tab"
              aria-selected={panelMode === 'queue'}
              className={`queue-mode-pill ${panelMode === 'queue' ? 'active' : ''}`}
              onClick={() => setPanelMode('queue')}
            >
              <ListMusic size={12} className="queue-badge-icon" />
              <span className="queue-mode-label">
                {panelMode === 'queue' ? headerTitle : 'Up Next'}
              </span>
              {items.length > 0 && <span className="queue-inline-count">{items.length}</span>}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={panelMode === 'favorites'}
              className={`queue-mode-pill ${panelMode === 'favorites' ? 'active' : ''}`}
              onClick={() => setPanelMode('favorites')}
            >
              <Heart size={11} className="queue-fav-icon" fill={panelMode === 'favorites' ? 'currentColor' : 'none'} />
              <span className="queue-mode-label">Favorites</span>
              {favList.length > 0 && <span className="queue-inline-count">{favList.length}</span>}
            </button>
          </div>
        </div>

        {currentTrack?.title && (
          <div className="queue-user-area">
            <div
              className="user-pill-clean platform-pill-clean"
              style={{ '--platform-color': platformMeta.color }}
            >
              <span className="user-mini-name">{platformMeta.shortName}</span>
            </div>
          </div>
        )}
      </div>

      {/* Search bar in Favorites Mode */}
      {panelMode === 'favorites' && favList.length > 0 && (
        <div className="queue-fav-search-wrap">
          <Search size={11} className="queue-fav-search-icon" />
          <input
            type="text"
            className="queue-fav-search-input"
            placeholder="Search saved favorites..."
            value={favQuery}
            onChange={(e) => setFavQuery(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            aria-label="Search saved favorites"
          />
          {favQuery && (
            <button
              type="button"
              className="queue-fav-search-clear"
              onClick={() => setFavQuery('')}
              aria-label="Clear search"
            >
              <X size={11} />
            </button>
          )}
        </div>
      )}

      {/* Cards Area */}
      <div
        className="queue-cards-area"
        ref={containerRef}
        onWheel={(e) => e.stopPropagation()}
      >
        {displayItems.length > 0 ? (
          displayItems.map((track, idx) => {
            const trackTitle = track.title || track.name || 'Unknown Title';
            const trackArtist = track.artist || 'Unknown Artist';
            const isCurrent = !!track.isCurrent || isTrackMatch(track, currentTrack);
            const durationFormatted = formatDuration(track.duration_ms || track.durationMs || track.duration);

            let queueOffset = 0;
            if (isCurrent) {
              queueOffset = 0;
            } else if (panelMode === 'queue') {
              queueOffset = currentIndex !== -1 ? idx - currentIndex : idx + 1;
              if (queueOffset === 0) queueOffset = 1;
            } else {
              queueOffset = idx + 1;
            }

            const itemPlatform = track.platform ? getPlatformMeta(track.platform, track.appName) : null;

            return (
              <div
                key={track.key || track.id || track.uri || idx}
                ref={panelMode === 'queue' && isCurrent ? nowPlayingRowRef : null}
                className={`queue-card ${isCurrent ? 'now-playing-row' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => handleTrackActivate(track, queueOffset)}
                onKeyDown={(e) => handleCardKeyDown(e, idx, queueOffset, track)}
              >
                <div className="queue-card-art">
                  <img
                    src={track.albumArt || '/default-album-art.png'}
                    alt=""
                    onError={(e) => {
                      e.target.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect fill="%23222" width="32" height="32" rx="6"/></svg>';
                    }}
                  />

                  {isCurrent ? (
                    <div className={`queue-playing-eq ${!isPlaying ? 'paused' : ''}`}>
                      <span className="eq-bar eq-1" />
                      <span className="eq-bar eq-2" />
                      <span className="eq-bar eq-3" />
                    </div>
                  ) : (
                    <div className="queue-card-play-overlay">
                      <Play size={11} fill="#fff" />
                    </div>
                  )}
                </div>

                <div className="queue-card-text">
                  <MarqueeText text={trackTitle} className="queue-card-title" speed={26} gap={28} />
                  <span className="queue-card-artist">
                    {formatArtists(trackArtist)}
                    {panelMode === 'favorites' && itemPlatform ? ` · ${itemPlatform.shortName}` : ''}
                    {panelMode === 'queue' && track.isHistory && !isCurrent ? ' · Played' : ''}
                  </span>
                </div>

                {panelMode === 'favorites' ? (
                  <button
                    type="button"
                    className="queue-fav-remove-btn"
                    onClick={(e) => handleRemoveFavorite(e, track)}
                    aria-label={`Remove ${trackTitle} from Favorites`}
                  >
                    <Heart size={12} fill="var(--accent, #1db954)" color="var(--accent, #1db954)" />
                  </button>
                ) : (
                  durationFormatted && (
                    <div className="queue-card-duration">
                      {durationFormatted}
                    </div>
                  )
                )}
              </div>
            );
          })
        ) : (
          <div className="queue-placeholder">
            {panelMode === 'favorites' ? (
              favQuery.trim()
                ? `No saved favorites matching "${favQuery.trim()}"`
                : 'No saved favorites yet. Tap the heart button on any track to save it locally.'
            ) : currentTrack?.title ? (
              <span>Session history &amp; related tracks for {platformMeta.displayName} will appear here</span>
            ) : (
              <span>Play a track on any platform to view history &amp; related tracks</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default QueuePanel;
