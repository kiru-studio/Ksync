import React, { useState, useEffect, useRef, useCallback } from 'react';
import MarqueeText from './MarqueeText';
import { useSettings } from '../context/SettingsContext';
import { extractVibrantColor } from '../utils/colorExtractor';
import { DEFAULT_ALBUM_ART } from '../utils/platforms';

function getPeekTrackKey(track) {
  if (!track || !track.title) return '';
  return `${String(track.title).trim().toLowerCase()}:::${String(track.artist || '').trim().toLowerCase()}`;
}

export default function DynamicIslandPeek() {
  const { settings } = useSettings();
  const [track, setTrack] = useState(null);
  const [isShowing, setIsShowing] = useState(false);
  const [imgFailedSrc, setImgFailedSrc] = useState(null);

  const trackRef = useRef(null);
  const isShowingRef = useRef(false);
  const dismissTimerRef = useRef(null);
  const hideDelayTimerRef = useRef(null);
  const enterRafRef = useRef(null);
  const isHoveredRef = useRef(false);
  const isDismissedRef = useRef(false);

  const theming = settings?.theming || {};
  const isArtworkBackdrop =
    theming.backdropStyle === 'artwork' || theming.preset === 'artwork';
  const isArtworkReactive =
    isArtworkBackdrop && theming.artworkSampling !== false;
  const isOled =
    theming.preset === 'oled' ||
    (theming.backdropStyle === 'solid' &&
      (theming.solidColor === '#000000' || theming.solidColor === '#000'));

  const clearPendingTimers = useCallback(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (hideDelayTimerRef.current) {
      clearTimeout(hideDelayTimerRef.current);
      hideDelayTimerRef.current = null;
    }
    if (enterRafRef.current) {
      cancelAnimationFrame(enterRafRef.current);
      enterRafRef.current = null;
    }
  }, []);

  const triggerDismiss = useCallback((fromClick = false) => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (hideDelayTimerRef.current) {
      clearTimeout(hideDelayTimerRef.current);
      hideDelayTimerRef.current = null;
    }

    if (fromClick) {
      isDismissedRef.current = true;
    }
    isShowingRef.current = false;
    setIsShowing(false);

    hideDelayTimerRef.current = setTimeout(() => {
      hideDelayTimerRef.current = null;
      if (!isShowingRef.current && window.electronAPI && window.electronAPI.dismissTrackPeek) {
        window.electronAPI.dismissTrackPeek();
      }
    }, 420);
  }, []);

  const scheduleAutoDismiss = useCallback(
    (delayMs = 5000) => {
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      dismissTimerRef.current = setTimeout(() => {
        dismissTimerRef.current = null;
        if (!isHoveredRef.current) {
          triggerDismiss();
        }
      }, delayMs);
    },
    [triggerDismiss]
  );

  const showSmoothly = useCallback(() => {
    if (hideDelayTimerRef.current) {
      clearTimeout(hideDelayTimerRef.current);
      hideDelayTimerRef.current = null;
    }
    if (isShowingRef.current) return;
    if (enterRafRef.current) cancelAnimationFrame(enterRafRef.current);
    enterRafRef.current = requestAnimationFrame(() => {
      enterRafRef.current = null;
      isShowingRef.current = true;
      setIsShowing(true);
    });
  }, []);

  const applyIncomingTrack = useCallback(
    (data) => {
      if (!data || !data.title) return;

      const prevKey = getPeekTrackKey(trackRef.current);
      const nextKey = getPeekTrackKey(data);
      const isSameTrack = Boolean(prevKey && nextKey === prevKey);

      if (isSameTrack) {
        const merged = {
          ...(trackRef.current || {}),
          ...data,
          albumArt: data.albumArt || trackRef.current?.albumArt || null,
        };
        if (data.albumArt && data.albumArt !== trackRef.current?.albumArt) {
          setImgFailedSrc(null);
        }
        trackRef.current = merged;
        setTrack(merged);

        // Late artwork patch: update image cleanly in-place without re-opening or flickering
        if (data.isArtPatch) {
          return;
        }
        if (!isShowingRef.current) {
          showSmoothly();
        }
        scheduleAutoDismiss(5000);
        return;
      }

      // New track: cancel any pending dismiss fade and show cleanly without unmounting stage
      isDismissedRef.current = false;
      setImgFailedSrc(null);
      trackRef.current = data;
      setTrack(data);
      showSmoothly();
      scheduleAutoDismiss(5000);
    },
    [scheduleAutoDismiss, showSmoothly]
  );

  useEffect(() => {
    if (!window.electronAPI) return;
    let mounted = true;
    let receivedStreamData = false;

    let cleanup = null;
    if (window.electronAPI.onTrackPeekData) {
      cleanup = window.electronAPI.onTrackPeekData((data) => {
        if (!mounted) return;
        receivedStreamData = true;
        applyIncomingTrack(data);
      });
    }

    if (window.electronAPI.getCurrentPeekData) {
      window.electronAPI
        .getCurrentPeekData()
        .then((data) => {
          if (!mounted || receivedStreamData) return;
          if (data && data.title) {
            applyIncomingTrack(data);
          }
        })
        .catch(() => {});
    }

    return () => {
      mounted = false;
      if (typeof cleanup === 'function') cleanup();
      clearPendingTimers();
    };
  }, [applyIncomingTrack, clearPendingTimers]);

  // Synchronize vibrant accent locally for Artwork Reactive mode as soon as peek receives artwork
  useEffect(() => {
    if (!isArtworkReactive || !track?.albumArt) return;
    let active = true;
    extractVibrantColor(track.albumArt, theming.accentColor || '#38bdf8').then((accent) => {
      if (!active || !accent || !accent.hex) return;
      const root = document.documentElement;
      root.style.setProperty('--accent', accent.hex);
      root.style.setProperty('--accent-rgb', accent.rgb);
      root.style.setProperty('--accent-soft', accent.soft);
      root.style.setProperty('--accent-glow', accent.glow);
      root.style.setProperty('--progress-color', accent.hex);
    });
    return () => {
      active = false;
    };
  }, [track?.albumArt, isArtworkReactive, theming.accentColor]);

  const handleMouseEnter = () => {
    isHoveredRef.current = true;
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (hideDelayTimerRef.current) {
      clearTimeout(hideDelayTimerRef.current);
      hideDelayTimerRef.current = null;
    }
    if (trackRef.current && !isShowingRef.current && !isDismissedRef.current) {
      isShowingRef.current = true;
      setIsShowing(true);
    }
  };

  const handleMouseLeave = () => {
    isHoveredRef.current = false;
    if (!isDismissedRef.current) {
      scheduleAutoDismiss(1200);
    }
  };

  const handleClick = (e) => {
    e.stopPropagation();
    if (window.electronAPI && window.electronAPI.showDock) {
      window.electronAPI.showDock();
    }
    triggerDismiss(true);
  };

  const hasValidArt = Boolean(track?.albumArt && imgFailedSrc !== track.albumArt);
  const albumArt = hasValidArt ? track.albumArt : DEFAULT_ALBUM_ART;
  const eqAnimClass = track && track.isPlaying !== false ? 'animating' : '';

  return (
    <div
      className={`dynamic-island-peek-stage ${track && isShowing ? 'visible' : 'hidden'} ${isOled ? 'mode-oled' : ''}`}
      onMouseEnter={track ? handleMouseEnter : undefined}
      onMouseLeave={track ? handleMouseLeave : undefined}
      onClick={track ? handleClick : undefined}
    >
      {track && (
        <div className="peek-capsule-island">
          {isArtworkBackdrop && hasValidArt && !isOled && (
            <div className="peek-backdrop-blur" aria-hidden="true">
              <img src={track.albumArt} alt="" className="peek-bg-art" referrerPolicy="no-referrer" />
              <div className="peek-backdrop-scrim" />
            </div>
          )}

          {/* Album Art */}
          <div className="peek-art-cluster">
            <img
              src={albumArt}
              alt=""
              className="peek-art-thumb"
              referrerPolicy="no-referrer"
              onError={() => {
                if (track?.albumArt && imgFailedSrc !== track.albumArt) {
                  setImgFailedSrc(track.albumArt);
                }
              }}
            />
          </div>

          {/* Track Title and Artist Meta */}
          <div className="peek-meta-col">
            <MarqueeText
              text={track.title || 'Unknown Track'}
              className="peek-title-text"
              speed={26}
            />
            <span className="peek-artist-text">
              {track.artist || track.appName || 'ksync'}
            </span>
          </div>

          {/* Acoustic Soundwave Pulse Bars */}
          <div className="peek-soundwave-cluster" aria-hidden="true">
            <span className={`peek-eq-bar bar-1 ${eqAnimClass}`} />
            <span className={`peek-eq-bar bar-2 ${eqAnimClass}`} />
            <span className={`peek-eq-bar bar-3 ${eqAnimClass}`} />
          </div>
        </div>
      )}
    </div>
  );
}
