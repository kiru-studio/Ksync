/**
 * Ksync Live Playback Bridge — MAIN World Page Script (page_bridge.js)
 * Extracts live Up Next queue & executes silent in-tab track switches on
 * music.youtube.com, www.youtube.com, and open.spotify.com without opening tabs.
 */
(() => {
  if (window.__ksyncPageBridgeLoaded) return;
  window.__ksyncPageBridgeLoaded = true;

  const SOURCE_MAIN = 'ksync-page-bridge';
  const SOURCE_ISO = 'ksync-content-bridge';

  function detectPlatform() {
    const host = (window.location.hostname || '').toLowerCase();
    if (host === 'music.youtube.com') return 'ytmusic';
    if (host === 'www.youtube.com' || host === 'youtube.com') return 'youtube';
    if (host === 'open.spotify.com') return 'spotify';
    return null;
  }

  function normalizeStr(s) {
    if (!s || typeof s !== 'string') return '';
    return s
      .replace(/\s*[\(\[](feat|ft|with|remaster|mix|version|deluxe|bonus|radio|edit|live|official).*?[\)\]]/gi, '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\p{L}\p{N}]/gu, '')
      .trim();
  }

  function parseDurationToMs(text) {
    if (typeof text === 'number' && Number.isFinite(text) && text > 0) {
      return text > 1000 ? Math.round(text) : Math.round(text * 1000);
    }
    if (!text || typeof text !== 'string') return 0;
    const m = text.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return 0;
    if (m[3]) {
      return (parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10)) * 1000;
    }
    return (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) * 1000;
  }

  function readRunsText(runsOrSimple) {
    if (!runsOrSimple) return '';
    if (typeof runsOrSimple === 'string') return runsOrSimple.trim();
    if (typeof runsOrSimple.simpleText === 'string') return runsOrSimple.simpleText.trim();
    if (Array.isArray(runsOrSimple.runs)) {
      return runsOrSimple.runs.map((r) => r.text || '').join('').trim();
    }
    return '';
  }

  function extractVideoIdFromUrl(url) {
    if (!url || typeof url !== 'string') return null;
    try {
      const u = new URL(url, window.location.origin);
      return u.searchParams.get('v') || null;
    } catch (_) {
      const m = url.match(/[?&]v=([A-Za-z0-9_-]{6,20})/);
      return m ? m[1] : null;
    }
  }

  function matchesTarget(item, target) {
    if (!item || !target) return false;
    if (target.videoId && item.videoId && item.videoId === target.videoId) return true;
    const ntItem = normalizeStr(item.title);
    const ntTarget = normalizeStr(target.title);
    if (!ntItem || !ntTarget) return false;
    const titleMatches = ntItem === ntTarget || ntItem.includes(ntTarget) || ntTarget.includes(ntItem);
    if (!titleMatches) return false;
    const naItem = normalizeStr(item.artist);
    const naTarget = normalizeStr(target.artist);
    if (!naItem || !naTarget) return ntItem === ntTarget;
    return naItem === naTarget || naItem.includes(naTarget) || naTarget.includes(naItem);
  }

  function getMediaPlayingState() {
    const media = document.querySelector('video, audio');
    if (media) return !media.paused && !media.ended;
    return false;
  }

  // ---- YouTube Music Extractor & Silent Playback ----
  function extractYtmQueueItem(el, idx) {
    const rawData =
      el?.data ||
      el?.__data?.data ||
      el?.__dataHost?.data ||
      el?.querySelector?.('ytmusic-player-queue-item')?.data ||
      null;

    const renderer =
      rawData?.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer ||
      rawData?.playlistPanelVideoRenderer ||
      rawData ||
      null;

    let title = renderer ? readRunsText(renderer.songTitle || renderer.title) : '';
    if (!title) {
      title = (el.querySelector('.song-title, #song-title, yt-formatted-string.song-title')?.textContent || '').trim();
    }
    if (!title) return null;

    let artist = '';
    if (renderer?.longBylineText?.runs) {
      const cleanRuns = renderer.longBylineText.runs
        .map((r) => (r.text || '').trim())
        .filter((t) => t && t !== '•' && t !== '·' && t !== '&' && !/^\d+:\d{2}$/.test(t));
      if (cleanRuns.length > 0) artist = cleanRuns[0];
    }
    if (!artist && renderer?.shortBylineText) {
      artist = readRunsText(renderer.shortBylineText);
    }
    if (!artist) {
      const bylineText = (el.querySelector('.byline, yt-formatted-string.byline')?.textContent || '').trim();
      artist = bylineText.split('•')[0].trim();
    }

    const thumbs = renderer?.thumbnail?.thumbnails;
    let albumArt = Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1].url : null;
    if (!albumArt) {
      albumArt = el.querySelector('img#img, yt-img-shadow img')?.getAttribute('src') || null;
    }

    const videoId =
      renderer?.videoId ||
      renderer?.navigationEndpoint?.watchEndpoint?.videoId ||
      extractVideoIdFromUrl(el.querySelector('a[href*="watch?v="]')?.getAttribute('href')) ||
      null;

    const durationText =
      readRunsText(renderer?.lengthText) ||
      (el.querySelector('.duration, yt-formatted-string.duration')?.textContent || '').trim();
    const durationMs = parseDurationToMs(durationText);
    const isCurrent = Boolean(renderer?.selected || el.hasAttribute('selected'));

    return {
      el,
      videoId,
      title,
      artist,
      album: '',
      albumArt,
      durationMs,
      duration_ms: durationMs,
      queueIndex: idx,
      isCurrent,
      sourceUrl: videoId ? `https://music.youtube.com/watch?v=${videoId}` : null,
    };
  }

  function extractYtMusicState() {
    const itemEls = Array.from(document.querySelectorAll('ytmusic-player-queue #contents ytmusic-player-queue-item, ytmusic-player-queue ytmusic-player-queue-item'));
    const queue = [];
    let currentItem = null;
    itemEls.forEach((el, idx) => {
      const parsed = extractYtmQueueItem(el, idx);
      if (parsed) {
        const { el: _omit, ...serializable } = parsed;
        queue.push(serializable);
        if (parsed.isCurrent && !currentItem) currentItem = parsed;
      }
    });

    const mp = document.getElementById('movie_player');
    const vData = mp?.getVideoData?.() || {};
    const barTitle = (document.querySelector('ytmusic-player-bar .title')?.textContent || '').trim();
    const barByline = (document.querySelector('ytmusic-player-bar .byline')?.textContent || '').split('•')[0]?.trim() || '';
    const barArt = document.querySelector('ytmusic-player-bar img.image')?.getAttribute('src') || null;
    const queueHeader = (document.querySelector('ytmusic-queue-header-renderer .title, ytmusic-player-queue .header .title')?.textContent || '').trim();

    return {
      platform: 'ytmusic',
      title: currentItem?.title || barTitle || vData.title || '',
      artist: currentItem?.artist || barByline || vData.author || '',
      albumArt: currentItem?.albumArt || barArt || null,
      videoId: vData.video_id || currentItem?.videoId || extractVideoIdFromUrl(window.location.href) || null,
      isPlaying: getMediaPlayingState(),
      queueSource: queueHeader ? `Up Next · ${queueHeader}` : 'Up Next · YouTube Music',
      currentIndex: currentItem ? currentItem.queueIndex : -1,
      queue,
    };
  }

  function clickYtmQueueRow(el) {
    const playTarget =
      el.querySelector('ytmusic-play-button-renderer #button, ytmusic-play-button-renderer, #play-button, #thumbnail, .left-items') ||
      el;
    playTarget.click();
  }

  async function playOnYtMusic(payload) {
    const itemEls = Array.from(document.querySelectorAll('ytmusic-player-queue #contents ytmusic-player-queue-item, ytmusic-player-queue ytmusic-player-queue-item'));
    const parsedItems = itemEls.map((el, idx) => extractYtmQueueItem(el, idx)).filter(Boolean);

    // 1. Check queue items first
    let match = null;
    if (Number.isInteger(payload.queueIndex) && parsedItems[payload.queueIndex]) {
      const candidate = parsedItems[payload.queueIndex];
      if (!payload.title || matchesTarget(candidate, payload)) {
        match = candidate;
      }
    }
    if (!match) {
      match = parsedItems.find((item) => matchesTarget(item, payload)) || null;
    }

    if (match) {
      const matchVideoId = match.videoId || extractVideoIdFromUrl(match.sourceUrl);
      const rawData = match.el?.data || match.el?.__data?.data || match.el?.__dataHost?.data || null;
      const navEndpoint = rawData?.navigationEndpoint || (matchVideoId ? { watchEndpoint: { videoId: matchVideoId } } : null);

      clickYtmQueueRow(match.el);
      if (!matchVideoId) {
        return { ok: true, method: 'ytmusic-queue-click' };
      }

      await new Promise((r) => setTimeout(r, 550));
      const mpAfterClick = document.getElementById('movie_player');
      const curAfterClick = mpAfterClick?.getVideoData?.()?.video_id || extractVideoIdFromUrl(window.location.href);
      if (curAfterClick === matchVideoId) {
        try { mpAfterClick?.playVideo?.(); } catch (_) {}
        return { ok: true, method: 'ytmusic-queue-click' };
      }

      const appEl = document.querySelector('ytmusic-app');
      if (appEl && navEndpoint) {
        try {
          appEl.dispatchEvent(new CustomEvent('yt-navigate', {
            bubbles: true,
            composed: true,
            detail: { endpoint: navEndpoint },
          }));
        } catch (_) {}
        await new Promise((r) => setTimeout(r, 700));
        const curAfterNav = mpAfterClick?.getVideoData?.()?.video_id || extractVideoIdFromUrl(window.location.href);
        if (curAfterNav === matchVideoId) {
          try { mpAfterClick?.playVideo?.(); } catch (_) {}
          return { ok: true, method: 'ytmusic-queue-navigate' };
        }
      }

      if (mpAfterClick && typeof mpAfterClick.loadVideoById === 'function') {
        mpAfterClick.loadVideoById(matchVideoId);
        try { mpAfterClick.playVideo?.(); } catch (_) {}
        return { ok: true, method: 'ytmusic-queue-player' };
      }
      return { ok: true, method: 'ytmusic-queue-click' };
    }

    // 2. Navigate/load unqueued videoId cleanly in-tab
    const videoId = payload.videoId || extractVideoIdFromUrl(payload.url);
    if (!videoId) {
      return { ok: false, reason: 'No matching queue row or videoId found for YouTube Music tab' };
    }

    const appEl = document.querySelector('ytmusic-app');
    if (appEl) {
      const endpoint = { watchEndpoint: { videoId } };
      try {
        appEl.dispatchEvent(new CustomEvent('yt-navigate', {
          bubbles: true,
          composed: true,
          detail: { endpoint },
        }));
      } catch (_) {}
    }

    await new Promise((r) => setTimeout(r, 900));
    const mp = document.getElementById('movie_player');
    const curVid = mp?.getVideoData?.()?.video_id || extractVideoIdFromUrl(window.location.href);
    if (curVid === videoId) {
      try { mp?.playVideo?.(); } catch (_) {}
      return { ok: true, method: 'ytmusic-navigate' };
    }

    if (mp && typeof mp.loadVideoById === 'function') {
      mp.loadVideoById(videoId);
      try { mp.playVideo?.(); } catch (_) {}
      return { ok: true, method: 'ytmusic-movie-player' };
    }

    return { ok: false, reason: 'YouTube Music player API unavailable in tab' };
  }

  // ---- YouTube (www.youtube.com) Extractor & Silent Playback ----
  function extractYoutubeQueueItem(el, idx) {
    const rawData = el?.data || el?.__data?.data || null;
    const title = readRunsText(rawData?.title) || (el.querySelector('#video-title')?.textContent || '').trim();
    if (!title) return null;

    const artist = readRunsText(rawData?.shortBylineText || rawData?.longBylineText) || (el.querySelector('#byline')?.textContent || '').trim();
    const videoId =
      rawData?.videoId ||
      rawData?.navigationEndpoint?.watchEndpoint?.videoId ||
      extractVideoIdFromUrl(el.querySelector('a#wc-endpoint, a#thumbnail')?.getAttribute('href')) ||
      null;

    const thumbs = rawData?.thumbnail?.thumbnails;
    const albumArt = (Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1].url : null) ||
      el.querySelector('img')?.getAttribute('src') || null;
    const durationText = readRunsText(rawData?.lengthText) || (el.querySelector('#text.ytd-thumbnail-overlay-time-status-renderer')?.textContent || '').trim();
    const durationMs = parseDurationToMs(durationText);
    const isCurrent = Boolean(rawData?.selected || el.hasAttribute('selected'));

    return {
      el,
      videoId,
      title,
      artist,
      album: '',
      albumArt,
      durationMs,
      duration_ms: durationMs,
      queueIndex: idx,
      isCurrent,
      sourceUrl: videoId ? `https://www.youtube.com/watch?v=${videoId}` : null,
    };
  }

  function extractYoutubeState() {
    const itemEls = Array.from(document.querySelectorAll('ytd-playlist-panel-renderer ytd-playlist-panel-video-renderer, ytd-watch-next-secondary-results-renderer ytd-compact-video-renderer')).slice(0, 40);
    const queue = [];
    let currentItem = null;
    itemEls.forEach((el, idx) => {
      if (el.tagName.toLowerCase() === 'ytd-playlist-panel-video-renderer') {
        const parsed = extractYoutubeQueueItem(el, idx);
        if (parsed) {
          const { el: _omit, ...serializable } = parsed;
          queue.push(serializable);
          if (parsed.isCurrent && !currentItem) currentItem = parsed;
        }
      } else {
        const title = (el.querySelector('#video-title')?.textContent || '').trim();
        const href = el.querySelector('a#thumbnail, a.ytd-compact-video-renderer')?.getAttribute('href');
        const videoId = extractVideoIdFromUrl(href);
        if (title && videoId) {
          queue.push({
            videoId,
            title,
            artist: (el.querySelector('#channel-name #text, ytd-channel-name #text')?.textContent || '').trim(),
            album: '',
            albumArt: el.querySelector('img')?.getAttribute('src') || null,
            durationMs: parseDurationToMs(el.querySelector('#text.ytd-thumbnail-overlay-time-status-renderer')?.textContent || ''),
            duration_ms: parseDurationToMs(el.querySelector('#text.ytd-thumbnail-overlay-time-status-renderer')?.textContent || ''),
            queueIndex: idx,
            isCurrent: false,
            sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
          });
        }
      }
    });

    const mp = document.getElementById('movie_player');
    const vData = mp?.getVideoData?.() || {};
    return {
      platform: 'youtube',
      title: vData.title || currentItem?.title || (document.querySelector('h1.ytd-watch-metadata yt-formatted-string')?.textContent || '').trim(),
      artist: vData.author || currentItem?.artist || (document.querySelector('#owner #channel-name a')?.textContent || '').trim(),
      albumArt: currentItem?.albumArt || (vData.video_id ? `https://i.ytimg.com/vi/${vData.video_id}/hqdefault.jpg` : null),
      videoId: vData.video_id || extractVideoIdFromUrl(window.location.href) || null,
      isPlaying: getMediaPlayingState(),
      queueSource: 'Up Next · YouTube',
      currentIndex: currentItem ? currentItem.queueIndex : -1,
      queue,
    };
  }

  async function playOnYoutube(payload) {
    const itemEls = Array.from(document.querySelectorAll('ytd-playlist-panel-renderer ytd-playlist-panel-video-renderer'));
    const parsedItems = itemEls.map((el, idx) => extractYoutubeQueueItem(el, idx)).filter(Boolean);

    let match = null;
    if (Number.isInteger(payload.queueIndex) && parsedItems[payload.queueIndex]) {
      const candidate = parsedItems[payload.queueIndex];
      if (!payload.title || matchesTarget(candidate, payload)) match = candidate;
    }
    if (!match) match = parsedItems.find((item) => matchesTarget(item, payload)) || null;

    if (match) {
      const link = match.el.querySelector('a#wc-endpoint, a#thumbnail') || match.el;
      link.click();
      return { ok: true, method: 'youtube-playlist-click' };
    }

    const videoId = payload.videoId || extractVideoIdFromUrl(payload.url);
    if (!videoId) {
      return { ok: false, reason: 'No matching item or videoId found for YouTube tab' };
    }

    const appEl = document.querySelector('ytd-app');
    if (appEl) {
      try {
        appEl.dispatchEvent(new CustomEvent('yt-navigate', {
          bubbles: true,
          composed: true,
          detail: { endpoint: { watchEndpoint: { videoId } } },
        }));
      } catch (_) {}
    }

    await new Promise((r) => setTimeout(r, 900));
    const mp = document.getElementById('movie_player');
    const curVid = mp?.getVideoData?.()?.video_id || extractVideoIdFromUrl(window.location.href);
    if (curVid === videoId) {
      try { mp?.playVideo?.(); } catch (_) {}
      return { ok: true, method: 'youtube-navigate' };
    }

    if (mp && typeof mp.loadVideoById === 'function') {
      mp.loadVideoById(videoId);
      try { mp.playVideo?.(); } catch (_) {}
      return { ok: true, method: 'youtube-movie-player' };
    }

    return { ok: false, reason: 'YouTube player API unavailable in tab' };
  }

  // ---- Spotify Web (open.spotify.com) Extractor & Silent Playback ----
  function extractSpotifyRows() {
    const queueRows = Array.from(document.querySelectorAll('[data-testid="queue-page"] [data-testid="tracklist-row"]'));
    const rows = queueRows.length > 0 ? queueRows : Array.from(document.querySelectorAll('[data-testid="tracklist-row"]'));
    const items = [];

    rows.slice(0, 60).forEach((row, idx) => {
      const titleEl = row.querySelector('[data-testid="internal-track-link"], a[href*="/track/"], .encore-text-body-medium');
      const title = (titleEl?.textContent || '').trim();
      if (!title) return;

      const artistLinks = Array.from(row.querySelectorAll('a[href*="/artist/"]')).map((a) => (a.textContent || '').trim()).filter(Boolean);
      const artist = artistLinks.join(', ');
      const albumArt = row.querySelector('img')?.getAttribute('src') || null;
      const href = row.querySelector('a[href*="/track/"]')?.getAttribute('href') || null;
      const durText = (row.querySelector('[data-testid="tracklist-row-duration"], .encore-text-body-small:last-child')?.textContent || '').trim();
      const durationMs = parseDurationToMs(durText);
      const ariaPlay = row.querySelector('button[aria-label]')?.getAttribute('aria-label') || '';
      const isCurrent = row.getAttribute('aria-selected') === 'true' || /^pause\b/i.test(ariaPlay);

      items.push({
        el: row,
        title,
        artist,
        album: '',
        albumArt,
        durationMs,
        duration_ms: durationMs,
        queueIndex: idx,
        isCurrent,
        sourceUrl: href ? new URL(href, window.location.origin).href : null,
      });
    });

    return items;
  }

  function extractSpotifyState() {
    const rows = extractSpotifyRows();
    const queue = rows.map(({ el: _omit, ...rest }) => rest);
    const nowTitle = (document.querySelector('[data-testid="context-item-info-title"]')?.textContent || '').trim();
    const nowArtist = Array.from(document.querySelectorAll('[data-testid="context-item-info-subtitles"] a')).map((a) => (a.textContent || '').trim()).filter(Boolean).join(', ');
    const nowArt = document.querySelector('[data-testid="now-playing-widget"] img')?.getAttribute('src') || null;
    const playPauseLabel = document.querySelector('[data-testid="control-button-playpause"]')?.getAttribute('aria-label') || '';

    return {
      platform: 'spotify',
      title: nowTitle || '',
      artist: nowArtist || '',
      albumArt: nowArt,
      videoId: null,
      isPlaying: /^pause\b/i.test(playPauseLabel),
      queueSource: document.querySelector('[data-testid="queue-page"]') ? 'Up Next · Spotify Web' : 'Tracklist · Spotify Web',
      currentIndex: rows.findIndex((r) => r.isCurrent),
      queue,
    };
  }

  async function playOnSpotify(payload) {
    const rows = extractSpotifyRows();
    let match = null;
    if (Number.isInteger(payload.queueIndex) && rows[payload.queueIndex]) {
      const candidate = rows[payload.queueIndex];
      if (!payload.title || matchesTarget(candidate, payload)) match = candidate;
    }
    if (!match) match = rows.find((item) => matchesTarget(item, payload)) || null;

    if (!match) {
      return { ok: false, reason: 'Track not present in visible Spotify Web queue or tracklist' };
    }

    const playBtn =
      match.el.querySelector('button[data-testid="play-button"], button[aria-label*="Play" i], button[aria-label*="Pause" i]');
    if (playBtn) {
      playBtn.click();
      return { ok: true, method: 'spotify-row-button' };
    }

    match.el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
    return { ok: true, method: 'spotify-row-dblclick' };
  }

  // ---- State Snapshot Emitter & Command Listener ----
  let lastSnapshotJson = '';

  function collectState() {
    const platform = detectPlatform();
    if (!platform) return null;
    if (platform === 'ytmusic') return extractYtMusicState();
    if (platform === 'youtube') return extractYoutubeState();
    if (platform === 'spotify') return extractSpotifyState();
    return null;
  }

  function pushState(force = false) {
    try {
      const state = collectState();
      if (!state) return;
      const serialized = JSON.stringify(state);
      if (!force && serialized === lastSnapshotJson) return;
      lastSnapshotJson = serialized;
      window.postMessage(
        {
          source: SOURCE_MAIN,
          type: 'tabState',
          payload: state,
        },
        window.location.origin
      );
    } catch (_) {}
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== SOURCE_ISO) return;

    if (data.type === 'requestState') {
      pushState(true);
      return;
    }

    if (data.type === 'playTrack' && data.reqId) {
      const platform = detectPlatform();
      const payload = data.payload || {};
      let result = { ok: false, reason: 'Unsupported tab host' };
      try {
        if (platform === 'ytmusic') result = await playOnYtMusic(payload);
        else if (platform === 'youtube') result = await playOnYoutube(payload);
        else if (platform === 'spotify') result = await playOnSpotify(payload);
      } catch (err) {
        result = { ok: false, reason: err?.message || 'In-page playback error' };
      }

      window.postMessage(
        {
          source: SOURCE_MAIN,
          type: 'playResult',
          reqId: data.reqId,
          ok: Boolean(result.ok),
          method: result.method || platform,
          reason: result.reason || null,
        },
        window.location.origin
      );
      setTimeout(() => pushState(true), 500);
    }
  });

  // Periodic + media-event snapshot updates
  setInterval(() => pushState(false), 1500);
  setInterval(() => pushState(true), 10000);
  document.addEventListener('play', () => pushState(false), true);
  document.addEventListener('pause', () => pushState(false), true);
  document.addEventListener('loadeddata', () => pushState(false), true);
  pushState(true);
})();
