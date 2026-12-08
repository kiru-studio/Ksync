import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Heart,
  Volume1,
  Volume2,
  VolumeX,
  Monitor,
  Headphones,
  Speaker,
  Tv,
  Bluetooth,
  Check,
  Music,
  Sparkles,
  Search,
  X,
} from 'lucide-react';
import MarqueeText from './MarqueeText';
import MediaService from '../services/SpotifyService';
import CircularAudioVisualizer from './CircularAudioVisualizer';
import {
  getPlatformMeta,
  DEFAULT_ALBUM_ART,
  isTrackMatch,
  formatTrackDuration,
  resolveTrackPlatform,
  shouldOfferBridgePrompt,
  isTrackDirectlyPlayable,
} from '../utils/platforms';

const WAVE_BARS = [
  30, 42, 60, 80, 50, 38, 70, 95, 82, 58, 44, 76, 92, 100, 72, 48, 64, 88, 96,
  78, 54, 40, 62, 82, 92, 74, 52, 66, 84, 98, 68, 46, 58, 48, 36, 26,
];


function formatTime(seconds) {
  if (isNaN(seconds) || seconds === null || seconds === undefined) return '0:00';
  const totalSec = Math.max(0, Math.floor(seconds));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function SidebarDock({
  currentTrack,
  isPlaying = false,
  progress = 0,
  duration = 0,
  volume = 50,
  systemVolume = 50,
  systemMuted = false,
  shuffleState = false,
  repeatState = 'off',
  devices = [],
  currentDeviceId = null,
  lyrics = [],
  currentLyricIndex = -1,
  queue = null,
  favorites = [],
  bridgeStatus = null,
  onPlayPause,
  onSkip,
  onVolumeChange,
  onSystemVolumeChange,
  onSystemMuteToggle,
  onProgressChange,
  onShuffle,
  onRepeat,
  onDeviceChange,
  onSeek,
  onPlayTrack,
  onToggleFavorite,
  onHideDock,
  onSetupBridge,
}) {
  // Global System Volume state (matching top dock lyrics-volume-pill)
  const [displaySysVolume, setDisplaySysVolume] = useState(() => {
    if (typeof systemVolume === 'number') return systemVolume;
    try {
      const saved = localStorage.getItem('ksync_last_system_volume');
      if (saved !== null && !isNaN(Number(saved))) return Number(saved);
    } catch (_) {}
    return 50;
  });
  const [prevSysVolume, setPrevSysVolume] = useState(() => {
    if (typeof systemVolume === 'number') return systemVolume;
    try {
      const saved = localStorage.getItem('ksync_last_system_volume');
      if (saved !== null && !isNaN(Number(saved))) return Number(saved);
    } catch (_) {}
    return 50;
  });
  const [isSysMuted, setIsSysMuted] = useState(systemMuted || false);
  const [isHoveringGlobalVol, setIsHoveringGlobalVol] = useState(false);
  const [isGlobalDragging, setIsGlobalDragging] = useState(false);
  const [isGlobalInteracting, setIsGlobalInteracting] = useState(false);

  const globalDraggingRef = useRef(false);
  const globalInteractingRef = useRef(false);
  const globalVolTrackRef = useRef(null);
  const sysThrottleTimerRef = useRef(null);
  const globalInteractionTimerRef = useRef(null);
  const globalRafId = useRef(null);
  const latestSysVolRef = useRef(systemVolume ?? 50);

  // Spotify In-App Volume state & handlers
  const [localSpotifyVolume, setLocalSpotifyVolume] = useState(() => {
    if (typeof volume === 'number' && volume >= 0) return volume;
    try {
      const saved = localStorage.getItem('ksync_last_volume');
      if (saved !== null && !isNaN(Number(saved))) return Number(saved);
    } catch (_) {}
    return 50;
  });
  const [prevSpotifyVolume, setPrevSpotifyVolume] = useState(() => {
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
  const spotifyThrottleTimerRef = useRef(null);
  const pendingSpotifyVolRef = useRef(null);
  const activeSpotifyDragCleanupRef = useRef(null);

  // Sync external volume prop only when not actively interacting
  useEffect(() => {
    if (!isSpotifyDraggingRef.current && Date.now() - lastSpotifyInteractionRef.current >= 2000 && typeof volume === 'number') {
      setLocalSpotifyVolume(volume);
    }
  }, [volume]);

  useEffect(() => {
    return () => {
      if (spotifyThrottleTimerRef.current) clearTimeout(spotifyThrottleTimerRef.current);
      if (activeSpotifyDragCleanupRef.current) activeSpotifyDragCleanupRef.current();
    };
  }, []);

  const dispatchSpotifyVolume = useCallback((newVol, immediate = false) => {
    const clamped = Math.max(0, Math.min(100, Math.round(newVol)));
    lastSpotifyInteractionRef.current = Date.now();
    pendingSpotifyVolRef.current = clamped;
    setLocalSpotifyVolume(clamped);
    try {
      localStorage.setItem('ksync_last_volume', String(clamped));
    } catch (_) {}

    if (immediate) {
      if (spotifyThrottleTimerRef.current) {
        clearTimeout(spotifyThrottleTimerRef.current);
        spotifyThrottleTimerRef.current = null;
      }
      if (onVolumeChange) onVolumeChange(clamped);
      return;
    }

    if (!spotifyThrottleTimerRef.current) {
      spotifyThrottleTimerRef.current = setTimeout(() => {
        spotifyThrottleTimerRef.current = null;
        if (onVolumeChange && pendingSpotifyVolRef.current !== null) {
          onVolumeChange(pendingSpotifyVolRef.current);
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
      if (!spotifyTrackRef.current) return localSpotifyVolume;
      const rect = spotifyTrackRef.current.getBoundingClientRect();
      if (!rect || rect.width <= 0) return localSpotifyVolume;
      const clickX = Math.max(0, Math.min(clientX - rect.left, rect.width));
      return Math.round((clickX / rect.width) * 100);
    };

    const newVol = calcVol(e.clientX);
    dispatchSpotifyVolume(newVol, true);

    const onPointerMove = (me) => {
      dispatchSpotifyVolume(calcVol(me.clientX), false);
    };

    const cleanupDrag = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      activeSpotifyDragCleanupRef.current = null;
    };

    const onPointerUp = (ue) => {
      setIsSpotifyDragging(false);
      isSpotifyDraggingRef.current = false;
      lastSpotifyInteractionRef.current = Date.now();
      dispatchSpotifyVolume(calcVol(ue.clientX), true);
      if (!isSpotifyHoveredRef.current && document.activeElement && spotifyTrackRef.current?.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      cleanupDrag();
    };

    if (activeSpotifyDragCleanupRef.current) activeSpotifyDragCleanupRef.current();
    activeSpotifyDragCleanupRef.current = cleanupDrag;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const handleWheelSpotifyVolume = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? 4 : -4;
    const base = typeof localSpotifyVolume === 'number' ? localSpotifyVolume : 50;
    dispatchSpotifyVolume(base + delta, true);
  };

  const handleSpotifyKeyDown = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const base = typeof localSpotifyVolume === 'number' ? localSpotifyVolume : 50;
      dispatchSpotifyVolume(Math.min(100, base + 5), true);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const base = typeof localSpotifyVolume === 'number' ? localSpotifyVolume : 50;
      dispatchSpotifyVolume(Math.max(0, base - 5), true);
    }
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

  const toggleSpotifyMute = (e) => {
    e.stopPropagation();
    if (localSpotifyVolume > 0) {
      setPrevSpotifyVolume(localSpotifyVolume);
      dispatchSpotifyVolume(0, true);
    } else {
      dispatchSpotifyVolume(prevSpotifyVolume > 0 ? prevSpotifyVolume : 50, true);
    }
  };

  const showSidebarSpotifyVol = isSpotifyHovered || isSpotifyDragging;
  const isSpotifyMutedOrZero = localSpotifyVolume === 0;

  // Circle rotating artwork state (toggle via click, sync with localStorage and top dock)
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

  const [showDevices, setShowDevices] = useState(false);
  const [showRemaining, setShowRemaining] = useState(false);
  const [isLiked, setIsLiked] = useState(false);
  const [trackBpm, setTrackBpm] = useState(120);
  const [queueTab, setQueueTab] = useState('queue'); // 'queue' | 'favorites'
  const [favQuery, setFavQuery] = useState('');
  const [isFavSearchFocused, setIsFavSearchFocused] = useState(false);
  const deviceMenuRef = useRef(null);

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

  // Dynamic Song BPM tracking (from track metadata, timed lyrics cadence, or deterministic hash)
  useEffect(() => {
    if (!currentTrack) {
      setTrackBpm(120);
      return;
    }

    // 1. Direct track properties if already populated
    if (typeof currentTrack.tempo === 'number' && currentTrack.tempo > 40) {
      setTrackBpm(Math.round(currentTrack.tempo));
      return;
    }
    if (typeof currentTrack.bpm === 'number' && currentTrack.bpm > 40) {
      setTrackBpm(Math.round(currentTrack.bpm));
      return;
    }

    // 2. Estimate rhythm cadence from synchronized lyrics timestamps
    if (Array.isArray(lyrics) && lyrics.length >= 4) {
      const intervals = [];
      for (let i = 0; i < lyrics.length - 1; i++) {
        const dt = (lyrics[i + 1]?.startTime || 0) - (lyrics[i]?.startTime || 0);
        if (dt >= 1.5 && dt <= 10) intervals.push(dt);
      }
      if (intervals.length >= 3) {
        intervals.sort((a, b) => a - b);
        const median = intervals[Math.floor(intervals.length / 2)];
        let calculated = Math.round((8 / median) * 60);
        while (calculated < 75) calculated *= 2;
        while (calculated > 175) calculated /= 2;
        setTrackBpm(Math.round(calculated));
        return;
      }
    }

    // 3. Deterministic fallback seeded by track title and artist
    let hash = 0;
    const str = `${currentTrack.title || ''} ${currentTrack.artist || ''}`;
    for (let i = 0; i < str.length; i++) {
      hash = (hash << 5) - hash + str.charCodeAt(i);
      hash |= 0;
    }
    setTrackBpm(95 + (Math.abs(hash) % 45));
  }, [currentTrack?.id, currentTrack?.title, currentTrack?.artist, currentTrack?.tempo, currentTrack?.bpm, lyrics?.length]);

  const deviceList = useMemo(() => (Array.isArray(devices) ? devices : []), [devices]);
  const currentDevice = useMemo(
    () => deviceList.find((d) => d.isDefault || d.id === currentDeviceId) || deviceList[0],
    [deviceList, currentDeviceId]
  );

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

  // Queue hover drawer state
  const [isQueueHovered, setIsQueueHovered] = useState(false);
  const queueLeaveTimerRef = useRef(null);

  // Seekbar hover state
  const [isHoveringSeek, setIsHoveringSeek] = useState(false);
  const [hoverPercent, setHoverPercent] = useState(0);
  const [hoverTime, setHoverTime] = useState(null);

  // Lyrics auto-centering refs
  const lyricsScrollerRef = useRef(null);
  const activeLyricRef = useRef(null);

  // Sync external System volume changes
  useEffect(() => {
    if (!globalDraggingRef.current && !globalInteractingRef.current && typeof systemVolume === 'number') {
      setDisplaySysVolume(systemVolume);
      latestSysVolRef.current = systemVolume;
    }
  }, [systemVolume]);

  useEffect(() => {
    setIsSysMuted(!!systemMuted);
  }, [systemMuted]);

  useEffect(() => {
    return () => {
      if (globalRafId.current) cancelAnimationFrame(globalRafId.current);
      if (sysThrottleTimerRef.current) clearTimeout(sysThrottleTimerRef.current);
      if (globalInteractionTimerRef.current) clearTimeout(globalInteractionTimerRef.current);
      if (queueLeaveTimerRef.current) clearTimeout(queueLeaveTimerRef.current);
    };
  }, []);

  const triggerGlobalVolInteraction = useCallback(() => {
    setIsGlobalInteracting(true);
    globalInteractingRef.current = true;
    if (globalInteractionTimerRef.current) clearTimeout(globalInteractionTimerRef.current);
    globalInteractionTimerRef.current = setTimeout(() => {
      setIsGlobalInteracting(false);
      globalInteractingRef.current = false;
    }, 600);
  }, []);

  // Dispatch Global System Volume
  const dispatchSysVolumeChange = useCallback((newVol, immediate = false) => {
    const clamped = Math.max(0, Math.min(100, Math.round(newVol)));
    setDisplaySysVolume(clamped);
    latestSysVolRef.current = clamped;

    if (clamped > 0 && isSysMuted) {
      setIsSysMuted(false);
      if (onSystemMuteToggle) onSystemMuteToggle(false);
    }

    if (sysThrottleTimerRef.current) {
      clearTimeout(sysThrottleTimerRef.current);
      sysThrottleTimerRef.current = null;
    }

    if (immediate) {
      if (onSystemVolumeChange) onSystemVolumeChange(clamped);
      return;
    }

    sysThrottleTimerRef.current = setTimeout(() => {
      sysThrottleTimerRef.current = null;
      if (onSystemVolumeChange) onSystemVolumeChange(latestSysVolRef.current);
    }, 50);
  }, [isSysMuted, onSystemMuteToggle, onSystemVolumeChange]);

  const calcGlobalVolFromEvent = useCallback((e) => {
    if (!globalVolTrackRef.current) return displaySysVolume;
    const rect = globalVolTrackRef.current.getBoundingClientRect();
    if (!rect || rect.width <= 0) return displaySysVolume;
    const clickX = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const percentage = clickX / rect.width;
    return Math.round(percentage * 100);
  }, [displaySysVolume]);

  const handleGlobalPointerDown = (e) => {
    e.stopPropagation();
    e.preventDefault();
    globalDraggingRef.current = true;
    setIsGlobalDragging(true);

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (_) {}

    const newVol = calcGlobalVolFromEvent(e);
    dispatchSysVolumeChange(newVol, true);
  };

  const handleGlobalPointerMove = (e) => {
    if (!globalDraggingRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    const newVol = calcGlobalVolFromEvent(e);
    setDisplaySysVolume(newVol);
    if (!globalRafId.current) {
      globalRafId.current = requestAnimationFrame(() => {
        globalRafId.current = null;
        dispatchSysVolumeChange(newVol, false);
      });
    }
  };

  const handleGlobalPointerUp = (e) => {
    if (!globalDraggingRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    if (globalRafId.current) {
      cancelAnimationFrame(globalRafId.current);
      globalRafId.current = null;
    }
    globalDraggingRef.current = false;
    setIsGlobalDragging(false);
    if (globalInteractionTimerRef.current) clearTimeout(globalInteractionTimerRef.current);
    setIsGlobalInteracting(false);
    globalInteractingRef.current = false;

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (_) {}

    const finalVol = calcGlobalVolFromEvent(e);
    dispatchSysVolumeChange(finalVol, true);
    if (document.activeElement && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  };

  const toggleSystemMute = (e) => {
    e.stopPropagation();
    if (isSysMuted || displaySysVolume === 0) {
      setIsSysMuted(false);
      if (onSystemMuteToggle) onSystemMuteToggle(false);
      const restore = prevSysVolume > 0 ? prevSysVolume : 50;
      dispatchSysVolumeChange(restore, true);
    } else {
      setIsSysMuted(true);
      if (onSystemMuteToggle) onSystemMuteToggle(true);
      setPrevSysVolume(displaySysVolume);
    }
  };

  const handleGlobalWheel = (e) => {
    e.stopPropagation();
    e.preventDefault();
    const delta = e.deltaY < 0 ? 5 : -5;
    const newVol = Math.max(0, Math.min(100, displaySysVolume + delta));
    dispatchSysVolumeChange(newVol, true);
  };

  const handleGlobalKeyDown = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const newVol = Math.min(100, displaySysVolume + 5);
      dispatchSysVolumeChange(newVol, true);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const newVol = Math.max(0, displaySysVolume - 5);
      dispatchSysVolumeChange(newVol, true);
    }
  };

  const isGlobalVolExpanded = isHoveringGlobalVol || isGlobalDragging || isGlobalInteracting;
  const isEffectiveSysMuted = isSysMuted || displaySysVolume === 0;
  const SysVolumeIcon = isEffectiveSysMuted ? VolumeX : displaySysVolume < 50 ? Volume1 : Volume2;

  // Synchronize Like / Heart status with persistent local Favorites IPC across all platforms
  useEffect(() => {
    let active = true;
    if (!currentTrack || !currentTrack.title) {
      setIsLiked(false);
      return;
    }

    const syncFavorite = () => {
      MediaService.isFavorite({
        title: currentTrack.title,
        artist: currentTrack.artist,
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
  }, [currentTrack?.id, currentTrack?.title, currentTrack?.artist]);

  const handleToggleLike = async () => {
    if (!currentTrack || !currentTrack.title) return;
    const nextState = !isLiked;
    setIsLiked(nextState);

    const payload = {
      title: currentTrack.title,
      artist: currentTrack.artist,
      album: currentTrack.album,
      albumArt: currentTrack.albumArt,
      duration_ms: currentTrack.durationMs || currentTrack.duration_ms || (duration ? Math.round(duration * 1000) : 0),
      platform: currentTrack.platform,
      appName: currentTrack.appName,
      sourceUrl: currentTrack.sourceUrl || null,
    };

    try {
      const res = onToggleFavorite
        ? await onToggleFavorite(payload, nextState)
        : await MediaService.toggleFavorite(payload, nextState);
      if (res && typeof res.isFavorite === 'boolean') {
        setIsLiked(res.isFavorite);
      }
    } catch (err) {
      console.warn('[SidebarDock] Failed to toggle like:', err);
    }
  };

  // Queue & Favorites item resolution
  const queueItems = useMemo(() => {
    if (!queue) return [];
    if (Array.isArray(queue)) return queue;
    if (Array.isArray(queue.items)) return queue.items;
    return [];
  }, [queue]);

  const favList = useMemo(() => (Array.isArray(favorites) ? favorites : []), [favorites]);
  const filteredFavorites = useMemo(() => {
    const q = favQuery.trim().toLowerCase();
    if (!q) return favList;
    return favList.filter((f) => {
      const t = (f.title || '').toLowerCase();
      const a = (f.artist || '').toLowerCase();
      const al = (f.album || '').toLowerCase();
      return t.includes(q) || a.includes(q) || al.includes(q);
    });
  }, [favList, favQuery]);

  const currentIndexInQueue = useMemo(() => {
    if (!queueItems.length || !currentTrack) return -1;
    return queueItems.findIndex((t) => !!t.isCurrent || isTrackMatch(t, currentTrack));
  }, [queueItems, currentTrack]);

  const nextTrack = useMemo(() => {
    if (!queueItems.length) return null;
    if (currentIndexInQueue >= 0 && currentIndexInQueue + 1 < queueItems.length) {
      return queueItems[currentIndexInQueue + 1];
    }
    if (currentIndexInQueue === -1 && queueItems.length > 0) {
      return queueItems[0];
    }
    return null;
  }, [queueItems, currentIndexInQueue]);

  const [bridgePromptActive, setBridgePromptActive] = useState(false);
  const bridgePromptTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (bridgePromptTimerRef.current) clearTimeout(bridgePromptTimerRef.current);
    };
  }, []);

  const triggerBridgePrompt = useCallback(() => {
    setBridgePromptActive(true);
    if (bridgePromptTimerRef.current) clearTimeout(bridgePromptTimerRef.current);
    bridgePromptTimerRef.current = setTimeout(() => setBridgePromptActive(false), 2600);
  }, []);

  const handleQueueItemActivate = useCallback(
    async (itemRef, queueOffset, item, contextUri) => {
      if (!onPlayTrack) return;
      const res = await onPlayTrack(itemRef, queueOffset, item, contextUri);
      if (res?.needsBridge) {
        triggerBridgePrompt();
      }
    },
    [onPlayTrack, triggerBridgePrompt]
  );

  const activePlatform = resolveTrackPlatform(currentTrack, null);
  const offerBridgeBar = useMemo(() => {
    if (shouldOfferBridgePrompt(activePlatform, bridgeStatus)) return true;
    const list = queueTab === 'favorites' ? filteredFavorites : queueItems;
    return list.some((item) =>
      shouldOfferBridgePrompt(resolveTrackPlatform(item, currentTrack), bridgeStatus)
    );
  }, [activePlatform, bridgeStatus, queueTab, filteredFavorites, queueItems, currentTrack]);

  // Queue Drawer hover handling with hysteresis
  const handleQueueMouseEnter = () => {
    if (queueLeaveTimerRef.current) {
      clearTimeout(queueLeaveTimerRef.current);
      queueLeaveTimerRef.current = null;
    }
    setIsQueueHovered(true);
  };

  const handleQueueMouseLeave = () => {
    if (isFavSearchFocused) return;
    if (queueLeaveTimerRef.current) clearTimeout(queueLeaveTimerRef.current);
    queueLeaveTimerRef.current = setTimeout(() => {
      setIsQueueHovered(false);
    }, 180);
  };

  // Prepare display lines with instrumental intro if track starts after 2s
  const { displayLines, hasIntro } = useMemo(() => {
    if (!lyrics || lyrics.length === 0) return { displayLines: [], hasIntro: false };
    const firstStart = lyrics[0]?.startTime || 0;
    if (firstStart > 2) {
      return {
        displayLines: [
          { text: 'Instrumental Intro', startTime: 0, isIntro: true },
          ...lyrics,
        ],
        hasIntro: true,
      };
    }
    return { displayLines: lyrics, hasIntro: false };
  }, [lyrics]);

  // Compute active index
  const activeIndex = useMemo(() => {
    if (displayLines.length === 0) return 0;
    if (hasIntro) {
      return currentLyricIndex < 0 ? 0 : currentLyricIndex + 1;
    }
    return Math.max(0, currentLyricIndex);
  }, [currentLyricIndex, hasIntro, displayLines.length]);

  // Always compute exactly 5 windowed lines around activeIndex: [-2, -1, 0, 1, 2]
  const windowedLyrics = useMemo(() => {
    if (displayLines.length === 0) return [];
    return [-2, -1, 0, 1, 2].map((delta) => {
      const targetIdx = activeIndex + delta;
      if (targetIdx >= 0 && targetIdx < displayLines.length) {
        return {
          ...displayLines[targetIdx],
          delta,
          key: `line-${targetIdx}`,
          isEmpty: false,
        };
      }
      return {
        text: '',
        delta,
        key: `empty-${delta}-${targetIdx}`,
        isEmpty: true,
      };
    });
  }, [displayLines, activeIndex]);

  // Seekbar calculations
  const progressPercent = duration > 0 ? Math.min(100, Math.max(0, (progress / duration) * 100)) : 0;
  const remaining = duration > progress ? duration - progress : 0;

  const seekTrackRef = useRef(null);
  const [isSeekDragging, setIsSeekDragging] = useState(false);

  const handleSeekPointerDown = (e) => {
    if (currentTrack?.canSeek === false || !duration || !onProgressChange) return;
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

  const handleProgressClick = (e) => {
    if (!duration || duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const clickX = e.clientX - rect.left;
    const pct = Math.max(0, Math.min(1, clickX / rect.width));
    const newSec = pct * duration;
    if (onProgressChange) onProgressChange(newSec);
  };

  const handleSeekMouseMove = (e) => {
    if (!duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const x = e.clientX - rect.left;
    const pct = Math.max(0, Math.min(1, x / rect.width));
    setHoverPercent(pct * 100);
    setHoverTime(pct * duration);
  };

  const cycleRepeat = () => {
    if (!onRepeat) return;
    if (repeatState === 'off') onRepeat('context');
    else if (repeatState === 'context') onRepeat('track');
    else onRepeat('off');
  };

  const platformMeta = useMemo(
    () => getPlatformMeta(currentTrack?.platform, currentTrack?.appName),
    [currentTrack?.platform, currentTrack?.appName]
  );
  const canShuffle = !!currentTrack?.canShuffle;
  const canRepeat = !!currentTrack?.canRepeat;

  // Context Header Titles (matches mock: "Playing from Playlist" / "Avalin kural")
  const { contextSubText, contextMainText } = useMemo(() => {
    const raw =
      currentTrack?.contextTitle ||
      queue?.source ||
      queue?.rawSource ||
      queue?.meta?.source;

    if (raw && typeof raw === 'string') {
      const isPlaylist = /^playlist:\s*/i.test(raw);
      const isAlbum = /^album:\s*/i.test(raw);
      const isArtist = /^artist:\s*/i.test(raw);
      const clean = raw.replace(/^(playlist:\s*|album:\s*|artist:\s*)/i, '').trim();
      if (clean && clean !== 'Up Next' && clean !== 'Queue' && clean !== 'Recently Played') {
        if (isPlaylist) return { contextSubText: 'Playing from Playlist', contextMainText: clean };
        if (isAlbum) return { contextSubText: 'Playing from Album', contextMainText: clean };
        if (isArtist) return { contextSubText: 'Playing from Artist', contextMainText: clean };
        return { contextSubText: 'Playing from', contextMainText: clean };
      }
    }
    if (currentTrack?.album) {
      return { contextSubText: 'Playing from Album', contextMainText: currentTrack.album };
    }
    return { contextSubText: 'Playing from', contextMainText: platformMeta.displayName };
  }, [currentTrack?.contextTitle, queue?.source, queue?.rawSource, queue?.meta?.source, currentTrack?.album, platformMeta.displayName]);

  return (
    <div className="sidebar-dock-root">
      {/* 1. TOP HEADER: Centered Playing from Playlist / Album Context */}
      <div className="sidebar-top-bar">
        <div className="sidebar-context-group">
          <span className="sidebar-context-sub">{contextSubText}</span>
          <span className="sidebar-context-main">{contextMainText}</span>
        </div>
      </div>

      {/* 2. BIG ALBUM ARTWORK (Square / Rotating Circle Disc on Click) */}
      <div className="sidebar-art-container">
        {/* Dynamic Circular Audio Spectrum Visualizer (ONLY on rotating circular vinyl, NOT on square) */}
        {isCircleArt && (
          <CircularAudioVisualizer
            isPlaying={isPlaying}
            progress={progress}
            bpm={trackBpm}
            discRadius={122}
            size={308}
          />
        )}

        <div
          className={`sidebar-art-card ${isCircleArt ? 'circle-rotating-art' : ''} ${isPlaying ? 'is-playing' : 'is-paused'}`}
          onClick={toggleCircleArt}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleCircleArt();
            }
          }}
          role="button"
          tabIndex={0}
          aria-label={isCircleArt ? 'Switch to standard album art' : 'Switch to rotating circular vinyl art'}
        >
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
          <div className="sidebar-art-disc-inner">
            <img
              src={currentTrack?.albumArt || DEFAULT_ALBUM_ART}
              alt=""
              className="sidebar-art-image"
              onError={(e) => {
                e.currentTarget.src = DEFAULT_ALBUM_ART;
              }}
            />
          </div>
          {isCircleArt && (
            <div className="art-vinyl-spindle">
              <div className="art-vinyl-spindle-dot" />
            </div>
          )}
        </div>
      </div>

      {/* GLOBAL SYSTEM VOLUME CONTROL (Below Album Art) */}
      <div className="sidebar-global-vol-container">
        <div
          className={`sidebar-global-vol-pill ${isGlobalVolExpanded ? 'expanded' : ''}`}
          onMouseEnter={() => setIsHoveringGlobalVol(true)}
          onMouseLeave={() => {
            setIsHoveringGlobalVol(false);
            if (!globalDraggingRef.current) {
              setIsGlobalInteracting(false);
              globalInteractingRef.current = false;
              if (globalInteractionTimerRef.current) clearTimeout(globalInteractionTimerRef.current);
              if (document.activeElement && document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
              }
            }
          }}
          onWheel={(e) => {
            triggerGlobalVolInteraction();
            handleGlobalWheel(e);
          }}
        >
          <button
            type="button"
            className="sidebar-global-vol-btn"
            onClick={(e) => {
              triggerGlobalVolInteraction();
              toggleSystemMute(e);
            }}
            aria-label="Toggle system mute"
            tabIndex={isGlobalVolExpanded ? 0 : -1}
          >
            <SysVolumeIcon size={14} />
          </button>

          <div
            ref={globalVolTrackRef}
            className={`sidebar-global-vol-track ${isGlobalVolExpanded ? 'hovered' : ''} ${isGlobalDragging ? 'dragging' : ''}`}
            onPointerDown={(e) => {
              triggerGlobalVolInteraction();
              handleGlobalPointerDown(e);
            }}
            onPointerMove={handleGlobalPointerMove}
            onPointerUp={handleGlobalPointerUp}
            onPointerCancel={handleGlobalPointerUp}
            onKeyDown={(e) => {
              triggerGlobalVolInteraction();
              handleGlobalKeyDown(e);
            }}
            tabIndex={0}
            role="slider"
            aria-label="System volume slider"
            aria-valuenow={displaySysVolume}
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div className="sidebar-global-vol-fill" style={{ width: `${displaySysVolume}%` }} />
            <div className="sidebar-global-vol-thumb" style={{ left: `${displaySysVolume}%` }} />
          </div>

          <span className="sidebar-global-vol-label">
            {displaySysVolume}%
          </span>
        </div>
      </div>

      {/* 3. IN THE MIDDLE: 5-LINE SYNCHRONIZED LYRICS (B4 2, CURRENT, NEXT 2) */}
      <div className="sidebar-middle-lyrics-zone">
        {displayLines.length > 0 ? (
          <div className="sidebar-lyrics-scroller" ref={lyricsScrollerRef}>
            {windowedLyrics.map((item) => {
              if (item.isEmpty) {
                return (
                  <div key={item.key} className="sidebar-lyric-item lyric-empty" aria-hidden="true">
                    &nbsp;
                  </div>
                );
              }

              const isActive = item.delta === 0;
              const isNear = Math.abs(item.delta) === 1;
              const isSeekable = typeof item.startTime === 'number' && !item.isIntro && !!onSeek;

              let lineClass = 'lyric-far';
              if (isActive) lineClass = 'lyric-active';
              else if (isNear) lineClass = 'lyric-near';

              const textLen = (item.text || '').trim().length;
              let lengthClass = '';
              if (textLen >= 48) {
                lengthClass = 'is-very-long-lyric';
              } else if (textLen >= 28) {
                lengthClass = 'is-long-lyric';
              }

              return (
                <div
                  key={item.key}
                  className={`sidebar-lyric-item ${lineClass} ${lengthClass} ${isSeekable ? 'is-seekable' : ''}`}
                  onClick={() => {
                    if (isSeekable) onSeek(item.startTime);
                  }}
                  style={{
                    whiteSpace: 'normal',
                    wordBreak: 'break-word',
                    overflowWrap: 'anywhere',
                    flexShrink: 0,
                  }}
                >
                  {item.isIntro ? (
                    <div className="sidebar-interlude-pill">
                      <Music size={13} />
                      <span>Instrumental Intro</span>
                    </div>
                  ) : (
                    <span
                      className="lyric-content-text"
                      style={{
                        whiteSpace: 'normal',
                        textOverflow: 'clip',
                        wordBreak: 'break-word',
                        overflowWrap: 'anywhere',
                        display: 'block',
                        width: '100%',
                        maxWidth: '100%',
                      }}
                    >
                      {item.text}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="sidebar-ambient-card">
            <div className="sidebar-ambient-chip">
              <Sparkles size={11} />
              <span>{currentTrack?.title ? 'Synced Lyrics Unavailable • Pure Audio' : 'Ready for playback'}</span>
            </div>
            <div className={`sidebar-ambient-eq ${isPlaying ? 'playing' : ''}`}>
              {[25, 45, 75, 95, 70, 50, 85, 100, 65, 35, 55, 90, 80, 45, 30].map((h, i) => (
                <span
                  key={i}
                  className="sidebar-eq-bar"
                  style={{
                    '--eq-h': `${h}%`,
                    '--eq-delay': `${(i % 5) * -0.15}s`,
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 4. COMPACT PLAYBACK SECTION (Track Info + Centered Controls + Seekbar) */}
      <div className="sidebar-playback-section">
        {/* Track Title & Artist (Left) + Quick Actions (Heart, Device, Volume) (Right) */}
        <div className="sidebar-track-row">
          <div className="sidebar-track-info-col">
            <MarqueeText
              text={currentTrack?.title || 'No Track Playing'}
              className="sidebar-title-text"
              speed={26}
              gap={30}
            />
            <MarqueeText
              text={currentTrack?.artist || 'Play music on Spotify, YT Music, or any player'}
              className="sidebar-artist-text"
              speed={20}
              gap={24}
            />
          </div>

          <div className="sidebar-track-actions">
            {/* Heart / Like Button */}
            <button
              type="button"
              className={`sidebar-action-btn ${isLiked ? 'liked' : ''}`}
              onClick={handleToggleLike}
              aria-label={isLiked ? 'Remove from Favorites' : 'Save to Favorites'}
            >
              <Heart
                size={18}
                fill={isLiked ? 'var(--accent, #1db954)' : 'none'}
                color={isLiked ? 'var(--accent, #1db954)' : 'currentColor'}
              />
            </button>

            {/* Windows Audio Output Device Picker */}
            {deviceList.length > 0 && (
              <div className="sidebar-device-anchor" ref={deviceMenuRef}>
                <button
                  type="button"
                  className="sidebar-action-btn"
                  onClick={() => setShowDevices(!showDevices)}
                  aria-label="Audio Output Devices"
                >
                  <ActiveDeviceIcon size={18} />
                </button>
                {showDevices && (
                  <ul className="sidebar-device-dropdown audio-device-dropdown">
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
                            <DevIcon size={12} className="device-item-icon" />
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
              className="sidebar-volume-wrap relative flex items-center"
              onMouseEnter={() => {
                isSpotifyHoveredRef.current = true;
                setIsSpotifyHovered(true);
              }}
              onMouseLeave={handleSpotifyLeave}
            >
              <button
                type="button"
                className={`sidebar-action-btn ${isSpotifyMutedOrZero ? 'muted text-white/40' : ''}`}
                onClick={toggleSpotifyMute}
                onWheel={handleWheelSpotifyVolume}
                aria-label={isSpotifyMutedOrZero ? `Unmute ${platformMeta.displayName}` : `Mute ${platformMeta.displayName}`}
              >
                {isSpotifyMutedOrZero ? (
                  <VolumeX size={18} />
                ) : localSpotifyVolume < 50 ? (
                  <Volume1 size={18} color="var(--accent, #1db954)" />
                ) : (
                  <Volume2 size={18} color="var(--accent, #1db954)" />
                )}
              </button>

              <div
                ref={spotifyTrackRef}
                className={`sidebar-volume-slider ${showSidebarSpotifyVol ? 'expanded' : ''}`}
                onPointerDown={handleSpotifyPointerDown}
                onWheel={handleWheelSpotifyVolume}
                onKeyDown={handleSpotifyKeyDown}
                tabIndex={0}
                role="slider"
                aria-label={`${platformMeta.displayName} volume slider`}
                aria-valuenow={localSpotifyVolume}
                aria-valuemin="0"
                aria-valuemax="100"
              >
                <div className="sidebar-vol-track">
                  <div className="sidebar-vol-fill" style={{ width: `${localSpotifyVolume}%` }} />
                  <div className="sidebar-vol-thumb" style={{ left: `${localSpotifyVolume}%` }} />
                </div>
                {showSidebarSpotifyVol && (
                  <div
                    className="volume-hover-tooltip absolute -top-6 -translate-x-1/2 bg-[rgba(10,12,18,0.95)] text-white font-mono text-[10px] px-1.5 py-0.5 rounded border border-white/20 pointer-events-none z-30 shadow-lg whitespace-nowrap"
                    style={{ left: `${localSpotifyVolume}%` }}
                  >
                    {localSpotifyVolume}%
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 5. MEDIA CONTROLS (Shuffle, Prev, Big Circle Play IN EXACT CENTER, Next, Repeat) */}
        <div className="sidebar-controls-container">
          <button
            type="button"
            className={`sidebar-ctrl-btn ${canShuffle && shuffleState ? 'active' : ''}`}
            disabled={!canShuffle}
            style={!canShuffle ? { opacity: 0.32, cursor: 'not-allowed' } : undefined}
            onClick={() => canShuffle && onShuffle && onShuffle(!shuffleState)}
            aria-label={!canShuffle ? `Shuffle not supported by ${platformMeta.displayName}` : 'Shuffle'}
          >
            <Shuffle size={18} />
          </button>

          <button
            type="button"
            className="sidebar-ctrl-btn"
            onClick={() => onSkip && onSkip('previous')}
            aria-label="Previous"
          >
            <SkipBack size={22} fill="currentColor" />
          </button>

          {/* Large Circular Play/Pause Button - GUARANTEED DEAD CENTER (Item 3 of 5) */}
          <button
            type="button"
            className="sidebar-main-play-circle"
            onClick={onPlayPause}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? (
              <Pause size={22} fill="#000000" color="#000000" />
            ) : (
              <Play size={22} fill="#000000" color="#000000" style={{ marginLeft: '2px' }} />
            )}
          </button>

          <button
            type="button"
            className="sidebar-ctrl-btn"
            onClick={() => onSkip && onSkip('next')}
            aria-label="Next"
          >
            <SkipForward size={22} fill="currentColor" />
          </button>

          <button
            type="button"
            className={`sidebar-ctrl-btn ${canRepeat && repeatState !== 'off' ? 'active' : ''}`}
            disabled={!canRepeat}
            style={!canRepeat ? { opacity: 0.32, cursor: 'not-allowed' } : undefined}
            onClick={() => canRepeat && cycleRepeat()}
            aria-label={!canRepeat ? `Repeat not supported by ${platformMeta.displayName}` : `Repeat: ${repeatState}`}
          >
            {canRepeat && repeatState === 'track' ? <Repeat1 size={18} /> : <Repeat size={18} />}
          </button>
        </div>

        {/* 6. SEEKBAR ROW: Dynamic Audio Wave Progress Bar */}
        <div className="sidebar-seekbar-row flex items-center gap-2.5 w-full select-none">
          <span className="sidebar-time-val shrink-0 font-mono text-[11px] tabular-nums text-white/50 w-8 text-left select-none">
            {formatTime(progress)}
          </span>
          <div
            ref={seekTrackRef}
            className={`wave-seekbar-track relative flex-1 h-[14px] bg-transparent cursor-pointer select-none flex items-center group/seek ${(isHoveringSeek || isSeekDragging) ? 'hovered' : ''}`}
            onClick={handleProgressClick}
            onPointerDown={handleSeekPointerDown}
            onMouseEnter={() => setIsHoveringSeek(true)}
            onMouseLeave={() => setIsHoveringSeek(false)}
            onMouseMove={handleSeekMouseMove}
            style={{ cursor: currentTrack?.canSeek === false ? 'default' : 'pointer' }}
          >
            {(isHoveringSeek || isSeekDragging) && hoverTime !== null && (
              <div className="sidebar-seek-tooltip absolute -top-7 -translate-x-1/2 bg-[rgba(10,12,18,0.95)] text-white font-mono text-[10.5px] px-2 py-0.5 rounded-md border border-white/20 pointer-events-none z-30 shadow-xl" style={{ left: `${hoverPercent}%` }}>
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
                className="flat-progress-fill"
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            {/* Draggable Circular White Thumb Knob on Hover */}
            <div
              className={`wave-thumb absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-2.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9),0_0_10px_var(--accent,#1db954)] transition-opacity duration-150 pointer-events-none z-10 ${(isHoveringSeek || isSeekDragging) ? 'opacity-100 scale-110' : 'opacity-0'}`}
              style={{ left: `${progressPercent}%` }}
            />
          </div>
          <span
            className="sidebar-time-val time-toggle-btn shrink-0 font-mono text-[11px] tabular-nums text-white/50 hover:text-white transition-colors cursor-pointer border-none bg-transparent p-0 w-9 text-right select-none"
            onClick={() => setShowRemaining(!showRemaining)}
            aria-label={showRemaining ? 'Show total duration' : 'Show remaining time'}
          >
            {showRemaining ? `-${formatTime(remaining)}` : formatTime(duration)}
          </span>
        </div>
      </div>

      {/* 7. BELOW SPACE: SHOW NEXT SONG (Hover to expand queue) */}
      <div
        className={`sidebar-next-song-card ${isQueueHovered ? 'expanded' : ''}`}
        onMouseEnter={handleQueueMouseEnter}
        onMouseLeave={handleQueueMouseLeave}
      >
        {/* Collapsed Bar: Up Next Preview */}
        <div className="sidebar-next-song-header">
          <div className="sidebar-next-song-left">
            {nextTrack?.albumArt ? (
              <img
                src={nextTrack.albumArt}
                alt=""
                className="sidebar-next-thumb"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            ) : (
              <div className="sidebar-next-thumb-placeholder">
                <Music size={13} />
              </div>
            )}
            <div className="sidebar-next-text-col">
              <span className="sidebar-next-label">UP NEXT</span>
              <span className="sidebar-next-title">
                {nextTrack
                  ? (nextTrack.title || 'Unknown Title')
                  : 'Open queue to view upcoming tracks'}
              </span>
            </div>
          </div>
        </div>

        {/* Expanded Queue / Favorites List (Reveals on hover) */}
        <div className="sidebar-queue-slideout">
          <div className="sidebar-queue-slideout-header">
            <div className="sidebar-queue-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={queueTab === 'queue'}
                className={`sidebar-queue-tab-pill ${queueTab === 'queue' ? 'active' : ''}`}
                onClick={() => setQueueTab('queue')}
              >
                <span>Up Next</span>
                <span className="tab-count">{queueItems.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={queueTab === 'favorites'}
                className={`sidebar-queue-tab-pill ${queueTab === 'favorites' ? 'active' : ''}`}
                onClick={() => setQueueTab('favorites')}
              >
                <span>Favorites</span>
                <span className="tab-count">{favList.length}</span>
              </button>
            </div>
          </div>

          {queueTab === 'favorites' && favList.length > 0 && (
            <div className="sidebar-fav-search-wrap">
              <Search size={11} className="queue-fav-search-icon" />
              <input
                type="text"
                className="queue-fav-search-input"
                placeholder="Search favorites..."
                value={favQuery}
                onChange={(e) => setFavQuery(e.target.value)}
                onFocus={() => setIsFavSearchFocused(true)}
                onBlur={() => setIsFavSearchFocused(false)}
                onKeyDown={(e) => e.stopPropagation()}
                aria-label="Search favorites"
              />
              {favQuery && (
                <button
                  type="button"
                  className="queue-fav-search-clear"
                  onClick={() => setFavQuery('')}
                  aria-label="Clear search"
                >
                  <X size={10} />
                </button>
              )}
            </div>
          )}

          {(offerBridgeBar || bridgePromptActive) && (
            <div className={`bridge-inline-prompt sidebar-bridge-prompt ${bridgePromptActive ? 'is-highlighted' : ''}`}>
              <span className="bridge-inline-text">
                Connect Browser Bridge for silent play
              </span>
              <button
                type="button"
                className="bridge-inline-setup-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onSetupBridge) onSetupBridge();
                  else MediaService.openSettingsTab('platforms', 'bridge');
                }}
              >
                Setup
              </button>
            </div>
          )}

          <div className="sidebar-queue-scroll-area" onWheel={(e) => e.stopPropagation()}>
            {queueTab === 'queue' ? (
              queueItems.length > 0 ? (
                queueItems.map((item, idx) => {
                  const isCur = !!item.isCurrent || isTrackMatch(item, currentTrack);
                  const itemRef = item.uri || item.sourceUrl || item.id || null;
                  let queueOffset = isCur ? 0 : (currentIndexInQueue >= 0 ? idx - currentIndexInQueue : idx + 1);
                  if (!isCur && queueOffset === 0) queueOffset = 1;
                  const isPlayable = isTrackDirectlyPlayable(item, currentTrack, queueItems, bridgeStatus);

                  return (
                    <div
                      key={item.id || item.uri || idx}
                      className={`sidebar-queue-item ${isCur ? 'is-playing-now' : ''} ${!isPlayable ? 'is-preview-only' : ''}`}
                      onClick={() => handleQueueItemActivate(itemRef, queueOffset, item, queue?.meta?.contextUri)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleQueueItemActivate(itemRef, queueOffset, item, queue?.meta?.contextUri);
                        }
                      }}
                    >
                      <img
                        src={item.albumArt || DEFAULT_ALBUM_ART}
                        alt=""
                        className="sidebar-queue-item-art"
                        onError={(e) => {
                          e.currentTarget.src = DEFAULT_ALBUM_ART;
                        }}
                      />
                      <div className="sidebar-queue-item-meta">
                        <div className="queue-item-title">{item.title || 'Unknown Title'}</div>
                        <div className="queue-item-artist">
                          {item.artist || 'Unknown Artist'}
                          {item.isHistory && !isCur ? ' · Played' : ''}
                        </div>
                      </div>
                      {!isPlayable && !isCur && (
                        <span
                          className="queue-preview-pill compact"
                          title="Connect Browser Bridge for silent playback"
                        >
                          Preview
                        </span>
                      )}
                      <span className="queue-item-time">
                        {formatTrackDuration(item)}
                      </span>
                    </div>
                  );
                })
              ) : (
                <div className="sidebar-queue-none">
                  <span>
                    {currentTrack?.title
                      ? `History & related tracks for ${platformMeta.displayName}`
                      : 'Play a track to see history & related songs'}
                  </span>
                </div>
              )
            ) : filteredFavorites.length > 0 ? (
              filteredFavorites.map((fav, idx) => {
                const isCur = isTrackMatch(fav, currentTrack);
                const itemRef = fav.sourceUrl || fav.uri || fav.id || null;
                const isPlayable = isTrackDirectlyPlayable(fav, currentTrack, queueItems, bridgeStatus);
                return (
                  <div
                    key={fav.key || fav.id || idx}
                    className={`sidebar-queue-item ${isCur ? 'is-playing-now' : ''} ${!isPlayable ? 'is-preview-only' : ''}`}
                    onClick={() => handleQueueItemActivate(itemRef, isCur ? 0 : idx + 1, fav)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleQueueItemActivate(itemRef, isCur ? 0 : idx + 1, fav);
                      }
                    }}
                  >
                    <img
                      src={fav.albumArt || DEFAULT_ALBUM_ART}
                      alt=""
                      className="sidebar-queue-item-art"
                      onError={(e) => {
                        e.currentTarget.src = DEFAULT_ALBUM_ART;
                      }}
                    />
                    <div className="sidebar-queue-item-meta">
                      <div className="queue-item-title">{fav.title || 'Unknown Title'}</div>
                      <div className="queue-item-artist">{fav.artist || 'Unknown Artist'}</div>
                    </div>
                    {!isPlayable && !isCur && (
                      <span
                        className="queue-preview-pill compact"
                        title="Connect Browser Bridge for silent playback"
                      >
                        Preview
                      </span>
                    )}
                    <button
                      type="button"
                      className="queue-fav-remove-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onToggleFavorite) onToggleFavorite(fav, false);
                        else MediaService.toggleFavorite(fav, false);
                      }}
                      aria-label={`Remove ${fav.title} from Favorites`}
                    >
                      <Heart size={11} fill="var(--accent, #1db954)" color="var(--accent, #1db954)" />
                    </button>
                  </div>
                );
              })
            ) : (
              <div className="sidebar-queue-none">
                <span>
                  {favQuery.trim()
                    ? `No favorites matching "${favQuery.trim()}"`
                    : 'No saved favorites yet'}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
