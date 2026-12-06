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
        public bool IsPlaying { get; set; }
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
                EvaluateAndBroadcastLocked(forceEmit: true);
            }

            // Start listening on stdin
            _ = Task.Run(ReadStdin);

            // Keep alive
            await Task.Delay(-1);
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

                EvaluateAndBroadcastLocked(forceEmit: true);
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

        private static void RefreshSessionState(MediaSession session, bool invalidateArt, bool markActivity = false)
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

                bool isPlaying = playbackInfo?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
                bool canSeek = playbackInfo?.Controls?.IsPlaybackPositionEnabled ?? false;
                bool canShuffle = playbackInfo?.Controls?.IsShuffleEnabled ?? false;
                bool canRepeat = playbackInfo?.Controls?.IsRepeatEnabled ?? false;
                bool shuffleState = playbackInfo?.IsShuffleActive ?? false;
                string repeatState = MapAutoRepeatMode(playbackInfo?.AutoRepeatMode);

                double basePos = timelineProperties.Position.TotalMilliseconds;
                if (isPlaying && timelineProperties.LastUpdatedTime > DateTimeOffset.MinValue)
                {
                    var diff = (DateTimeOffset.UtcNow - timelineProperties.LastUpdatedTime).TotalMilliseconds;
                    if (diff > 0 && diff < 86400000)
                    {
                        basePos += diff;
                    }
                }
                double durationMs = Math.Max(0, timelineProperties.EndTime.TotalMilliseconds);
                if (durationMs > 0 && basePos > durationMs)
                {
                    basePos = durationMs;
                }

                string artSignature = $"{rawTitle}:::{rawArtist}:::{rawAlbum}";
                string? existingArt = null;
                bool needsArtFetch = invalidateArt;

                lock (_lock)
                {
                    if (_sessions.TryGetValue(session.Id, out var existing))
                    {
                        existingArt = existing.ArtBase64;
                        if (existing.ArtCacheKey != artSignature)
                        {
                            needsArtFetch = true;
                        }
                    }
                }

                string? artBase64 = existingArt;
                if (needsArtFetch)
                {
                    artBase64 = null;
                    try
                    {
                        if (mediaProperties?.Thumbnail != null)
                        {
                            var stream = mediaProperties.Thumbnail.OpenReadAsync().GetAwaiter().GetResult();
                            using var memStream = new MemoryStream();
                            using (var buffer = stream.AsStreamForRead())
                            {
                                buffer.CopyTo(memStream);
                            }
                            var bytes = memStream.ToArray();
                            if (bytes.Length > 0)
                            {
                                artBase64 = "data:image/jpeg;base64," + Convert.ToBase64String(bytes);
                            }
                        }
                    }
                    catch { }
                }

                lock (_lock)
                {
                    if (!_sessions.TryGetValue(session.Id, out var tracked)) return;

                    bool wasPlaying = tracked.IsPlaying;
                    bool trackChanged = tracked.Title != cleanTitle || tracked.Artist != cleanArtist;

                    tracked.Platform = platform;
                    tracked.AppName = appName;
                    tracked.ProcessCandidates = processCandidates;
                    tracked.Title = cleanTitle;
                    tracked.Artist = cleanArtist;
                    tracked.Album = rawAlbum;
                    tracked.ArtBase64 = artBase64;
                    tracked.ArtCacheKey = artSignature;
                    tracked.IsPlaying = isPlaying;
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

                    EvaluateAndBroadcastLocked(forceEmit: tracked.SessionId == _activeSessionId || (!wasPlaying && isPlaying));
                }
            }
            catch { }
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

        private static void EvaluateAndBroadcastLocked(bool forceEmit = false)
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

            if (selected == null)
            {
                SystemAudio.WriteJson(new
                {
                    type = "noSession",
                    availableSessions
                });
                return;
            }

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

            if (activeChanged)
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
                return ("spotify", "Spotify", new[] { "Spotify" });
            }

            // 2. YouTube Music Desktop Apps & Official Chrome/Edge PWA
            if (id.Contains("youtube-music") ||
                id.Contains("youtubemusic") ||
                id.Contains("ytmusic") ||
                id.Contains("ytmdesktop") ||
                id.Contains("peardesktop") ||
                id.Contains("th-ch") ||
                id.Contains("cinhimbnkkaeohfgghhklpknlkffj"))
            {
                return ("ytmusic", "YouTube Music", new[]
                {
                    "YouTube Music", "YouTubeMusic", "PearDesktop", "ytmdesktop",
                    "YouTube Music Desktop App", "chrome", "msedge", "brave"
                });
            }

            // 3. Apple Music / iTunes
            if (id.Contains("applemusic") || id.Contains("apple.music") || id.Contains("itunes"))
            {
                return ("applemusic", "Apple Music", new[] { "AppleMusic", "iTunes" });
            }

            // 4. TIDAL
            if (id.Contains("tidal"))
            {
                return ("tidal", "TIDAL", new[] { "TIDAL", "TIDALPlayer" });
            }

            // 5. Deezer
            if (id.Contains("deezer"))
            {
                return ("deezer", "Deezer", new[] { "Deezer" });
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
                var browserWindows = GetWindowTitlesForProcess(browserProc);

                // Check window titles first (most accurate when tab is active or in its own window)
                foreach (var winTitle in browserWindows)
                {
                    string wt = winTitle.ToLowerInvariant();
                    if (wt.Contains("youtube music"))
                        return ("ytmusic", "YouTube Music", new[] { browserProc });
                    if (wt.Contains("soundcloud"))
                        return ("soundcloud", "SoundCloud", new[] { browserProc });
                    if (wt.Contains("spotify"))
                        return ("spotify", "Spotify Web", new[] { browserProc });
                    if (wt.Contains("apple music"))
                        return ("applemusic", "Apple Music", new[] { browserProc });
                    if (wt.Contains("tidal"))
                        return ("tidal", "TIDAL", new[] { browserProc });
                    if (wt.Contains("deezer"))
                        return ("deezer", "Deezer", new[] { browserProc });
                    if (wt.Contains("amazon music"))
                        return ("amazonmusic", "Amazon Music", new[] { browserProc });
                }

                // Metadata heuristics (works even when YT Music tab is in the background!)
                if (title.EndsWith(" - YouTube Music", StringComparison.OrdinalIgnoreCase))
                {
                    return ("ytmusic", "YouTube Music", new[] { browserProc });
                }
                if (artist.EndsWith(" - Topic", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(album))
                {
                    return ("ytmusic", "YouTube Music", new[] { browserProc });
                }

                foreach (var winTitle in browserWindows)
                {
                    if (winTitle.Contains("- YouTube", StringComparison.OrdinalIgnoreCase))
                    {
                        return ("youtube", "YouTube", new[] { browserProc });
                    }
                }

                if (title.EndsWith(" - YouTube", StringComparison.OrdinalIgnoreCase))
                {
                    return ("youtube", "YouTube", new[] { browserProc });
                }

                return ("browser", browserDisplay, new[] { browserProc });
            }

            // 9. Local / Desktop Media Players
            if (id.Contains("vlc")) return ("local", "VLC", new[] { "vlc" });
            if (id.Contains("foobar2000")) return ("local", "foobar2000", new[] { "foobar2000" });
            if (id.Contains("musicbee")) return ("local", "MusicBee", new[] { "MusicBee" });
            if (id.Contains("plexamp")) return ("local", "Plexamp", new[] { "Plexamp" });
            if (id.Contains("aimp")) return ("local", "AIMP", new[] { "AIMP" });
            if (id.Contains("zunemusic") || id.Contains("mediaplayer")) return ("local", "Media Player", new[] { "Microsoft.Media.Player", "Music.UI" });
            if (id.Contains("potplayer")) return ("local", "PotPlayer", new[] { "PotPlayerMini64", "PotPlayer64", "PotPlayer" });
            if (id.Contains("winamp")) return ("local", "Winamp", new[] { "winamp" });
            if (id.Contains("dopamine")) return ("local", "Dopamine", new[] { "Dopamine" });
            if (id.Contains("mpv")) return ("local", "mpv", new[] { "mpv" });

            // Generic fallback
            string fallbackProc = ExtractCleanProcessName(sessionId ?? "");
            string fallbackName = string.IsNullOrWhiteSpace(fallbackProc) ? "Media Player" : fallbackProc;
            return ("local", fallbackName, string.IsNullOrWhiteSpace(fallbackProc) ? Array.Empty<string>() : new[] { fallbackProc });
        }

        private static string? DetectBrowserProcess(string lowerId)
        {
            if (lowerId.Contains("chrome")) return "chrome";
            if (lowerId.Contains("msedge") || lowerId.Contains("edge")) return "msedge";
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
            int bang = s.IndexOf('!');
            if (bang > 0) s = s.Substring(0, bang);
            int underscore = s.IndexOf('_');
            if (underscore > 0 && s.Contains('.')) s = s.Substring(0, underscore);
            if (s.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
            {
                s = s.Substring(0, s.Length - 4);
            }
            int lastDot = s.LastIndexOf('.');
            if (lastDot > 0 && lastDot < s.Length - 1 && !s.Contains('\\'))
            {
                s = s.Substring(lastDot + 1);
            }
            return s;
        }

        private static List<string> GetWindowTitlesForProcess(string processName)
        {
            var titles = new List<string>();
            try
            {
                var pids = new HashSet<uint>();
                foreach (var p in System.Diagnostics.Process.GetProcessesByName(processName))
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
                            EvaluateAndBroadcastLocked(forceEmit: true);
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
                                    EvaluateAndBroadcastLocked(forceEmit: true);
                                }
                            }
                        }
                        continue;
                    }
                    if (cmd == "getSpotifyVolume" || cmd == "getAppVolume")
                    {
                        string[] candidates = new[] { "Spotify" };
                        string platform = "spotify";
                        string appName = "Spotify";
                        lock (_lock)
                        {
                            if (_activeSessionId != null && _sessions.TryGetValue(_activeSessionId, out var active) && active.ProcessCandidates.Length > 0)
                            {
                                candidates = active.ProcessCandidates;
                                platform = active.Platform;
                                appName = active.AppName;
                            }
                        }
                        int vol = SystemAudio.GetProcessVolume(candidates);
                        SystemAudio.WriteJson(new { type = "appVolume", volume = vol, platform, appName });
                        continue;
                    }
                    if (cmd == "setSpotifyVolume" || cmd == "setAppVolume")
                    {
                        if (doc.RootElement.TryGetProperty("volume", out var volProp))
                        {
                            int targetVol = volProp.GetInt32();
                            string[] candidates = new[] { "Spotify" };
                            string platform = "spotify";
                            lock (_lock)
                            {
                                if (_activeSessionId != null && _sessions.TryGetValue(_activeSessionId, out var active) && active.ProcessCandidates.Length > 0)
                                {
                                    candidates = active.ProcessCandidates;
                                    platform = active.Platform;
                                }
                            }
                            bool ok = SystemAudio.SetProcessVolume(candidates, targetVol);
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
                            if (activeTracked.CanSeek)
                            {
                                var posMs = doc.RootElement.GetProperty("positionMs").GetDouble();
                                await session.ControlSession.TryChangePlaybackPositionAsync((long)(posMs * 10000));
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
                                RefreshSessionState(session, invalidateArt: false);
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
                                RefreshSessionState(session, invalidateArt: false);
                            }
                            break;
                    }
                }
                catch { }
            }
        }
    }
}
