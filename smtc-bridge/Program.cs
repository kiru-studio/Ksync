using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using WindowsMediaController;
using static WindowsMediaController.MediaManager;
using Windows.Media.Control;
using System.IO;

namespace smtc_bridge
{
    internal class TrackedSession
    {
        public required MediaSession Session { get; set; }
        public required string SessionId { get; set; }
        public string Platform { get; set; } = "local";
        public string AppName { get; set; } = "Media Player";
        public string[] ProcessCandidates { get; set; } = Array.Empty<string>();
        public string Title { get; set; } = "";
        public string Artist { get; set; } = "";
        public string Album { get; set; } = "";
        public string? ArtBase64 { get; set; }
        public string ArtCacheKey { get; set; } = "";
        public string PreviousArtSignature { get; set; } = "";
        public string? PreviousArtBase64 { get; set; }
        public int ArtRetryGeneration { get; set; }
        public int ArtRetryScheduledGen { get; set; }
        public bool IsPlaying { get; set; }
        public double StartTimeMs { get; set; }
        public double PositionMs { get; set; }
        public double DurationMs { get; set; }
        public bool CanSeek { get; set; }
        public bool CanShuffle { get; set; }
        public bool CanRepeat { get; set; }
        public bool ShuffleState { get; set; }
        public string RepeatState { get; set; } = "off";
        public DateTime LastActivityUtc { get; set; } = DateTime.UtcNow;
    }

    class Program
    {
        private static MediaManager? _mediaManager;
        private static readonly Dictionary<string, TrackedSession> _sessions = new Dictionary<string, TrackedSession>(StringComparer.OrdinalIgnoreCase);
        private static string? _activeSessionId = null;
        private static string? _manualSessionId = null;
        private static readonly object _lock = new object();
        private static bool _hasEmittedState = false;
        private static string _lastEmittedFingerprint = "";
        private static bool _lastEmittedIsPlaying = false;
        private static double _lastEmittedPositionMs = 0;
        private static DateTime _lastEmittedUtc = DateTime.MinValue;

        // Platform configuration synced from Electron settings
        private static string _switchMode = "auto"; // "auto" | "pinned"
        private static string _pinnedPlatform = "auto";
        private static HashSet<string> _enabledPlatforms = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "spotify", "ytmusic", "applemusic", "tidal", "deezer",
            "soundcloud", "amazonmusic", "local"
        };

