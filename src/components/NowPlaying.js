import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Monitor,
  Headphones,
  Speaker,
  Tv,
  Bluetooth,
  Check,
  Heart,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import MarqueeText from './MarqueeText';
import MediaService from '../services/SpotifyService';
import CircularAudioVisualizer from './CircularAudioVisualizer';
import { useSettings } from '../context/SettingsContext';
import { getPlatformMeta, DEFAULT_ALBUM_ART } from '../utils/platforms';

const FALLBACK_ARTWORK = DEFAULT_ALBUM_ART;

const WAVE_BARS = [
  30, 42, 60, 80, 50, 38, 70, 95, 82, 58, 44, 76, 92, 100, 72, 48, 64, 88, 96,
  78, 54, 40, 62, 82, 92, 74, 52, 66, 84, 98, 68, 46, 58, 48, 36, 26,
];

const NowPlaying = ({
  track,
  isPlaying,
  progress = 0,
  duration = 0,
  volume = 50,
  systemVolume = 50,
  systemMuted = false,
  shuffleState = false,
  repeatState = 'off',
  devices = [],
  currentDeviceId,
  onPlayPause,
  onSkip,
  onVolumeChange,
  onSystemVolumeChange,
  onSystemMuteToggle,
  onProgressChange,
  onShuffle,
  onRepeat,
  onDeviceChange,
}) => {
  let theming = {};
  try {
    const settingsCtx = useSettings();
    if (settingsCtx?.settings?.theming) {
      theming = settingsCtx.settings.theming;
    }
  } catch (_) {}

  // 1. Spotify In-App Volume Control State & Handlers
  const [localVolume, setLocalVolume] = useState(() => {
    if (typeof volume === 'number' && volume >= 0) return volume;
    try {
      const saved = localStorage.getItem('ksync_last_volume');
      if (saved !== null && !isNaN(Number(saved))) return Number(saved);
    } catch (_) {}
    return 50;
  });
  const [prevVolume, setPrevVolume] = useState(() => {
    if (typeof volume === 'number' && volume > 0) return volume;
    try {
      const saved = localStorage.getItem('ksync_last_volume');
      if (saved !== null && !isNaN(Number(saved)) && Number(saved) > 0) return Number(saved);
    } catch (_) {}
    return 50;
  });
  const [isSpotifyHovered, setIsSpotifyHovered] = useState(false);
  const [isSpotifyDragging, setIsSpotifyDragging] = useState(false);
  const isSpotifyHoveredRef = useRef(false);
  const isSpotifyDraggingRef = useRef(false);
  const lastSpotifyInteractionRef = useRef(0);
  const spotifyTrackRef = useRef(null);
  const throttleTimerRef = useRef(null);
  const pendingVolRef = useRef(null);
  const activeDragCleanupRef = useRef(null);

  // Sync external volume prop only when not actively interacting
  useEffect(() => {
    if (!isSpotifyDraggingRef.current && Date.now() - lastSpotifyInteractionRef.current >= 2000 && typeof volume === 'number') {
      setLocalVolume(volume);
    }
  }, [volume]);

  // Clean up timer & drag listeners on unmount
  useEffect(() => {
    return () => {
      if (throttleTimerRef.current) clearTimeout(throttleTimerRef.current);
      if (activeDragCleanupRef.current) activeDragCleanupRef.current();
    };
  }, []);

  const dispatchVolume = useCallback((newVol, immediate = false) => {
    const clamped = Math.max(0, Math.min(100, Math.round(newVol)));
    lastSpotifyInteractionRef.current = Date.now();
    pendingVolRef.current = clamped;

    // Immediate optimistic local UI update (0ms visual latency)
    setLocalVolume(clamped);
    try {
      localStorage.setItem('ksync_last_volume', String(clamped));
    } catch (_) {}

    if (immediate) {
      if (throttleTimerRef.current) {
        clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
      if (onVolumeChange) onVolumeChange(clamped);
      return;
    }

    if (!throttleTimerRef.current) {
      throttleTimerRef.current = setTimeout(() => {
        throttleTimerRef.current = null;
        if (onVolumeChange && pendingVolRef.current !== null) {
          onVolumeChange(pendingVolRef.current);
        }
      }, 40);
    }
  }, [onVolumeChange]);

  const handleSpotifyPointerDown = (e) => {
    e.stopPropagation();
    e.preventDefault();
    setIsSpotifyDragging(true);
    isSpotifyDraggingRef.current = true;
    lastSpotifyInteractionRef.current = Date.now();

    const calcVol = (clientX) => {
      if (!spotifyTrackRef.current) return localVolume;
      const rect = spotifyTrackRef.current.getBoundingClientRect();
      if (!rect || rect.width <= 0) return localVolume;
      const clickX = Math.max(0, Math.min(clientX - rect.left, rect.width));
      return Math.round((clickX / rect.width) * 100);
    };

    const newVol = calcVol(e.clientX);
    dispatchVolume(newVol, true);

    const onPointerMove = (me) => {
      dispatchVolume(calcVol(me.clientX), false);
    };

    const cleanupDrag = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      activeDragCleanupRef.current = null;
    };

    const onPointerUp = (ue) => {
      setIsSpotifyDragging(false);
      isSpotifyDraggingRef.current = false;
      lastSpotifyInteractionRef.current = Date.now();
      dispatchVolume(calcVol(ue.clientX), true);
      if (!isSpotifyHoveredRef.current) {
        if (document.activeElement && spotifyTrackRef.current?.contains(document.activeElement)) {
          document.activeElement.blur();
        }
      }
      cleanupDrag();
    };

    if (activeDragCleanupRef.current) activeDragCleanupRef.current();
    activeDragCleanupRef.current = cleanupDrag;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const handleSpotifyEnter = () => {
    isSpotifyHoveredRef.current = true;
    setIsSpotifyHovered(true);
  };

  const handleSpotifyLeave = (e) => {
    isSpotifyHoveredRef.current = false;
    setIsSpotifyHovered(false);
    if (!isSpotifyDraggingRef.current) {
      if (e?.currentTarget?.contains(document.activeElement)) {
        document.activeElement.blur();
      }
    }
  };

  const handleWheelVolume = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? 4 : -4;
    const base = typeof localVolume === 'number' ? localVolume : 50;
    dispatchVolume(base + delta, true);
  };

  const handleVolumeKeyDown = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const base = typeof localVolume === 'number' ? localVolume : 50;
      dispatchVolume(Math.min(100, base + 5), true);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const base = typeof localVolume === 'number' ? localVolume : 50;
      dispatchVolume(Math.max(0, base - 5), true);
    }
  };

  const toggleMute = (e) => {
    e.stopPropagation();
    if (localVolume > 0) {
      setPrevVolume(localVolume);
      dispatchVolume(0, true);
    } else {
      dispatchVolume(prevVolume > 0 ? prevVolume : 50, true);
    }
  };

  const showSpotifyVolume = isSpotifyHovered || isSpotifyDragging;
  const isMutedOrZero = localVolume === 0;

  const [showDevices, setShowDevices] = useState(false);
  const [isLiked, setIsLiked] = useState(false);
  const deviceMenuRef = useRef(null);

  const platformMeta = getPlatformMeta(track?.platform, track?.appName);
  const canShuffle = !!track?.canShuffle;
  const canRepeat = !!track?.canRepeat;

  // Close dropdown menu when clicking outside
  useEffect(() => {
    if (!showDevices) return;
    const handleOutside = (e) => {
      if (deviceMenuRef.current && !deviceMenuRef.current.contains(e.target)) {
        setShowDevices(false);
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    return () => window.removeEventListener('pointerdown', handleOutside);
  }, [showDevices]);

  // Synchronize Like/Heart status with persistent local Favorites IPC across all platforms
  useEffect(() => {
    let active = true;
    if (!track || !track.title) {
      setIsLiked(false);
      return;
    }

    const syncFavorite = () => {
      MediaService.isFavorite({
        title: track.title,
        artist: track.artist,
      }).then((liked) => {
        if (active) setIsLiked(!!liked);
      }).catch(() => {});
    };

    syncFavorite();
    const unsub = MediaService.onFavoritesChanged(() => {
      syncFavorite();
    });

    return () => {
      active = false;
      if (typeof unsub === 'function') unsub();
    };
  }, [track?.id, track?.title, track?.artist]);

  const handleToggleLike = async (e) => {
    e.stopPropagation();
    if (!track || !track.title) return;

    const nextLiked = !isLiked;
    setIsLiked(nextLiked);

    const payload = {
      title: track.title,
      artist: track.artist,
      album: track.album,
      albumArt: track.albumArt,
      duration_ms: track.durationMs || track.duration_ms || (duration ? Math.round(duration * 1000) : 0),
      platform: track.platform,
      appName: track.appName,
      sourceUrl: track.sourceUrl || null,
    };

    try {
      const res = await MediaService.toggleFavorite(payload, nextLiked);
      if (res && typeof res.isFavorite === 'boolean') {
        setIsLiked(res.isFavorite);
      }
    } catch (err) {
      console.warn('[NowPlaying] toggle like error:', err);
    }
  };

  // Artwork Crossfade & Morphing
  const [currentArt, setCurrentArt] = useState(track?.albumArt || FALLBACK_ARTWORK);
  const [prevArt, setPrevArt] = useState(null);
  const [isCrossfading, setIsCrossfading] = useState(false);

  useEffect(() => {
    const nextArt = track?.albumArt || FALLBACK_ARTWORK;
    if (nextArt !== currentArt) {
      setPrevArt(currentArt);
      setCurrentArt(nextArt);
      setIsCrossfading(true);
      const timer = setTimeout(() => {
        setIsCrossfading(false);
        setPrevArt(null);
      }, 320);
      return () => clearTimeout(timer);
    }
  }, [track?.albumArt]);
  
  // Circle rotating artwork state (toggle via click, sync with localStorage)
  const [isCircleArt, setIsCircleArt] = useState(() => {
    try {
      const stored = localStorage.getItem('ksync_circle_art');
      if (stored !== null) return stored === 'true';
    } catch (_) {}
    return true;
  });

  useEffect(() => {
    const handleStorageChange = (e) => {
      if (e.key === 'ksync_circle_art') {
        setIsCircleArt(e.newValue === 'true');
      }
    };
    const handleCustomToggle = (e) => {
      if (e.detail && typeof e.detail.isCircle === 'boolean') {
        setIsCircleArt(e.detail.isCircle);
      }
    };
    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('ksync:circle-art-toggle', handleCustomToggle);
    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('ksync:circle-art-toggle', handleCustomToggle);
    };
  }, []);

  const toggleCircleArt = () => {
    const next = !isCircleArt;
    setIsCircleArt(next);
    try {
      localStorage.setItem('ksync_circle_art', String(next));
      window.dispatchEvent(new CustomEvent('ksync:circle-art-toggle', { detail: { isCircle: next } }));
    } catch (_) {}
  };

  // Right-hand time toggle (elapsed vs remaining) with persistence
  const [showRemaining, setShowRemaining] = useState(() => {
    try {
      return localStorage.getItem('ksync_show_remaining') === 'true';
    } catch (_) {
      return false;
    }
  });

  const toggleRemaining = () => {
    const next = !showRemaining;
    setShowRemaining(next);
    try {
      localStorage.setItem('ksync_show_remaining', String(next));
    } catch (_) {}
  };

  // Progress hover state & tooltip
  const [hoverTime, setHoverTime] = useState(null);
  const [hoverPercent, setHoverPercent] = useState(0);
  const [isHoveringSeek, setIsHoveringSeek] = useState(false);

  // Dynamic Song BPM tracking for audio visualizer pulse
  const [trackBpm, setTrackBpm] = useState(120);
  useEffect(() => {
    if (!track) {
      setTrackBpm(120);
      return;
    }
    if (typeof track.tempo === 'number' && track.tempo > 40) {
      setTrackBpm(Math.round(track.tempo));
      return;
    }
    if (typeof track.bpm === 'number' && track.bpm > 40) {
      setTrackBpm(Math.round(track.bpm));
      return;
    }

    let hash = 0;
    const str = `${track.title || ''} ${track.artist || ''}`;
    for (let i = 0; i < str.length; i++) {
      hash = (hash << 5) - hash + str.charCodeAt(i);
      hash |= 0;
    }
    setTrackBpm(95 + (Math.abs(hash) % 45));
  }, [track?.id, track?.title, track?.artist, track?.tempo, track?.bpm]);

  // Synchronized reset on track change (disabling backward sweep transition)
  const lastTrackIdRef = useRef(track?.id || track?.title);
  const [skipTransition, setSkipTransition] = useState(false);

  useEffect(() => {
    const currentId = track?.id || track?.title;
    if (currentId && currentId !== lastTrackIdRef.current) {
      lastTrackIdRef.current = currentId;
      setSkipTransition(true);
      const timer = setTimeout(() => setSkipTransition(false), 50);
      return () => clearTimeout(timer);
    }
  }, [track?.id, track?.title]);

  const formatTime = (seconds) => {
    if (!seconds || isNaN(seconds)) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const handleProgressClick = (e) => {
    if (track?.canSeek === false || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const clickX = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const percentage = clickX / rect.width;
    const newProgress = percentage * duration;
    if (onProgressChange) onProgressChange(newProgress);
  };

  const handleSeekMouseMove = (e) => {
    if (!duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const clickX = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const pct = (clickX / rect.width) * 100;
    setHoverPercent(pct);
    setHoverTime((clickX / rect.width) * duration);
  };


  const seekTrackRef = useRef(null);
  const [isSeekDragging, setIsSeekDragging] = useState(false);

  const handleSeekPointerDown = (e) => {
    if (track?.canSeek === false || !duration || !onProgressChange) return;
    e.stopPropagation();
    e.preventDefault();
    setIsSeekDragging(true);

    const calcSeek = (clientX) => {
      if (!seekTrackRef.current) return progress;
      const rect = seekTrackRef.current.getBoundingClientRect();
      if (!rect || rect.width <= 0) return progress;
      const clickX = Math.max(0, Math.min(clientX - rect.left, rect.width));
      const pct = (clickX / rect.width) * 100;
      setHoverPercent(pct);
      setHoverTime((clickX / rect.width) * duration);
      return (clickX / rect.width) * duration;
    };

    onProgressChange(calcSeek(e.clientX));

    const onPointerMove = (me) => {
      onProgressChange(calcSeek(me.clientX));
    };
    const onPointerUp = () => {
      setIsSeekDragging(false);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const progressPercent = duration > 0 ? Math.max(0, Math.min(100, (progress / duration) * 100)) : 0;
  const remaining = Math.max(0, (duration || 0) - (progress || 0));

  const cycleRepeat = () => {
    if (!onRepeat) return;
    if (repeatState === 'off') onRepeat('context');
    else if (repeatState === 'context') onRepeat('track');
    else onRepeat('off');
  };

  const deviceList = Array.isArray(devices) ? devices : [];
  const currentDevice = deviceList.find((d) => d.isDefault || d.id === currentDeviceId) || deviceList[0];

  const getAudioDeviceIcon = (type) => {
    switch ((type || '').toLowerCase()) {
      case 'headphones':
        return Headphones;
      case 'bluetooth':
        return Bluetooth;
      case 'tv':
        return Tv;
      case 'speaker':
        return Speaker;
      default:
        return Monitor;
    }
  };
  const ActiveDeviceIcon = getAudioDeviceIcon(currentDevice?.type);

  return (
    <div className="now-playing-compact">
      <div
        className={`art-wrapper ${isCircleArt ? 'circle-rotating-art' : ''} ${isPlaying ? 'is-playing' : 'is-paused'}`}
        onClick={toggleCircleArt}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleCircleArt();
          }
        }}
        role="button"
        tabIndex={0}
        aria-label={isCircleArt ? "Switch to standard album art" : "Switch to rotating circular vinyl art"}
      >
        {/* Dynamic Circular Audio Spectrum Visualizer (on rotating circular vinyl) */}
        {isCircleArt && (
          <CircularAudioVisualizer
            isPlaying={isPlaying}
            progress={progress}
            bpm={trackBpm}
            discRadius={Math.round((theming.artSize ?? 110) / 2)}
            size={Math.max(180, Math.round((theming.artSize ?? 110) * 1.6))}
          />
        )}
        {/* Propagating Harmonic Wave Ripples */}
        {isCircleArt ? (
          <div className={`compact-circle-waves ${isPlaying ? 'is-playing' : 'is-paused'}`} aria-hidden="true">
            <div className="compact-wave-ripple ripple-1" />
            <div className="compact-wave-ripple ripple-2" />
          </div>
        ) : (
          <div className={`compact-square-waves ${isPlaying ? 'is-playing' : 'is-paused'}`} aria-hidden="true">
            <div className="compact-square-ripple ripple-1" />
            <div className="compact-square-ripple ripple-2" />
          </div>
        )}
        <div className="art-ambient-tint" />
        <div className="art-disc-inner">
          {prevArt && (
            <img
              src={prevArt}
              alt="Previous Album Art"
              className="art-img art-img-prev"
            />
          )}
          <img
            src={currentArt}
            alt="Album Art"
            className={`art-img art-img-current ${isCrossfading ? 'art-crossfade-in' : ''}`}
            onError={(e) => {
              e.target.src = FALLBACK_ARTWORK;
            }}
          />
        </div>
        {isCircleArt && (
          <div className="art-vinyl-spindle">
            <div className="art-vinyl-spindle-dot" />
          </div>
        )}
      </div>

      <div className="track-meta">
        <div className="meta-header">
          <div className="track-text">
            <MarqueeText
              text={track?.title || 'No track playing'}
              className="track-title"
              speed={32}
              gap={36}
            />
            <MarqueeText
              text={track?.artist || 'Play music on Spotify, YT Music, or any player'}
              className="track-artist"
              speed={26}
              gap={30}
            />
          </div>

          <div className="quick-actions">
            {/* Heart / Like Button */}
            <button
              type="button"
              className={`icon-mini-btn ${isLiked ? 'active-like' : ''}`}
              onClick={handleToggleLike}
              aria-label={isLiked ? "Remove from Favorites" : "Save to Favorites"}
            >
              <Heart 
                size={16} 
                fill={isLiked ? "var(--accent)" : "none"} 
                color={isLiked ? "var(--accent)" : "currentColor"} 
              />
            </button>

            {/* Windows Audio Output Device Picker */}
            {deviceList.length > 0 && (
              <div className="device-menu-wrap" ref={deviceMenuRef}>
                <button
                  type="button"
                  className="icon-mini-btn"
                  onClick={() => setShowDevices(!showDevices)}
                  aria-label="Audio Output Devices"
                >
                  <ActiveDeviceIcon size={16} />
                </button>
                {showDevices && (
                  <ul className="device-dropdown audio-device-dropdown">
                    <li className="device-dropdown-header">Windows Audio Output</li>
                    {deviceList.map((d) => {
                      const isCur = !!(d.isDefault || d.id === currentDeviceId);
                      const DevIcon = getAudioDeviceIcon(d.type);
                      return (
                        <li key={d.id}>
                          <button
                            type="button"
                            className={isCur ? 'active' : ''}
                            onClick={() => {
                              if (onDeviceChange) onDeviceChange(d.id);
                              setShowDevices(false);
                            }}
                          >
                            <DevIcon size={13} className="device-item-icon" />
                            <span className="device-item-name">{d.name}</span>
                            {isCur && <Check size={12} className="device-item-check" />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            {/* Per-App WASAPI Volume Control */}
            <div
              className="volume-compact-wrap relative flex items-center"
              onMouseEnter={handleSpotifyEnter}
              onMouseLeave={handleSpotifyLeave}
            >
              <button
                type="button"
                className={`icon-mini-btn ${isMutedOrZero ? 'muted text-white/40' : ''}`}
                onClick={toggleMute}
                onWheel={handleWheelVolume}
                aria-label={isMutedOrZero ? `Unmute ${platformMeta.displayName}` : `Mute ${platformMeta.displayName}`}
              >
                {isMutedOrZero ? (
                  <VolumeX size={16} />
                ) : localVolume < 50 ? (
                  <Volume1 size={16} color="var(--accent,#1db954)" />
                ) : (
                  <Volume2 size={16} color="var(--accent,#1db954)" />
                )}
              </button>

              <div
                ref={spotifyTrackRef}
                className={`volume-slider-bar ${showSpotifyVolume ? 'expanded' : ''}`}
                onPointerDown={handleSpotifyPointerDown}
                onWheel={handleWheelVolume}
                onKeyDown={handleVolumeKeyDown}
                tabIndex={0}
                role="slider"
                aria-label={`${platformMeta.displayName} volume slider`}
                aria-valuenow={localVolume}
                aria-valuemin="0"
                aria-valuemax="100"
              >
                <div className="vol-track">
                  <div className="vol-fill bg-[var(--accent,#1db954)]" style={{ width: `${localVolume}%` }} />
                  <div className="vol-thumb" style={{ left: `${localVolume}%` }} />
                </div>
                {showSpotifyVolume && (
                  <div 
                    className="volume-hover-tooltip absolute -top-6 -translate-x-1/2 bg-[rgba(10,12,18,0.95)] text-white font-mono text-[10px] px-1.5 py-0.5 rounded border border-white/20 pointer-events-none z-30 shadow-lg whitespace-nowrap"
                    style={{ left: `${localVolume}%` }}
                  >
                    {localVolume}%
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Player Controls Row matching seekbar width */}
        <div className="controls-row">
          <button
            type="button"
            className={`btn-ctrl-sub ${canShuffle && shuffleState ? 'active' : ''}`}
            disabled={!canShuffle}
            style={!canShuffle ? { opacity: 0.32, cursor: 'not-allowed' } : undefined}
            aria-label={!canShuffle ? `Shuffle not supported by ${platformMeta.displayName}` : (shuffleState ? 'Disable Shuffle' : 'Enable Shuffle')}
            onClick={() => canShuffle && onShuffle && onShuffle(!shuffleState)}
          >
            <Shuffle size={17} />
          </button>
          
          <button
            type="button"
            className="btn-ctrl-sub"
            aria-label="Previous track"
            onClick={() => onSkip && onSkip('previous')}
          >
            <SkipBack size={19} />
          </button>
          
          <button
            type="button"
            className="btn-play-pause"
            aria-label={isPlaying ? 'Pause' : 'Play'}
            onClick={onPlayPause}
          >
            {isPlaying ? (
              <Pause size={18} fill="#09090B" color="#09090B" />
            ) : (
              <Play size={18} fill="#09090B" color="#09090B" />
            )}
          </button>
          
          <button
            type="button"
            className="btn-ctrl-sub"
            aria-label="Next track"
            onClick={() => onSkip && onSkip('next')}
          >
            <SkipForward size={19} />
          </button>
          
          <button
            type="button"
            className={`btn-ctrl-sub ${canRepeat && repeatState !== 'off' ? 'active' : ''}`}
            disabled={!canRepeat}
            style={!canRepeat ? { opacity: 0.32, cursor: 'not-allowed' } : undefined}
            aria-label={!canRepeat ? `Repeat not supported by ${platformMeta.displayName}` : `Repeat: ${repeatState}`}
            onClick={() => canRepeat && cycleRepeat()}
          >
            {canRepeat && repeatState === 'track' ? <Repeat1 size={17} /> : <Repeat size={17} />}
          </button>
        </div>

        {/* Dynamic Audio Wave Progress Bar */}
        <div className="seekbar-row flex items-center gap-2.5 w-full select-none">
          <span className="time-lbl shrink-0 font-mono text-[11px] tabular-nums text-white/50 w-8 text-left select-none">
            {formatTime(progress)}
          </span>
          <div
            ref={seekTrackRef}
            className={`seekbar-track wave-seekbar-track relative flex-1 h-[14px] bg-transparent cursor-pointer select-none flex items-center group/seek ${(isHoveringSeek || isSeekDragging) ? 'hovered' : ''}`}
            onPointerDown={handleSeekPointerDown}
            onMouseEnter={() => setIsHoveringSeek(true)}
            onMouseLeave={() => setIsHoveringSeek(false)}
            onMouseMove={handleSeekMouseMove}
            style={{ cursor: track?.canSeek === false ? 'default' : 'pointer' }}
          >
            {(isHoveringSeek || isSeekDragging) && hoverTime !== null && (
              <div 
                className="seekbar-hover-tooltip absolute -top-7 -translate-x-1/2 bg-[rgba(10,12,18,0.95)] text-white font-mono text-[10.5px] px-2 py-0.5 rounded-md border border-white/20 pointer-events-none z-30 shadow-xl" 
                style={{ left: `${hoverPercent}%` }}
              >
                {formatTime(hoverTime)}
              </div>
            )}
            
            {/* Dynamic Animated Wave Bars */}
            <div className={`wave-bars-container ${isPlaying ? 'is-playing' : 'is-paused'}`}>
              {WAVE_BARS.map((baseHeight, idx) => {
                const barPct = (idx / (WAVE_BARS.length - 1)) * 100;
                const isPlayed = barPct <= progressPercent;
                const isHovered = (isHoveringSeek || isSeekDragging) && barPct <= hoverPercent;

                return (
                  <span
                    key={idx}
                    className={`wave-bar ${isPlayed ? 'played' : 'unplayed'} ${isHovered ? 'hover-fill' : ''}`}
                    style={{
                      '--bar-base-h': `${baseHeight}%`,
                      '--bar-delay': `${(idx % 8) * -0.12}s`,
                    }}
                  />
                );
              })}
            </div>

            {/* Flat Solid Progress Bar on Pause */}
            <div className={`flat-progress-container ${!isPlaying ? 'active' : ''}`}>
              <div
                className={`flat-progress-fill ${skipTransition ? 'no-transition' : ''}`}
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            {/* Draggable Circular White Thumb Knob on Hover */}
            <div 
              className={`seekbar-thumb wave-thumb absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-2.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9),0_0_10px_var(--accent,#1db954)] transition-opacity duration-150 pointer-events-none z-10 ${(isHoveringSeek || isSeekDragging) ? 'opacity-100 scale-110' : 'opacity-0'}`} 
              style={{ left: `${progressPercent}%` }} 
            />
          </div>
          <button
            type="button"
            className="time-lbl time-lbl-btn shrink-0 font-mono text-[11px] tabular-nums text-white/50 hover:text-white transition-colors cursor-pointer border-none bg-transparent p-0 w-9 text-right select-none"
            onClick={toggleRemaining}
            aria-label={showRemaining ? "Switch to total duration" : "Switch to remaining time"}
          >
            {showRemaining ? `-${formatTime(remaining)}` : formatTime(duration)}
          </button>
        </div>
      </div>
    </div>
  );
};

export default NowPlaying;