        private static readonly Dictionary<string, int> PlatformPriority = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)
        {
            ["spotify"] = 100,
            ["ytmusic"] = 95,
            ["applemusic"] = 90,
            ["tidal"] = 88,
            ["deezer"] = 85,
            ["amazonmusic"] = 82,
            ["soundcloud"] = 80,
            ["local"] = 60,
            ["youtube"] = 40,
            ["browser"] = 30,
        };

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder strText, int maxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        static async Task Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;

            // Initialize Windows CoreAudio system volume monitoring & control
            SystemAudio.Initialize();
            SystemAudio.BroadcastAudioDevices();

            _mediaManager = new MediaManager();
            _mediaManager.OnAnySessionOpened += MediaManager_OnAnySessionOpened;
            _mediaManager.OnAnySessionClosed += MediaManager_OnAnySessionClosed;

            _mediaManager.Start();

            // Register all currently open SMTC sessions
            foreach (var session in _mediaManager.CurrentMediaSessions.Values)
            {
                RegisterSession(session);
            }

            lock (_lock)
            {
                if (!_hasEmittedState)
                {
                    EvaluateAndBroadcastLocked(forceEmit: true, bypassDedup: true);
                }
            }

            // Run stdin loop directly so closing/crashing parent exits cleanly instead of orphaning
            await ReadStdin();

            lock (_lock)
            {
                foreach (var tracked in _sessions.Values)
                {
                    DetachEvents(tracked.Session);
                }
                _sessions.Clear();
            }
            try { _mediaManager?.Dispose(); } catch { }
            SystemAudio.Shutdown();
        }

        private static void MediaManager_OnAnySessionOpened(MediaSession session)
        {
            RegisterSession(session);
        }

        private static void MediaManager_OnAnySessionClosed(MediaSession session)
        {
            lock (_lock)
            {
                if (_sessions.TryGetValue(session.Id, out var tracked))
                {
                    DetachEvents(tracked.Session);
                    _sessions.Remove(session.Id);
                }

                if (_manualSessionId == session.Id)
                {
                    _manualSessionId = null;
                }

                if (_activeSessionId == session.Id)
                {
                    _activeSessionId = null;
                }

                EvaluateAndBroadcastLocked(forceEmit: true, bypassDedup: true);
            }
        }

        private static void RegisterSession(MediaSession session)
        {
            if (session == null || string.IsNullOrWhiteSpace(session.Id)) return;

            lock (_lock)
            {
                if (_sessions.ContainsKey(session.Id)) return;

                var tracked = new TrackedSession
                {
                    Session = session,
                    SessionId = session.Id,
                    LastActivityUtc = DateTime.UtcNow,
                };
                _sessions[session.Id] = tracked;

                session.OnPlaybackStateChanged += Session_OnPlaybackStateChanged;
                session.OnMediaPropertyChanged += Session_OnMediaPropertyChanged;
                session.OnTimelinePropertyChanged += Session_OnTimelinePropertyChanged;
            }

            RefreshSessionState(session, invalidateArt: true);
        }

        private static void DetachEvents(MediaSession session)
        {
            try
            {
                session.OnPlaybackStateChanged -= Session_OnPlaybackStateChanged;
                session.OnMediaPropertyChanged -= Session_OnMediaPropertyChanged;
                session.OnTimelinePropertyChanged -= Session_OnTimelinePropertyChanged;
            }
            catch { }
        }

        private static void Session_OnMediaPropertyChanged(MediaSession session, GlobalSystemMediaTransportControlsSessionMediaProperties mediaProperties)
        {
            RefreshSessionState(session, invalidateArt: true);
        }

        private static void Session_OnPlaybackStateChanged(MediaSession session, GlobalSystemMediaTransportControlsSessionPlaybackInfo playbackInfo)
        {
            RefreshSessionState(session, invalidateArt: false, markActivity: true);
        }

        private static void Session_OnTimelinePropertyChanged(MediaSession session, GlobalSystemMediaTransportControlsSessionTimelineProperties timelineProperties)
        {
            RefreshSessionState(session, invalidateArt: false);
        }

        private static void RefreshSessionState(MediaSession session, bool invalidateArt, bool markActivity = false, bool bypassDedup = false)
        {
            if (session == null) return;

            try
            {
                var mediaProperties = session.ControlSession.TryGetMediaPropertiesAsync().GetAwaiter().GetResult();
                var playbackInfo = session.ControlSession.GetPlaybackInfo();
                var timelineProperties = session.ControlSession.GetTimelineProperties();

                string rawTitle = mediaProperties?.Title ?? "";
                string rawArtist = mediaProperties?.Artist ?? "";
                string rawAlbum = mediaProperties?.AlbumTitle ?? "";

                var (platform, appName, processCandidates) = ClassifySession(session.Id, rawTitle, rawArtist, rawAlbum);
                var (cleanTitle, cleanArtist) = NormalizeMetadata(platform, rawTitle, rawArtist);

                var playbackStatus = playbackInfo?.PlaybackStatus;
                bool previousIsPlaying = false;
                lock (_lock)
                {
                    if (_sessions.TryGetValue(session.Id, out var prevState))
                    {
                        previousIsPlaying = prevState.IsPlaying;
                    }
                }

                bool isPlaying = playbackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing
                    || (playbackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing && previousIsPlaying);
                bool canSeek = playbackInfo?.Controls?.IsPlaybackPositionEnabled ?? false;
                bool canShuffle = playbackInfo?.Controls?.IsShuffleEnabled ?? false;
                bool canRepeat = playbackInfo?.Controls?.IsRepeatEnabled ?? false;
                bool shuffleState = playbackInfo?.IsShuffleActive ?? false;
                string repeatState = MapAutoRepeatMode(playbackInfo?.AutoRepeatMode);

                double startMs = Math.Max(0, timelineProperties?.StartTime.TotalMilliseconds ?? 0);
                double endMs = Math.Max(0, timelineProperties?.EndTime.TotalMilliseconds ?? 0);
                double durationMs = endMs > startMs ? (endMs - startMs) : endMs;
                double rawPos = timelineProperties?.Position.TotalMilliseconds ?? 0;
                double basePos = Math.Max(0, rawPos - startMs);
                if (isPlaying && timelineProperties != null && timelineProperties.LastUpdatedTime > DateTimeOffset.MinValue)
                {
                    var diff = (DateTimeOffset.UtcNow - timelineProperties.LastUpdatedTime).TotalMilliseconds;
                    if (diff > 0 && diff < 86400000)
                    {
                        basePos += diff;
                    }
                }
                if (durationMs > 0 && basePos > durationMs)
                {
                    basePos = durationMs;
                }

                string artSignature = $"{rawTitle}:::{rawArtist}:::{rawAlbum}";
                string? existingArt = null;
                string? priorArtToCompare = null;
                bool needsArtFetch = invalidateArt;

                lock (_lock)
                {
                    if (_sessions.TryGetValue(session.Id, out var existing))
                    {
                        existingArt = existing.ArtBase64;
                        if (existing.ArtCacheKey != artSignature)
                        {
                            needsArtFetch = true;
                            priorArtToCompare = existing.ArtBase64;
                        }
                        else if (string.IsNullOrEmpty(existing.ArtBase64))
                        {
                            needsArtFetch = true;
                            priorArtToCompare = existing.PreviousArtBase64;
                        }
                    }
                }

                string? artBase64 = existingArt;
                if (needsArtFetch)
                {
                    artBase64 = ReadThumbnailDataUrl(mediaProperties);
                }

                bool scheduleArtRetry = false;
                int retryGen = 0;
                string? staleArtForRetry = null;

                lock (_lock)
                {
                    if (!_sessions.TryGetValue(session.Id, out var tracked)) return;

                    bool wasPlaying = tracked.IsPlaying;
                    bool trackChanged = tracked.Title != cleanTitle || tracked.Artist != cleanArtist;
                    bool signatureChanged = !string.Equals(tracked.ArtCacheKey, artSignature, StringComparison.Ordinal);

                    if (signatureChanged)
                    {
                        tracked.PreviousArtSignature = tracked.ArtCacheKey;
                        tracked.PreviousArtBase64 = tracked.ArtBase64;
                        tracked.ArtRetryGeneration++;
                    }
                    else if (!string.IsNullOrEmpty(artBase64) &&
                             !string.Equals(artBase64, tracked.ArtBase64, StringComparison.Ordinal) &&
                             !string.Equals(artBase64, tracked.PreviousArtBase64, StringComparison.Ordinal))
                    {
                        tracked.ArtRetryGeneration++;
                    }

                    string? compareBaseline = priorArtToCompare ?? tracked.PreviousArtBase64;
                    bool isStaleSameArt = !string.IsNullOrEmpty(artBase64) &&
                                          !string.IsNullOrEmpty(compareBaseline) &&
                                          (trackChanged || signatureChanged) &&
                                          string.Equals(artBase64, compareBaseline, StringComparison.Ordinal);

                    if ((string.IsNullOrEmpty(artBase64) || isStaleSameArt) &&
                        !string.IsNullOrWhiteSpace(cleanTitle) &&
                        tracked.ArtRetryScheduledGen != tracked.ArtRetryGeneration)
                    {
                        tracked.ArtRetryScheduledGen = tracked.ArtRetryGeneration;
                        scheduleArtRetry = true;
                        retryGen = tracked.ArtRetryGeneration;
                        staleArtForRetry = isStaleSameArt ? compareBaseline : null;
                    }

                    tracked.Platform = platform;
                    tracked.AppName = appName;
                    tracked.ProcessCandidates = processCandidates;
                    tracked.Title = cleanTitle;
                    tracked.Artist = cleanArtist;
                    tracked.Album = rawAlbum;
                    tracked.ArtBase64 = artBase64;
                    tracked.ArtCacheKey = artSignature;
                    tracked.IsPlaying = isPlaying;
                    tracked.StartTimeMs = startMs;
                    tracked.PositionMs = Math.Max(0, basePos);
                    tracked.DurationMs = durationMs;
                    tracked.CanSeek = canSeek;
                    tracked.CanShuffle = canShuffle;
                    tracked.CanRepeat = canRepeat;
                    tracked.ShuffleState = shuffleState;
                    tracked.RepeatState = repeatState;

                    if (markActivity || trackChanged || (!wasPlaying && isPlaying))
                    {
                        tracked.LastActivityUtc = DateTime.UtcNow;
                    }

                    // If this session just started playing, clear manual lock on a paused session so auto-switch responds naturally
                    if (!wasPlaying && isPlaying && _manualSessionId != null && _manualSessionId != session.Id)
                    {
                        if (_sessions.TryGetValue(_manualSessionId, out var manualSess) && !manualSess.IsPlaying)
                        {
                            _manualSessionId = null;
                        }
                    }

                    bool startedPlaying = !wasPlaying && isPlaying;
                    EvaluateAndBroadcastLocked(
                        forceEmit: tracked.SessionId == _activeSessionId || startedPlaying,
                        bypassDedup: bypassDedup,
                        syncAppVolumeOnActive: startedPlaying && tracked.SessionId == _activeSessionId);
                }

                if (scheduleArtRetry)
                {
                    ScheduleArtRetry(session, session.Id, artSignature, retryGen, staleArtForRetry);
                }
            }
            catch { }
        }

        private static string? ReadThumbnailDataUrl(GlobalSystemMediaTransportControlsSessionMediaProperties? mediaProperties)
        {
            try
            {
                if (mediaProperties?.Thumbnail == null) return null;
                using var stream = mediaProperties.Thumbnail.OpenReadAsync().GetAwaiter().GetResult();
                using var memStream = new MemoryStream();
                using (var buffer = stream.AsStreamForRead())
                {
                    buffer.CopyTo(memStream);
                }
                var bytes = memStream.ToArray();
                if (bytes.Length == 0) return null;

                string mime = (!string.IsNullOrWhiteSpace(stream.ContentType) &&
                               stream.ContentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase))
                    ? stream.ContentType
                    : "image/jpeg";
                return $"data:{mime};base64," + Convert.ToBase64String(bytes);
            }
            catch
            {
                return null;
            }
        }

        private static void ScheduleArtRetry(MediaSession session, string sessionId, string expectedSignature, int expectedGen, string? staleArtBase64)
        {
            _ = Task.Run(async () =>
            {
                int[] delaysMs = { 400, 800 }; // ~400ms and ~1200ms cumulative
                foreach (int delay in delaysMs)
                {
                    await Task.Delay(delay);
                    lock (_lock)
                    {
                        if (!_sessions.TryGetValue(sessionId, out var current)) return;
                        if (current.ArtRetryGeneration != expectedGen) return;
                        if (!string.Equals(current.ArtCacheKey, expectedSignature, StringComparison.Ordinal)) return;
                    }

                    try
                    {
                        var mediaProps = session.ControlSession.TryGetMediaPropertiesAsync().GetAwaiter().GetResult();
                        string? freshArt = ReadThumbnailDataUrl(mediaProps);
                        if (!string.IsNullOrEmpty(freshArt) &&
                            !string.Equals(freshArt, staleArtBase64, StringComparison.Ordinal))
                        {
                            lock (_lock)
                            {
                                if (!_sessions.TryGetValue(sessionId, out var current)) return;
                                if (current.ArtRetryGeneration != expectedGen) return;
                                if (!string.Equals(current.ArtCacheKey, expectedSignature, StringComparison.Ordinal)) return;

                                current.ArtBase64 = freshArt;
                                current.ArtRetryGeneration++;
                                EvaluateAndBroadcastLocked(forceEmit: true, bypassDedup: true);
                            }
                            return;
                        }
                    }
                    catch { }
                }
            });
        }

        private static bool IsPlatformEnabled(string platform)
        {
            return _enabledPlatforms.Contains(platform);
        }

        private static TrackedSession? SelectActiveSessionLocked()
        {
            var candidates = _sessions.Values
                .Where(s => !string.IsNullOrWhiteSpace(s.Title) && IsPlatformEnabled(s.Platform))
                .ToList();

            if (candidates.Count == 0)
            {
                return null;
            }

            if (_switchMode.Equals("pinned", StringComparison.OrdinalIgnoreCase) &&
                !string.IsNullOrWhiteSpace(_pinnedPlatform) &&
                !_pinnedPlatform.Equals("auto", StringComparison.OrdinalIgnoreCase))
            {
                var pinned = candidates
                    .Where(s => s.Platform.Equals(_pinnedPlatform, StringComparison.OrdinalIgnoreCase))
                    .OrderByDescending(s => s.IsPlaying)
                    .ThenByDescending(s => s.LastActivityUtc)
                    .FirstOrDefault();
                return pinned;
            }

            // Respect manual session switch while it's playing or nothing else is playing
            if (!string.IsNullOrWhiteSpace(_manualSessionId))
            {
                var manual = candidates.FirstOrDefault(s => s.SessionId.Equals(_manualSessionId, StringComparison.OrdinalIgnoreCase));
                if (manual != null)
                {
                    bool anyOtherPlaying = candidates.Any(s => !s.SessionId.Equals(_manualSessionId, StringComparison.OrdinalIgnoreCase) && s.IsPlaying);
                    if (manual.IsPlaying || !anyOtherPlaying)
                    {
                        return manual;
                    }
                }
            }

            // Auto mode: Playing sessions always take precedence over paused sessions
            var playing = candidates.Where(s => s.IsPlaying).ToList();
            if (playing.Count > 0)
            {
                if (!string.IsNullOrWhiteSpace(_activeSessionId))
                {
                    var currentPlaying = playing.FirstOrDefault(s => s.SessionId.Equals(_activeSessionId, StringComparison.OrdinalIgnoreCase));
                    if (currentPlaying != null)
                    {
                        return currentPlaying;
                    }
                }

                return playing
                    .OrderByDescending(s => PlatformPriority.GetValueOrDefault(s.Platform, 50))
                    .ThenByDescending(s => s.LastActivityUtc)
                    .First();
            }

            // Nothing playing: keep active session if still valid
            if (!string.IsNullOrWhiteSpace(_activeSessionId))
            {
                var current = candidates.FirstOrDefault(s => s.SessionId.Equals(_activeSessionId, StringComparison.OrdinalIgnoreCase));
                if (current != null)
                {
                    return current;
                }
            }

            return candidates
                .OrderByDescending(s => s.LastActivityUtc)
                .ThenByDescending(s => PlatformPriority.GetValueOrDefault(s.Platform, 50))
                .First();
        }

        private static void EvaluateAndBroadcastLocked(bool forceEmit = false, bool bypassDedup = false, bool syncAppVolumeOnActive = false)
        {
            var previousActiveId = _activeSessionId;
            var selected = SelectActiveSessionLocked();
            _activeSessionId = selected?.SessionId;

            bool activeChanged = !string.Equals(previousActiveId, _activeSessionId, StringComparison.OrdinalIgnoreCase);

            if (!forceEmit && !activeChanged)
            {
                return;
            }

            var availableSessions = _sessions.Values
                .Where(s => !string.IsNullOrWhiteSpace(s.Title))
                .OrderByDescending(s => s.IsPlaying)
                .ThenByDescending(s => PlatformPriority.GetValueOrDefault(s.Platform, 50))
                .Select(s => new
                {
                    sessionId = s.SessionId,
                    platform = s.Platform,
                    appName = s.AppName,
                    title = s.Title,
                    artist = s.Artist,
                    isPlaying = s.IsPlaying,
                    enabled = IsPlatformEnabled(s.Platform)
                })
                .ToList();

            string sessionsSummary = string.Join(";", availableSessions.Select(s => $"{s.sessionId}:{s.title}:{s.isPlaying}:{s.enabled}"));

            if (selected == null)
            {
                string noSessFingerprint = $"noSession|{sessionsSummary}";
                if (bypassDedup || !_hasEmittedState || !string.Equals(noSessFingerprint, _lastEmittedFingerprint, StringComparison.Ordinal))
                {
                    _hasEmittedState = true;
                    _lastEmittedFingerprint = noSessFingerprint;
                    _lastEmittedIsPlaying = false;
                    _lastEmittedPositionMs = 0;
                    _lastEmittedUtc = DateTime.UtcNow;
                    SystemAudio.WriteJson(new
                    {
                        type = "noSession",
                        availableSessions
                    });
                }
                return;
            }

            int artLen = selected.ArtBase64?.Length ?? 0;
            string artTail = artLen > 16 ? selected.ArtBase64!.Substring(artLen - 16) : (selected.ArtBase64 ?? "");
            string fingerprint = string.Join("|",
                "nowPlaying",
                selected.SessionId,
                selected.Platform,
                selected.AppName,
                selected.Title,
                selected.Artist,
                selected.Album,
                artLen,
                artTail,
                selected.IsPlaying,
                Math.Round(selected.DurationMs),
                selected.CanSeek,
                selected.CanShuffle,
                selected.CanRepeat,
                selected.ShuffleState,
                selected.RepeatState,
                sessionsSummary);

            double expectedPos = _lastEmittedIsPlaying
                ? _lastEmittedPositionMs + Math.Max(0, (DateTime.UtcNow - _lastEmittedUtc).TotalMilliseconds)
                : _lastEmittedPositionMs;
            bool positionJumped = Math.Abs(selected.PositionMs - expectedPos) > 1200;

            bool shouldEmit = bypassDedup ||
                              !_hasEmittedState ||
                              activeChanged ||
                              positionJumped ||
                              !string.Equals(fingerprint, _lastEmittedFingerprint, StringComparison.Ordinal);

            if (shouldEmit)
            {
                _hasEmittedState = true;
                _lastEmittedFingerprint = fingerprint;
                _lastEmittedIsPlaying = selected.IsPlaying;
                _lastEmittedPositionMs = selected.PositionMs;
                _lastEmittedUtc = DateTime.UtcNow;

                var state = new
                {
                    type = "nowPlaying",
                    sessionId = selected.SessionId,
                    platform = selected.Platform,
                    appName = selected.AppName,
                    processName = selected.ProcessCandidates.FirstOrDefault() ?? "",
                    title = selected.Title,
                    artist = selected.Artist,
                    album = selected.Album,
                    artBase64 = selected.ArtBase64,
                    isPlaying = selected.IsPlaying,
                    positionMs = selected.PositionMs,
                    durationMs = selected.DurationMs,
                    canSeek = selected.CanSeek,
                    canShuffle = selected.CanShuffle,
                    canRepeat = selected.CanRepeat,
                    shuffleState = selected.ShuffleState,
                    repeatState = selected.RepeatState,
                    availableSessions
                };

                SystemAudio.WriteJson(state);
            }

            if (activeChanged || syncAppVolumeOnActive)
            {
                int vol = SystemAudio.GetProcessVolume(selected.ProcessCandidates);
                if (vol >= 0)
                {
                    SystemAudio.WriteJson(new
                    {
                        type = "appVolume",
                        volume = vol,
                        platform = selected.Platform,
                        appName = selected.AppName
                    });
                }
            }
        }

        private static string MapAutoRepeatMode(Windows.Media.MediaPlaybackAutoRepeatMode? mode)
        {
            return mode switch
            {
                Windows.Media.MediaPlaybackAutoRepeatMode.Track => "track",
                Windows.Media.MediaPlaybackAutoRepeatMode.List => "context",
                _ => "off",
            };
        }

        private static (string platform, string appName, string[] processCandidates) ClassifySession(
            string sessionId,
            string title,
            string artist,
            string album)
        {
            string id = (sessionId ?? "").ToLowerInvariant();

            // 1. Spotify (Desktop / Store / PWA)
            if (id.Contains("spotify") || id.Contains("pjibgclleladliembfgfagdaldikeohf"))
            {
                if (id.Contains("pjibgclleladliembfgfagdaldikeohf"))
                {
                    string? pwaBrowser = DetectBrowserProcess(id);
                    if (pwaBrowser != null)
                    {
                        return ("spotify", "Spotify Web", GetBrowserProcessCandidates(pwaBrowser));
                    }
                    return ("spotify", "Spotify Web", new[]
                    {
                        "chrome", "chrome_proxy", "msedge", "msedge_proxy", "brave",
                        "Spotify", "SpotifyAB.SpotifyMusic"
                    });
                }
                return ("spotify", "Spotify", new[] { "Spotify", "SpotifyAB.SpotifyMusic" });
            }

            // 2. YouTube Music Desktop Apps & Official Chrome/Edge/Brave PWA
            if (id.Contains("youtube-music") ||
                id.Contains("youtubemusic") ||
                id.Contains("ytmusic") ||
                id.Contains("ytmdesktop") ||
                id.Contains("peardesktop") ||
                id.Contains("th-ch") ||
                id.Contains("cinhimbnkkaeohfgghhklpknlkffj"))
            {
                string? pwaBrowser = DetectBrowserProcess(id);
                if (pwaBrowser != null)
                {
                    return ("ytmusic", "YouTube Music", GetBrowserProcessCandidates(pwaBrowser));
                }
                if (id.Contains("cinhimbnkkaeohfgghhklpknlkffj"))
                {
                    return ("ytmusic", "YouTube Music", new[]
                    {
                        "chrome", "chrome_proxy", "msedge", "msedge_proxy", "brave"
                    });
                }
                return ("ytmusic", "YouTube Music", new[]
                {
                    "YouTube Music", "YouTubeMusic", "PearDesktop", "Pear Desktop", "ytmdesktop",
                    "YouTube Music Desktop App", "com.github.th-ch.youtube-music", "msedgewebview2", "electron"
                });
            }

            // 3. Apple Music / iTunes
            if (id.Contains("applemusic") || id.Contains("apple.music") || id.Contains("appleinc.applemusic") || id.Contains("itunes"))
            {
                return ("applemusic", "Apple Music", new[] { "AppleMusic", "Apple Music", "AppleInc.AppleMusicWin", "iTunes" });
            }

            // 4. TIDAL
            if (id.Contains("tidal"))
            {
                return ("tidal", "TIDAL", new[] { "TIDAL", "TIDALPlayer" });
            }

            // 5. Deezer
            if (id.Contains("deezer"))
            {
                return ("deezer", "Deezer", new[] { "Deezer", "DeezerMusic" });
            }

            // 6. SoundCloud
            if (id.Contains("soundcloud"))
            {
                return ("soundcloud", "SoundCloud", new[] { "SoundCloud" });
            }

            // 7. Amazon Music
            if (id.Contains("amazonmusic") || id.Contains("amazon.music") || id.Contains("amznmusic"))
            {
                return ("amazonmusic", "Amazon Music", new[] { "Amazon Music", "AmazonMusic" });
            }

            // 8. Browsers (detect YouTube Music, YouTube, SoundCloud, Spotify Web, etc. via window title & metadata)
            string? browserProc = DetectBrowserProcess(id);
            if (browserProc != null)
            {
                string browserDisplay = FormatBrowserName(browserProc);
                string[] browserCandidates = GetBrowserProcessCandidates(browserProc);
                var browserWindows = GetWindowTitlesForProcess(browserProc);

                // Check window titles first (most accurate when tab is active or in its own window)
                foreach (var winTitle in browserWindows)
                {
                    string wt = winTitle.ToLowerInvariant();
                    if (wt.Contains("youtube music"))
                        return ("ytmusic", "YouTube Music", browserCandidates);
                    if (wt.Contains("soundcloud"))
                        return ("soundcloud", "SoundCloud", browserCandidates);
                    if (wt.Contains("spotify"))
                        return ("spotify", "Spotify Web", browserCandidates);
                    if (wt.Contains("apple music"))
                        return ("applemusic", "Apple Music", browserCandidates);
                    if (wt.Contains("tidal"))
                        return ("tidal", "TIDAL", browserCandidates);
                    if (wt.Contains("deezer"))
                        return ("deezer", "Deezer", browserCandidates);
                    if (wt.Contains("amazon music"))
                        return ("amazonmusic", "Amazon Music", browserCandidates);
                }

                // Metadata heuristics (works even when YT Music tab is in the background!)
                if (title.EndsWith(" - YouTube Music", StringComparison.OrdinalIgnoreCase))
                {
                    return ("ytmusic", "YouTube Music", browserCandidates);
                }
                if (artist.EndsWith(" - Topic", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(album))
                {
                    return ("ytmusic", "YouTube Music", browserCandidates);
                }

                foreach (var winTitle in browserWindows)
                {
                    if (winTitle.Contains("- YouTube", StringComparison.OrdinalIgnoreCase))
                    {
                        return ("youtube", "YouTube", browserCandidates);
                    }
                }

                if (title.EndsWith(" - YouTube", StringComparison.OrdinalIgnoreCase))
                {
                    return ("youtube", "YouTube", browserCandidates);
                }

                return ("browser", browserDisplay, browserCandidates);
            }

            // 9. Local / Desktop Media Players
            if (id.Contains("vlc")) return ("local", "VLC", new[] { "vlc" });
            if (id.Contains("foobar2000")) return ("local", "foobar2000", new[] { "foobar2000" });
            if (id.Contains("musicbee")) return ("local", "MusicBee", new[] { "MusicBee" });
            if (id.Contains("plexamp")) return ("local", "Plexamp", new[] { "Plexamp" });
            if (id.Contains("aimp")) return ("local", "AIMP", new[] { "AIMP" });
            if (id.Contains("zunemusic") || id.Contains("mediaplayer")) return ("local", "Media Player", new[] { "Microsoft.Media.Player", "Music.UI", "Microsoft.ZuneMusic" });
            if (id.Contains("potplayer")) return ("local", "PotPlayer", new[] { "PotPlayerMini64", "PotPlayer64", "PotPlayer" });
            if (id.Contains("winamp")) return ("local", "Winamp", new[] { "winamp" });
            if (id.Contains("dopamine")) return ("local", "Dopamine", new[] { "Dopamine" });
            if (id.Contains("mpv")) return ("local", "mpv", new[] { "mpv" });

            // Generic fallback
            string fallbackProc = ExtractCleanProcessName(sessionId ?? "");
            string fallbackName = string.IsNullOrWhiteSpace(fallbackProc) ? "Media Player" : fallbackProc;
            return ("local", fallbackName, BuildFallbackCandidates(sessionId ?? "", fallbackProc));
        }

        private static string[] GetBrowserProcessCandidates(string browserProc)
        {
            return browserProc.ToLowerInvariant() switch
            {
                "chrome" => new[] { "chrome", "chrome_proxy" },
                "msedge" => new[] { "msedge", "msedge_proxy", "msedgewebview2" },
                _ => new[] { browserProc }
            };
        }

        private static string[] BuildFallbackCandidates(string sessionId, string fallbackProc)
        {
            var list = new List<string>();
            if (!string.IsNullOrWhiteSpace(fallbackProc))
            {
                list.Add(fallbackProc);
            }
            if (!string.IsNullOrWhiteSpace(sessionId))
            {
                string trimmed = sessionId.Trim();
                int bang = trimmed.IndexOf('!');
                string beforeBang = bang > 0 ? trimmed.Substring(0, bang) : trimmed;
                int underscore = beforeBang.IndexOf('_');
                string pkg = underscore > 0 ? beforeBang.Substring(0, underscore) : beforeBang;
                if (!string.IsNullOrWhiteSpace(pkg) && !list.Contains(pkg, StringComparer.OrdinalIgnoreCase))
                {
                    list.Add(pkg);
                }
            }
            return list.ToArray();
        }

        private static string? DetectBrowserProcess(string lowerId)
        {
            if (lowerId.Contains("chrome")) return "chrome";
            if (lowerId.Contains("msedge") || lowerId.Contains("microsoftedge") || lowerId.Contains("edge.exe")) return "msedge";
            if (lowerId.Contains("brave")) return "brave";
            if (lowerId.Contains("firefox") || lowerId.Contains("308046b0af4a39cb")) return "firefox";
            if (lowerId.Contains("opera")) return "opera";
            if (lowerId.Contains("vivaldi")) return "vivaldi";
            if (lowerId.Contains("arc")) return "Arc";
            if (lowerId.Contains("zen")) return "zen";
            if (lowerId.Contains("waterfox")) return "waterfox";
            return null;
        }

        private static string FormatBrowserName(string proc)
        {
            return proc.ToLowerInvariant() switch
            {
                "chrome" => "Chrome",
                "msedge" => "Edge",
                "brave" => "Brave",
                "firefox" => "Firefox",
                "opera" => "Opera",
                "vivaldi" => "Vivaldi",
                "arc" => "Arc",
                "zen" => "Zen",
                "waterfox" => "Waterfox",
                _ => "Browser"
            };
        }

        private static string ExtractCleanProcessName(string sessionId)
        {
            if (string.IsNullOrWhiteSpace(sessionId)) return "";
            string s = sessionId.Trim();
            if (s.Contains('\\') || s.Contains('/'))
            {
                try { return Path.GetFileNameWithoutExtension(s); } catch { }
            }
            int bang = s.IndexOf('!');
            if (bang > 0) s = s.Substring(0, bang);
            int underscore = s.IndexOf('_');
            if (underscore > 0 && s.Contains('.')) s = s.Substring(0, underscore);
            if (s.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
            {
                s = s.Substring(0, s.Length - 4);
            }
            int lastDot = s.LastIndexOf('.');
            if (lastDot > 0 && lastDot < s.Length - 1)
            {
                s = s.Substring(lastDot + 1);
            }
            return s;
        }

        private static List<string> GetWindowTitlesForProcess(string processName)
        {
            var titles = new List<string>();
            System.Diagnostics.Process[]? procs = null;
            try
            {
                var pids = new HashSet<uint>();
                procs = System.Diagnostics.Process.GetProcessesByName(processName);
                foreach (var p in procs)
                {
                    try { pids.Add((uint)p.Id); } catch { }
                }
                if (pids.Count == 0) return titles;

                EnumWindows((hWnd, lParam) =>
                {
                    if (!IsWindowVisible(hWnd)) return true;
                    GetWindowThreadProcessId(hWnd, out uint winPid);
                    if (!pids.Contains(winPid)) return true;
                    int len = GetWindowTextLength(hWnd);
                    if (len <= 0) return true;
                    var sb = new StringBuilder(len + 1);
                    GetWindowText(hWnd, sb, sb.Capacity);
                    string t = sb.ToString();
                    if (!string.IsNullOrWhiteSpace(t)) titles.Add(t);
                    return true;
                }, IntPtr.Zero);
            }
            catch { }
            finally
            {
                if (procs != null)
                {
                    foreach (var p in procs)
                    {
                        try { p.Dispose(); } catch { }
                    }
                }
            }
            return titles;
        }

        private static (string title, string artist) NormalizeMetadata(string platform, string title, string artist)
        {
            string t = (title ?? "").Trim();
            string a = (artist ?? "").Trim();

            if (platform == "ytmusic" || platform == "youtube")
            {
                t = Regex.Replace(t, @"\s*-\s*YouTube Music$", "", RegexOptions.IgnoreCase).Trim();
                t = Regex.Replace(t, @"\s*-\s*YouTube$", "", RegexOptions.IgnoreCase).Trim();
                a = Regex.Replace(a, @"\s*-\s*Topic$", "", RegexOptions.IgnoreCase).Trim();
            }

            return (t, a);
        }

        private static async Task ReadStdin()
        {
            using var reader = new StreamReader(Console.OpenStandardInput());
            string? line;
            while ((line = await reader.ReadLineAsync()) != null)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;

                try
                {
                    using JsonDocument doc = JsonDocument.Parse(line);
                    if (!doc.RootElement.TryGetProperty("cmd", out var cmdProp) || cmdProp.ValueKind != JsonValueKind.String)
                        continue;
                    var cmd = cmdProp.GetString();

                    if (cmd == "getAudioDevices")
                    {
                        SystemAudio.BroadcastAudioDevices();
                        continue;
                    }
                    if (cmd == "setAudioDevice")
                    {
                        string? deviceId = null;
                        if (doc.RootElement.TryGetProperty("deviceId", out var devIdProp) &&
                            devIdProp.ValueKind == JsonValueKind.String)
                        {
                            deviceId = devIdProp.GetString();
                        }
                        if (!string.IsNullOrWhiteSpace(deviceId))
                        {
                            SystemAudio.SetDefaultAudioDevice(deviceId);
                        }
                        SystemAudio.BroadcastAudioDevices();
                        SystemAudio.BroadcastCurrentVolume();
                        continue;
                    }
                    if (cmd == "getSystemVolume")
                    {
                        SystemAudio.BroadcastCurrentVolume();
                        continue;
                    }
                    if (cmd == "setSystemVolume")
                    {
                        if (doc.RootElement.TryGetProperty("volume", out var volProp))
                        {
                            SystemAudio.SetVolume(volProp.GetInt32());
                        }
                        continue;
                    }
                    if (cmd == "setSystemMute")
                    {
                        if (doc.RootElement.TryGetProperty("isMuted", out var muteProp))
                        {
                            SystemAudio.SetMute(muteProp.GetBoolean());
                        }
                        continue;
                    }
                    if (cmd == "setPlatformConfig")
                    {
                        lock (_lock)
                        {
                            if (doc.RootElement.TryGetProperty("switchMode", out var modeProp))
                            {
                                _switchMode = modeProp.GetString() ?? "auto";
                            }
                            if (doc.RootElement.TryGetProperty("pinnedPlatform", out var pinProp))
                            {
                                _pinnedPlatform = pinProp.GetString() ?? "auto";
                            }
                            if (doc.RootElement.TryGetProperty("enabledPlatforms", out var enabledProp) &&
                                enabledProp.ValueKind == JsonValueKind.Array)
                            {
                                var next = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                                foreach (var item in enabledProp.EnumerateArray())
                                {
                                    var p = item.GetString();
                                    if (!string.IsNullOrWhiteSpace(p)) next.Add(p);
                                }
                                _enabledPlatforms = next;
                            }
                            EvaluateAndBroadcastLocked(forceEmit: true, bypassDedup: true);
                        }
                        continue;
                    }
                    if (cmd == "switchSession")
                    {
                        if (doc.RootElement.TryGetProperty("sessionId", out var sidProp))
                        {
                            string? sid = sidProp.GetString();
                            lock (_lock)
                            {
                                if (!string.IsNullOrWhiteSpace(sid) && _sessions.ContainsKey(sid))
                                {
                                    _manualSessionId = sid;
                                    _activeSessionId = sid;
                                    EvaluateAndBroadcastLocked(forceEmit: true, bypassDedup: true);
                                }
                            }
                        }
                        continue;
                    }
                    if (cmd == "getSpotifyVolume" || cmd == "getAppVolume")
                    {
                        bool isLegacySpotifyCmd = string.Equals(cmd, "getSpotifyVolume", StringComparison.Ordinal);
                        string[] candidates = Array.Empty<string>();
                        string platform = "";
                        string appName = "";
                        lock (_lock)
                        {
                            if (_activeSessionId != null && _sessions.TryGetValue(_activeSessionId, out var active) && active.ProcessCandidates.Length > 0)
                            {
                                candidates = active.ProcessCandidates;
                                platform = active.Platform;
                                appName = active.AppName;
                            }
                        }
                        if (candidates.Length == 0 && isLegacySpotifyCmd)
                        {
                            candidates = new[] { "Spotify", "SpotifyAB.SpotifyMusic" };
                            platform = "spotify";
                            appName = "Spotify";
                        }
                        int vol = candidates.Length > 0 ? SystemAudio.GetProcessVolume(candidates) : -1;
                        SystemAudio.WriteJson(new { type = "appVolume", volume = vol, platform, appName });
                        continue;
                    }
                    if (cmd == "setSpotifyVolume" || cmd == "setAppVolume")
                    {
                        if (doc.RootElement.TryGetProperty("volume", out var volProp) &&
                            volProp.ValueKind == JsonValueKind.Number)
                        {
                            bool isLegacySpotifyCmd = string.Equals(cmd, "setSpotifyVolume", StringComparison.Ordinal);
                            int targetVol = Math.Clamp((int)Math.Round(volProp.GetDouble()), 0, 100);
                            string[] candidates = Array.Empty<string>();
                            string platform = "";
                            lock (_lock)
                            {
                                if (_activeSessionId != null && _sessions.TryGetValue(_activeSessionId, out var active) && active.ProcessCandidates.Length > 0)
                                {
                                    candidates = active.ProcessCandidates;
                                    platform = active.Platform;
                                }
                            }
                            if (candidates.Length == 0 && isLegacySpotifyCmd)
                            {
                                candidates = new[] { "Spotify", "SpotifyAB.SpotifyMusic" };
                                platform = "spotify";
                            }
                            bool ok = candidates.Length > 0 && SystemAudio.SetProcessVolume(candidates, targetVol);
                            SystemAudio.WriteJson(new { type = "appVolumeResult", success = ok, volume = targetVol, platform });
                        }
                        continue;
                    }

                    TrackedSession? activeTracked = null;
                    lock (_lock)
                    {
                        if (_activeSessionId != null)
                        {
                            _sessions.TryGetValue(_activeSessionId, out activeTracked);
                        }
                    }
                    if (activeTracked == null) continue;

                    var session = activeTracked.Session;
                    switch (cmd)
                    {
                        case "playPause":
                            await session.ControlSession.TryTogglePlayPauseAsync();
                            break;
                        case "play":
                            await session.ControlSession.TryPlayAsync();
                            break;
                        case "pause":
                            await session.ControlSession.TryPauseAsync();
                            break;
                        case "next":
                            await session.ControlSession.TrySkipNextAsync();
                            break;
                        case "previous":
                            await session.ControlSession.TrySkipPreviousAsync();
                            break;
                        case "seek":
                            if (activeTracked.CanSeek &&
                                doc.RootElement.TryGetProperty("positionMs", out var posProp) &&
                                posProp.ValueKind == JsonValueKind.Number)
                            {
                                double posMs = Math.Max(0, posProp.GetDouble());
                                if (activeTracked.DurationMs > 0)
                                {
                                    posMs = Math.Min(posMs, activeTracked.DurationMs);
                                }
                                long targetTicks = (long)((activeTracked.StartTimeMs + posMs) * 10000.0);
                                await session.ControlSession.TryChangePlaybackPositionAsync(targetTicks);
                                await Task.Delay(80);
                                RefreshSessionState(session, invalidateArt: false, bypassDedup: true);
                            }
                            break;
                        case "setShuffle":
                            {
                                bool targetShuffle = !activeTracked.ShuffleState;
                                if (doc.RootElement.TryGetProperty("state", out var shuffleProp))
                                {
                                    if (shuffleProp.ValueKind == JsonValueKind.True || shuffleProp.ValueKind == JsonValueKind.False)
                                    {
                                        targetShuffle = shuffleProp.GetBoolean();
                                    }
                                    else if (shuffleProp.ValueKind == JsonValueKind.String &&
                                             bool.TryParse(shuffleProp.GetString(), out bool parsed))
                                    {
                                        targetShuffle = parsed;
                                    }
                                }
                                await session.ControlSession.TryChangeShuffleActiveAsync(targetShuffle);
                                RefreshSessionState(session, invalidateArt: false, bypassDedup: true);
                            }
                            break;
                        case "setRepeat":
                            {
                                string modeStr = "off";
                                if (doc.RootElement.TryGetProperty("state", out var repeatProp) &&
                                    repeatProp.ValueKind == JsonValueKind.String)
                                {
                                    modeStr = (repeatProp.GetString() ?? "off").Trim().ToLowerInvariant();
                                }
                                var targetMode = modeStr switch
                                {
                                    "track" => Windows.Media.MediaPlaybackAutoRepeatMode.Track,
                                    "context" => Windows.Media.MediaPlaybackAutoRepeatMode.List,
                                    "list" => Windows.Media.MediaPlaybackAutoRepeatMode.List,
                                    _ => Windows.Media.MediaPlaybackAutoRepeatMode.None
                                };
                                await session.ControlSession.TryChangeAutoRepeatModeAsync(targetMode);
                                RefreshSessionState(session, invalidateArt: false, bypassDedup: true);
                            }
                            break;
                    }
                }
                catch { }
            }
        }
    }
}
