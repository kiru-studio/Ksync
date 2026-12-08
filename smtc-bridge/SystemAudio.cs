using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.Tasks;

namespace smtc_bridge
{
    [StructLayout(LayoutKind.Sequential)]
    internal struct PROPERTYKEY
    {
        public Guid fmtid;
        public uint pid;

        public PROPERTYKEY(Guid fmtid, uint pid)
        {
            this.fmtid = fmtid;
            this.pid = pid;
        }
    }

    [StructLayout(LayoutKind.Explicit)]
    internal struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(2)] public ushort wReserved1;
        [FieldOffset(4)] public ushort wReserved2;
        [FieldOffset(6)] public ushort wReserved3;
        [FieldOffset(8)] public IntPtr ptrVal;
        [FieldOffset(8)] public int intVal;
        [FieldOffset(8)] public uint uintVal;
        [FieldOffset(16)] public IntPtr extra;
    }

    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IAudioEndpointVolumeCallback pNotify);
        [PreserveSig] int UnregisterControlChangeNotify(IAudioEndpointVolumeCallback pNotify);
        [PreserveSig] int GetChannelCount(out uint pnChannelCount);
        [PreserveSig] int SetMasterVolumeLevel(float fLevelDB, IntPtr pguidEventContext);
        [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, IntPtr pguidEventContext);
        [PreserveSig] int GetMasterVolumeLevel(out float pfLevelDB);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
        [PreserveSig] int SetChannelVolumeLevel(uint nChannel, float fLevelDB, IntPtr pguidEventContext);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, IntPtr pguidEventContext);
        [PreserveSig] int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, IntPtr pguidEventContext);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
        [PreserveSig] int GetVolumeStepInfo(out uint pnStep, out uint pnStepCount);
        [PreserveSig] int VolumeStepUp(IntPtr pguidEventContext);
        [PreserveSig] int VolumeStepDown(IntPtr pguidEventContext);
        [PreserveSig] int QueryHardwareSupport(out uint pdwHardwareSupportMask);
        [PreserveSig] int GetVolumeRange(out float pflVolumeMindB, out float pflVolumeMaxdB, out float pflVolumeIncrementdB);
    }

    [Guid("657804FA-D6AD-4496-8560-E5D522730D73"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioEndpointVolumeCallback
    {
        [PreserveSig] int OnNotify(IntPtr pNotify);
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct AUDIO_VOLUME_NOTIFICATION_DATA
    {
        public Guid guidEventContext;
        [MarshalAs(UnmanagedType.Bool)]
        public bool bMuted;
        public float fMasterVolume;
        public uint nChannels;
    }

    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IPropertyStore
    {
        [PreserveSig] int GetCount(out uint cProps);
        [PreserveSig] int GetAt(uint iProp, out PROPERTYKEY pkey);
        [PreserveSig] int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        [PreserveSig] int SetValue(ref PROPERTYKEY key, ref PROPVARIANT propvar);
        [PreserveSig] int Commit();
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid id, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object? interfacePointer);
        [PreserveSig] int OpenPropertyStore(int stgmAccess, out IPropertyStore? properties);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string? id);
        [PreserveSig] int GetState(out int state);
    }

    [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out uint pcDevices);
        [PreserveSig] int Item(uint nDevice, out IMMDevice? ppDevice);
    }

    [Guid("7991EEC9-7E89-4D85-8390-6C703CEC60C0"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMNotificationClient
    {
        [PreserveSig] int OnDeviceStateChanged([MarshalAs(UnmanagedType.LPWStr)] string deviceId, int newState);
        [PreserveSig] int OnDeviceAdded([MarshalAs(UnmanagedType.LPWStr)] string deviceId);
        [PreserveSig] int OnDeviceRemoved([MarshalAs(UnmanagedType.LPWStr)] string deviceId);
        [PreserveSig] int OnDefaultDeviceChanged(int flow, int role, [MarshalAs(UnmanagedType.LPWStr)] string? defaultDeviceId);
        [PreserveSig] int OnPropertyValueChanged([MarshalAs(UnmanagedType.LPWStr)] string deviceId, PROPERTYKEY key);
    }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection? devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice? endpoint);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice? device);
        [PreserveSig] int RegisterEndpointNotificationCallback(IMMNotificationClient client);
        [PreserveSig] int UnregisterEndpointNotificationCallback(IMMNotificationClient client);
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    internal class MMDeviceEnumeratorComObject
    {
    }

    [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
    internal class PolicyConfigClientComObject
    {
    }

    [Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IPolicyConfig
    {
        [PreserveSig] int GetMixFormat([MarshalAs(UnmanagedType.LPWStr)] string pszDeviceName, IntPtr ppFormat);
        [PreserveSig] int GetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string pszDeviceName, int bDefault, IntPtr ppFormat);
        [PreserveSig] int ResetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string pszDeviceName);
        [PreserveSig] int SetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string pszDeviceName, IntPtr pEndpointFormat, IntPtr pMixFormat);
        [PreserveSig] int GetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string pszDeviceName, int bDefault, IntPtr pmftDefaultPeriod, IntPtr pmftMinimumPeriod);
        [PreserveSig] int SetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string pszDeviceName, IntPtr pmftPeriod);
        [PreserveSig] int GetShareMode([MarshalAs(UnmanagedType.LPWStr)] string pszDeviceName, IntPtr pMode);
        [PreserveSig] int SetShareMode([MarshalAs(UnmanagedType.LPWStr)] string pszDeviceName, IntPtr pMode);
        [PreserveSig] int GetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string pszDeviceName, int bStore, IntPtr key, IntPtr pv);
        [PreserveSig] int SetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string pszDeviceName, int bStore, IntPtr key, IntPtr pv);
        [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string wszDeviceId, int role);
        [PreserveSig] int SetEndpointVisibility([MarshalAs(UnmanagedType.LPWStr)] string wszDeviceId, int bVisible);
    }

    [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(IntPtr AudioSessionGuid, uint StreamFlags, out IntPtr SessionControl);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr AudioSessionGuid, uint StreamFlags, out IntPtr AudioVolume);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator? SessionEnum);
        [PreserveSig] int RegisterSessionNotification(IntPtr NewSession);
        [PreserveSig] int UnregisterSessionNotification(IntPtr NewSession);
        [PreserveSig] int RegisterDuckNotification(string sessionID, IntPtr duckNotification);
        [PreserveSig] int UnregisterDuckNotification(IntPtr duckNotification);
    }

    [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int SessionCount);
        [PreserveSig] int GetSession(int SessionIndex, out IAudioSessionControl? Session);
    }

    [Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioSessionControl
    {
        [PreserveSig] int GetState(out int pRetVal);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, IntPtr EventContext);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, IntPtr EventContext);
        [PreserveSig] int GetGroupingParam(out Guid pRetVal);
        [PreserveSig] int SetGroupingParam(ref Guid Override, IntPtr EventContext);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr NewNotifications);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr NewNotifications);
    }

    [Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int pRetVal);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, IntPtr EventContext);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, IntPtr EventContext);
        [PreserveSig] int GetGroupingParam(out Guid pRetVal);
        [PreserveSig] int SetGroupingParam(ref Guid Override, IntPtr EventContext);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr NewNotifications);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr NewNotifications);

        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetProcessId(out uint pRetVal);
        [PreserveSig] int IsSystemSoundsSession();
        [PreserveSig] int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);
    }

    [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ISimpleAudioVolume
    {
        [PreserveSig] int SetMasterVolume(float fLevel, IntPtr EventContext);
        [PreserveSig] int GetMasterVolume(out float pfLevel);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, IntPtr EventContext);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    }

    public sealed class AudioDeviceInfo
    {
        [JsonPropertyName("id")]
        public string Id { get; set; } = "";

        [JsonPropertyName("name")]
        public string Name { get; set; } = "";

        [JsonPropertyName("type")]
        public string Type { get; set; } = "speaker";

        [JsonPropertyName("isDefault")]
        public bool IsDefault { get; set; }
    }

    internal class AudioEndpointVolumeCallback : IAudioEndpointVolumeCallback
    {
        private readonly Action<int, bool> _onVolumeChanged;

        public AudioEndpointVolumeCallback(Action<int, bool> onVolumeChanged)
        {
            _onVolumeChanged = onVolumeChanged;
        }

        public int OnNotify(IntPtr pNotify)
        {
            try
            {
                if (pNotify != IntPtr.Zero)
                {
                    var data = Marshal.PtrToStructure<AUDIO_VOLUME_NOTIFICATION_DATA>(pNotify);
                    int vol = (int)Math.Round(data.fMasterVolume * 100f);
                    _onVolumeChanged?.Invoke(vol, data.bMuted);
                }
            }
            catch { }
            return 0; // S_OK
        }
    }

    internal class AudioDeviceNotificationClient : IMMNotificationClient
    {
        private readonly Action _onDefaultChanged;
        private readonly Action _onDevicesChanged;

        public AudioDeviceNotificationClient(Action onDefaultChanged, Action onDevicesChanged)
        {
            _onDefaultChanged = onDefaultChanged;
            _onDevicesChanged = onDevicesChanged;
        }

        public int OnDeviceStateChanged(string deviceId, int newState)
        {
            try { _onDevicesChanged(); } catch { }
            return 0;
        }

        public int OnDeviceAdded(string deviceId)
        {
            try { _onDevicesChanged(); } catch { }
            return 0;
        }

        public int OnDeviceRemoved(string deviceId)
        {
            try { _onDevicesChanged(); } catch { }
            return 0;
        }

        public int OnDefaultDeviceChanged(int flow, int role, string? defaultDeviceId)
        {
            // eRender = 0, eMultimedia = 1
            if (flow == 0 && role == 1)
            {
                try { _onDefaultChanged(); } catch { }
            }
            return 0;
        }

        public int OnPropertyValueChanged(string deviceId, PROPERTYKEY key)
        {
            return 0;
        }
    }

    public static class SystemAudio
    {
        private const int ERender = 0;
        private const int ERoleConsole = 0;
        private const int ERoleMultimedia = 1;
        private const int ERoleCommunications = 2;
        private const int DeviceStateActive = 1;
        private const int StgmRead = 0;
        private const int ClsCtxAll = 23;

        private static readonly PROPERTYKEY PKEY_Device_FriendlyName =
            new PROPERTYKEY(new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), 14);
        private static readonly PROPERTYKEY PKEY_Device_DeviceDesc =
            new PROPERTYKEY(new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), 2);
        private static readonly PROPERTYKEY PKEY_Device_EnumeratorName =
            new PROPERTYKEY(new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), 24);
        private static readonly PROPERTYKEY PKEY_DeviceInterface_FriendlyName =
            new PROPERTYKEY(new Guid("026E516E-B814-414B-83CD-856D6FEF4822"), 2);
        private static readonly PROPERTYKEY PKEY_AudioEndpoint_FormFactor =
            new PROPERTYKEY(new Guid("1DA5D803-D492-4EDD-8C23-E0C0FFEE7F0E"), 0);

        [DllImport("ole32.dll")]
        private static extern int PropVariantClear(ref PROPVARIANT pvar);

        private static IMMDeviceEnumerator? _deviceEnumerator;
        private static AudioDeviceNotificationClient? _notificationClient;
        private static IAudioEndpointVolume? _endpointVolume;
        private static AudioEndpointVolumeCallback? _callback;
        private static readonly object _syncRoot = new object();
        private static readonly object _stdoutLock = new object();
        private static int _lastReportedVolume = -1;
        private static bool _lastReportedMute = false;
        private static DateTime _lastManualDeviceSwitchUtc = DateTime.MinValue;
        private static string _lastDevicesSignature = "";

        private static void SafeReleaseCom(object? comObj)
        {
            if (comObj != null && Marshal.IsComObject(comObj))
            {
                try { Marshal.ReleaseComObject(comObj); } catch { }
            }
        }

        internal static void WriteJson<T>(T payload)
        {
            string json = JsonSerializer.Serialize(payload);
            lock (_stdoutLock)
            {
                Console.WriteLine(json);
                Console.Out.Flush();
            }
        }

        public static void Initialize()
        {
            lock (_syncRoot)
            {
                try
                {
                    EnsureNotificationClient();
                    EnsureEndpoint();
                    BroadcastCurrentVolume();
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[SystemAudio] Init error: {ex.Message}");
                }
            }
        }

        public static void Shutdown()
        {
            lock (_syncRoot)
            {
                try
                {
                    ReleaseEndpointVolumeLocked();
                    if (_deviceEnumerator != null && _notificationClient != null)
                    {
                        try { _deviceEnumerator.UnregisterEndpointNotificationCallback(_notificationClient); } catch { }
                    }
                    _notificationClient = null;
                    SafeReleaseCom(_deviceEnumerator);
                    _deviceEnumerator = null;
                }
                catch { }
            }
        }

        private static IMMDeviceEnumerator? EnsureEnumeratorLocked()
        {
            if (_deviceEnumerator == null)
            {
                _deviceEnumerator = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
            }
            return _deviceEnumerator;
        }

        private static void EnsureNotificationClient()
        {
            if (_notificationClient != null) return;

            var enumerator = EnsureEnumeratorLocked();
            if (enumerator == null) return;

            _notificationClient = new AudioDeviceNotificationClient(
                onDefaultChanged: () =>
                {
                    if ((DateTime.UtcNow - _lastManualDeviceSwitchUtc).TotalMilliseconds < 600)
                    {
                        return;
                    }
                    Task.Run(() =>
                    {
                        try
                        {
                            RebindEndpointVolume();
                            BroadcastAudioDevices();
                            BroadcastCurrentVolume();
                        }
                        catch { }
                    });
                },
                onDevicesChanged: () =>
                {
                    if ((DateTime.UtcNow - _lastManualDeviceSwitchUtc).TotalMilliseconds < 400)
                    {
                        return;
                    }
                    Task.Run(async () =>
                    {
                        await Task.Delay(200);
                        try
                        {
                            BroadcastAudioDevicesIfChanged();
                        }
                        catch { }
                    });
                });

            enumerator.RegisterEndpointNotificationCallback(_notificationClient);
        }

        private static void RebindEndpointVolume()
        {
            lock (_syncRoot)
            {
                ReleaseEndpointVolumeLocked();
                _lastReportedVolume = -1;
                EnsureEndpoint();
            }
        }

        private static void ReleaseEndpointVolumeLocked()
        {
            if (_endpointVolume != null && _callback != null)
            {
                try { _endpointVolume.UnregisterControlChangeNotify(_callback); } catch { }
            }
            _callback = null;
            SafeReleaseCom(_endpointVolume);
            _endpointVolume = null;
        }

        private static void EnsureEndpoint()
        {
            if (_endpointVolume != null) return;

            IMMDevice? dev = null;
            try
            {
                var enumerator = EnsureEnumeratorLocked();
                if (enumerator == null) return;

                int hr = enumerator.GetDefaultAudioEndpoint(ERender, ERoleMultimedia, out dev);
                if (hr != 0 || dev == null)
                {
                    SafeReleaseCom(dev);
                    dev = null;
                    hr = enumerator.GetDefaultAudioEndpoint(ERender, ERoleConsole, out dev);
                }
                if (hr != 0 || dev == null) return;

                var iid = typeof(IAudioEndpointVolume).GUID;
                hr = dev.Activate(ref iid, ClsCtxAll, IntPtr.Zero, out object? iface);
                if (hr != 0 || iface == null) return;

                _endpointVolume = (IAudioEndpointVolume)iface;

                _callback = new AudioEndpointVolumeCallback(OnVolumeNotification);
                _endpointVolume.RegisterControlChangeNotify(_callback);
            }
            finally
            {
                SafeReleaseCom(dev);
            }
        }

        private static void OnVolumeNotification(int volume, bool isMuted)
        {
            lock (_syncRoot)
            {
                if (volume == _lastReportedVolume && isMuted == _lastReportedMute) return;
                _lastReportedVolume = volume;
                _lastReportedMute = isMuted;
            }

            WriteJson(new
            {
                type = "systemVolume",
                volume = volume,
                isMuted = isMuted
            });
        }

        public static void BroadcastCurrentVolume()
        {
            lock (_syncRoot)
            {
                try
                {
                    EnsureEndpoint();
                    if (_endpointVolume == null) return;

                    _endpointVolume.GetMasterVolumeLevelScalar(out float vol);
                    _endpointVolume.GetMute(out bool isMuted);
                    int volume = (int)Math.Round(vol * 100f);
                    _lastReportedVolume = volume;
                    _lastReportedMute = isMuted;

                    WriteJson(new
                    {
                        type = "systemVolume",
                        volume = volume,
                        isMuted = isMuted
                    });
                }
                catch { }
            }
        }

        public static List<AudioDeviceInfo> GetAudioDevices()
        {
            var devices = new List<AudioDeviceInfo>();
            lock (_syncRoot)
            {
                IMMDeviceEnumerator? enumerator = null;
                IMMDevice? defaultDev = null;
                IMMDevice? consoleDev = null;
                IMMDeviceCollection? collection = null;
                try
                {
                    enumerator = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
                    if (enumerator == null) return devices;

                    string? defaultId = null;
                    if (enumerator.GetDefaultAudioEndpoint(ERender, ERoleMultimedia, out defaultDev) == 0 && defaultDev != null)
                    {
                        defaultDev.GetId(out defaultId);
                    }
                    else if (enumerator.GetDefaultAudioEndpoint(ERender, ERoleConsole, out consoleDev) == 0 && consoleDev != null)
                    {
                        consoleDev.GetId(out defaultId);
                    }

                    int hr = enumerator.EnumAudioEndpoints(ERender, DeviceStateActive, out collection);
                    if (hr != 0 || collection == null) return devices;

                    if (collection.GetCount(out uint count) != 0) return devices;

                    for (uint i = 0; i < count; i++)
                    {
                        IMMDevice? dev = null;
                        IPropertyStore? props = null;
                        try
                        {
                            if (collection.Item(i, out dev) != 0 || dev == null) continue;

                            if (dev.GetId(out string? id) != 0 || string.IsNullOrWhiteSpace(id)) continue;

                            string friendlyName = "";
                            int formFactor = -1;
                            string enumeratorName = "";

                            if (dev.OpenPropertyStore(StgmRead, out props) == 0 && props != null)
                            {
                                friendlyName = ReadStringProperty(props, PKEY_Device_FriendlyName) ?? "";
                                if (string.IsNullOrWhiteSpace(friendlyName))
                                {
                                    string desc = ReadStringProperty(props, PKEY_Device_DeviceDesc) ?? "";
                                    string ifaceName = ReadStringProperty(props, PKEY_DeviceInterface_FriendlyName) ?? "";
                                    friendlyName = (!string.IsNullOrWhiteSpace(desc) && !string.IsNullOrWhiteSpace(ifaceName))
                                        ? $"{desc} ({ifaceName})"
                                        : (!string.IsNullOrWhiteSpace(desc) ? desc : ifaceName);
                                }

                                formFactor = ReadIntProperty(props, PKEY_AudioEndpoint_FormFactor, -1);
                                enumeratorName = ReadStringProperty(props, PKEY_Device_EnumeratorName) ?? "";
                            }

                            if (string.IsNullOrWhiteSpace(friendlyName))
                            {
                                friendlyName = "Audio Output";
                            }

                            bool isDefault = !string.IsNullOrWhiteSpace(defaultId) &&
                                             string.Equals(id, defaultId, StringComparison.OrdinalIgnoreCase);

                            devices.Add(new AudioDeviceInfo
                            {
                                Id = id,
                                Name = friendlyName,
                                Type = DetectDeviceType(friendlyName, formFactor, enumeratorName),
                                IsDefault = isDefault
                            });
                        }
                        finally
                        {
                            SafeReleaseCom(props);
                            SafeReleaseCom(dev);
                        }
                    }
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[SystemAudio] GetAudioDevices error: {ex.Message}");
                }
                finally
                {
                    SafeReleaseCom(collection);
                    SafeReleaseCom(consoleDev);
                    SafeReleaseCom(defaultDev);
                    SafeReleaseCom(enumerator);
                }
            }

            return devices
                .OrderByDescending(d => d.IsDefault)
                .ThenBy(d => d.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }

        public static void BroadcastAudioDevices()
        {
            BroadcastAudioDevicesInternal(onlyIfChanged: false);
        }

        private static void BroadcastAudioDevicesIfChanged()
        {
            BroadcastAudioDevicesInternal(onlyIfChanged: true);
        }

        private static void BroadcastAudioDevicesInternal(bool onlyIfChanged)
        {
            var devices = GetAudioDevices();
            string signature = BuildDevicesSignature(devices);
            lock (_syncRoot)
            {
                if (onlyIfChanged && string.Equals(signature, _lastDevicesSignature, StringComparison.Ordinal))
                {
                    return;
                }
                _lastDevicesSignature = signature;
            }
            WriteJson(new
            {
                type = "audioDevices",
                devices = devices
            });
        }

        private static string BuildDevicesSignature(List<AudioDeviceInfo> devices)
        {
            return string.Join("|", devices.Select(d => $"{d.Id}:{d.Name}:{d.Type}:{d.IsDefault}"));
        }

        public static bool SetDefaultAudioDevice(string? deviceId)
        {
            if (string.IsNullOrWhiteSpace(deviceId)) return false;

            lock (_syncRoot)
            {
                IPolicyConfig? policyConfig = null;
                try
                {
                    policyConfig = new PolicyConfigClientComObject() as IPolicyConfig;
                    if (policyConfig == null)
                    {
                        Console.Error.WriteLine("[SystemAudio] PolicyConfigClient unavailable.");
                        return false;
                    }

                    _lastManualDeviceSwitchUtc = DateTime.UtcNow;

                    int hrConsole = policyConfig.SetDefaultEndpoint(deviceId, ERoleConsole);
                    int hrMultimedia = policyConfig.SetDefaultEndpoint(deviceId, ERoleMultimedia);
                    int hrComms = policyConfig.SetDefaultEndpoint(deviceId, ERoleCommunications);

                    if (hrConsole != 0 || hrMultimedia != 0 || hrComms != 0)
                    {
                        Console.Error.WriteLine($"[SystemAudio] SetDefaultEndpoint failed (console=0x{hrConsole:X8}, multimedia=0x{hrMultimedia:X8}, comms=0x{hrComms:X8})");
                    }

                    // Rebind volume endpoint & notification callback to the newly activated default device
                    ReleaseEndpointVolumeLocked();
                    _lastReportedVolume = -1;
                    EnsureEndpoint();

                    return hrMultimedia == 0 || hrConsole == 0;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[SystemAudio] SetDefaultAudioDevice error: {ex.Message}");
                    return false;
                }
                finally
                {
                    SafeReleaseCom(policyConfig);
                }
            }
        }

        private static string DetectDeviceType(string name, int formFactor, string enumeratorName)
        {
            string lower = (name ?? "").ToLowerInvariant();
            string enumLower = (enumeratorName ?? "").ToLowerInvariant();

            if (enumLower.StartsWith("bth", StringComparison.Ordinal) ||
                lower.Contains("bluetooth") ||
                lower.Contains("hands-free") ||
                lower.Contains("handsfree") ||
                lower.Contains("airpods") ||
                lower.Contains("galaxy buds"))
            {
                return "bluetooth";
            }

            // EndpointFormFactor: Headphones=3, Headset=5, Handset=6
            if (formFactor == 3 || formFactor == 5 || formFactor == 6 ||
                lower.Contains("headphone") ||
                lower.Contains("headset") ||
                lower.Contains("earphone") ||
                lower.Contains("earbud") ||
                lower.Contains("buds"))
            {
                return "headphones";
            }

            // EndpointFormFactor: DigitalAudioDisplayDevice=9 (HDMI / DisplayPort / TV / Monitor)
            if (formFactor == 9 ||
                lower.Contains("hdmi") ||
                lower.Contains("displayport") ||
                lower.Contains("display audio") ||
                lower.Contains("television") ||
                lower.Contains("projector") ||
                lower.Contains("monitor") ||
                System.Text.RegularExpressions.Regex.IsMatch(lower, @"\btv\b"))
            {
                return "tv";
            }

            if (lower.Contains("virtual") ||
                lower.Contains("vb-audio") ||
                lower.Contains("voicemeeter") ||
                lower.Contains("cable") ||
                lower.Contains("steam streaming") ||
                lower.Contains("computer") ||
                lower.Contains("desktop") ||
                lower.Contains("laptop"))
            {
                return "computer";
            }

            // EndpointFormFactor: Speakers=1, LineLevel=2, SPDIF=8
            if (formFactor == 1 || formFactor == 2 || formFactor == 8 ||
                lower.Contains("speaker") ||
                lower.Contains("soundbar") ||
                lower.Contains("line out") ||
                lower.Contains("spdif") ||
                lower.Contains("optical") ||
                lower.Contains("realtek") ||
                lower.Contains("dac"))
            {
                return "speaker";
            }

            return formFactor == 10 ? "computer" : "speaker";
        }

        private static string? ReadStringProperty(IPropertyStore store, PROPERTYKEY key)
        {
            PROPVARIANT pv = default;
            try
            {
                int hr = store.GetValue(ref key, out pv);
                if (hr != 0) return null;
                if (pv.vt == 31 && pv.ptrVal != IntPtr.Zero) // VT_LPWSTR
                {
                    return Marshal.PtrToStringUni(pv.ptrVal)?.Trim();
                }
                return null;
            }
            catch
            {
                return null;
            }
            finally
            {
                try { PropVariantClear(ref pv); } catch { }
            }
        }

        private static int ReadIntProperty(IPropertyStore store, PROPERTYKEY key, int defaultValue = -1)
        {
            PROPVARIANT pv = default;
            try
            {
                int hr = store.GetValue(ref key, out pv);
                if (hr != 0) return defaultValue;
                if (pv.vt == 19) return unchecked((int)pv.uintVal); // VT_UI4
                if (pv.vt == 3) return pv.intVal; // VT_I4
                return defaultValue;
            }
            catch
            {
                return defaultValue;
            }
            finally
            {
                try { PropVariantClear(ref pv); } catch { }
            }
        }

        public static void SetVolume(int volume)
        {
            lock (_syncRoot)
            {
                try
                {
                    EnsureEndpoint();
                    if (_endpointVolume == null) return;

                    float scalar = Math.Clamp(volume / 100f, 0f, 1f);
                    _endpointVolume.SetMasterVolumeLevelScalar(scalar, IntPtr.Zero);

                    // Unmute if setting volume above 0 while muted
                    _endpointVolume.GetMute(out bool isMuted);
                    if (isMuted && volume > 0)
                    {
                        _endpointVolume.SetMute(false, IntPtr.Zero);
                    }
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[SystemAudio] SetVolume error: {ex.Message}");
                }
            }
        }

        public static void SetMute(bool isMuted)
        {
            lock (_syncRoot)
            {
                try
                {
                    EnsureEndpoint();
                    if (_endpointVolume == null) return;

                    _endpointVolume.SetMute(isMuted, IntPtr.Zero);
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[SystemAudio] SetMute error: {ex.Message}");
                }
            }
        }

        private static List<(IMMDevice Device, bool IsDefault)> GetRenderEndpointsOrdered(IMMDeviceEnumerator enumerator)
        {
            var result = new List<(IMMDevice Device, bool IsDefault)>();
            string? defaultId = null;

            if (enumerator.GetDefaultAudioEndpoint(ERender, ERoleMultimedia, out IMMDevice? defaultDev) == 0 && defaultDev != null)
            {
                defaultDev.GetId(out defaultId);
                result.Add((defaultDev, true));
            }
            else
            {
                SafeReleaseCom(defaultDev);
                if (enumerator.GetDefaultAudioEndpoint(ERender, ERoleConsole, out IMMDevice? consoleDev) == 0 && consoleDev != null)
                {
                    consoleDev.GetId(out defaultId);
                    result.Add((consoleDev, true));
                }
                else
                {
                    SafeReleaseCom(consoleDev);
                }
            }

            IMMDeviceCollection? collection = null;
            try
            {
                if (enumerator.EnumAudioEndpoints(ERender, DeviceStateActive, out collection) == 0 &&
                    collection != null &&
                    collection.GetCount(out uint count) == 0)
                {
                    for (uint i = 0; i < count; i++)
                    {
                        if (collection.Item(i, out IMMDevice? dev) != 0 || dev == null)
                        {
                            SafeReleaseCom(dev);
                            continue;
                        }
                        if (dev.GetId(out string? id) == 0 &&
                            !string.IsNullOrWhiteSpace(id) &&
                            !string.Equals(id, defaultId, StringComparison.OrdinalIgnoreCase))
                        {
                            result.Add((dev, false));
                        }
                        else
                        {
                            SafeReleaseCom(dev);
                        }
                    }
                }
            }
            finally
            {
                SafeReleaseCom(collection);
            }

            return result;
        }

        private static string ResolveProcessName(uint pid, Dictionary<uint, string> pidNames)
        {
            if (pid == 0) return "";
            if (pidNames.TryGetValue(pid, out var cached)) return cached;

            string name = "";
            try
            {
                using var proc = System.Diagnostics.Process.GetProcessById((int)pid);
                name = proc.ProcessName ?? "";
            }
            catch { }

            pidNames[pid] = name;
            return name;
        }

        private static int MatchSessionCandidateIndex(
            string procName,
            string sessionIdent,
            string instanceIdent,
            string[] processNames)
        {
            for (int i = 0; i < processNames.Length; i++)
            {
                string candidate = (processNames[i] ?? "").Trim();
                if (string.IsNullOrEmpty(candidate)) continue;

                if (!string.IsNullOrEmpty(procName))
                {
                    if (procName.Equals(candidate, StringComparison.OrdinalIgnoreCase) ||
                        (candidate.Length >= 3 && procName.StartsWith(candidate, StringComparison.OrdinalIgnoreCase)))
                    {
                        return i;
                    }
                }

                if (candidate.Length >= 4)
                {
                    if (IdentifierMatchesCandidate(sessionIdent, candidate) ||
                        IdentifierMatchesCandidate(instanceIdent, candidate))
                    {
                        return i;
                    }
                }
            }

            return -1;
        }

        private static bool IdentifierMatchesCandidate(string identifier, string candidate)
        {
            if (string.IsNullOrEmpty(identifier)) return false;

            if (identifier.Contains($"\\{candidate}.exe", StringComparison.OrdinalIgnoreCase) ||
                identifier.Contains($"/{candidate}.exe", StringComparison.OrdinalIgnoreCase) ||
                identifier.Contains($"{candidate}!", StringComparison.OrdinalIgnoreCase) ||
                identifier.Contains($"{candidate}_", StringComparison.OrdinalIgnoreCase) ||
                identifier.Contains($"#%b{candidate}", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            // Multi-word or dotted package/exe names (e.g. "YouTube Music", "AppleInc.AppleMusicWin")
            if ((candidate.Contains(' ') || candidate.Contains('.')) &&
                identifier.Contains(candidate, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            return false;
        }

        /// <summary>
        /// Control the audio session volume of a specific desktop application (e.g. "Spotify", "chrome", "YouTube Music") via WASAPI.
        /// Works on all Windows devices without requiring platform Web API tokens.
        /// </summary>
        public static bool SetProcessVolume(string processName, int volume)
        {
            if (string.IsNullOrWhiteSpace(processName)) return false;
            return SetProcessVolume(new[] { processName }, volume);
        }

        public static bool SetProcessVolume(string[] processNames, int volume)
        {
            if (processNames == null || processNames.Length == 0) return false;
            lock (_syncRoot)
            {
                IMMDeviceEnumerator? enumerator = null;
                var endpoints = new List<(IMMDevice Device, bool IsDefault)>();
                try
                {
                    enumerator = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
                    if (enumerator == null) return false;

                    endpoints = GetRenderEndpointsOrdered(enumerator);
                    if (endpoints.Count == 0) return false;

                    float targetScalar = Math.Clamp(volume / 100f, 0f, 1f);
                    var pidNames = new Dictionary<uint, string>();
                    bool found = false;
                    var sessionMgrIid = typeof(IAudioSessionManager2).GUID;

                    foreach (var (dev, _) in endpoints)
                    {
                        IAudioSessionManager2? mgr = null;
                        IAudioSessionEnumerator? sessionEnum = null;
                        try
                        {
                            Guid iid = sessionMgrIid;
                            int hr = dev.Activate(ref iid, ClsCtxAll, IntPtr.Zero, out object? iface);
                            if (hr != 0 || iface == null) continue;

                            mgr = (IAudioSessionManager2)iface;
                            hr = mgr.GetSessionEnumerator(out sessionEnum);
                            if (hr != 0 || sessionEnum == null) continue;

                            if (sessionEnum.GetCount(out int count) != 0) continue;

                            for (int i = 0; i < count; i++)
                            {
                                IAudioSessionControl? ctrl = null;
                                try
                                {
                                    if (sessionEnum.GetSession(i, out ctrl) != 0 || ctrl == null) continue;

                                    if (ctrl.GetState(out int state) == 0 && state == 2)
                                    {
                                        continue; // Skip AudioSessionStateExpired (2)
                                    }

                                    if (ctrl is not IAudioSessionControl2 ctrl2) continue;

                                    ctrl2.GetProcessId(out uint pid);
                                    if (pid == 0 || ctrl2.IsSystemSoundsSession() == 0) continue;

                                    string procName = ResolveProcessName(pid, pidNames);
                                    ctrl2.GetSessionIdentifier(out string sessionIdent);
                                    ctrl2.GetSessionInstanceIdentifier(out string instanceIdent);

                                    if (MatchSessionCandidateIndex(procName, sessionIdent ?? "", instanceIdent ?? "", processNames) >= 0)
                                    {
                                        if (ctrl is ISimpleAudioVolume simpleVol)
                                        {
                                            int setHr = simpleVol.SetMasterVolume(targetScalar, IntPtr.Zero);
                                            if (volume > 0)
                                            {
                                                simpleVol.SetMute(false, IntPtr.Zero);
                                            }
                                            if (setHr == 0)
                                            {
                                                found = true;
                                            }
                                        }
                                    }
                                }
                                finally
                                {
                                    SafeReleaseCom(ctrl);
                                }
                            }
                        }
                        finally
                        {
                            SafeReleaseCom(sessionEnum);
                            SafeReleaseCom(mgr);
                        }
                    }

                    if (!found)
                    {
                        Console.Error.WriteLine($"[SystemAudio] SetProcessVolume: no active/inactive session matched [{string.Join(", ", processNames)}]");
                    }
                    return found;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[SystemAudio] SetProcessVolume error: {ex.Message}");
                    return false;
                }
                finally
                {
                    foreach (var (dev, _) in endpoints)
                    {
                        SafeReleaseCom(dev);
                    }
                    SafeReleaseCom(enumerator);
                }
            }
        }

        public static int GetProcessVolume(string processName)
        {
            if (string.IsNullOrWhiteSpace(processName)) return -1;
            return GetProcessVolume(new[] { processName });
        }

        public static int GetProcessVolume(string[] processNames)
        {
            if (processNames == null || processNames.Length == 0) return -1;
            lock (_syncRoot)
            {
                IMMDeviceEnumerator? enumerator = null;
                var endpoints = new List<(IMMDevice Device, bool IsDefault)>();
                try
                {
                    enumerator = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
                    if (enumerator == null) return -1;

                    endpoints = GetRenderEndpointsOrdered(enumerator);
                    if (endpoints.Count == 0) return -1;

                    var pidNames = new Dictionary<uint, string>();
                    var sessionMgrIid = typeof(IAudioSessionManager2).GUID;

                    int bestVolume = -1;
                    int bestEndpointRank = int.MaxValue;
                    int bestStateRank = int.MaxValue;
                    int bestCandidateRank = int.MaxValue;

                    foreach (var (dev, isDefault) in endpoints)
                    {
                        IAudioSessionManager2? mgr = null;
                        IAudioSessionEnumerator? sessionEnum = null;
                        try
                        {
                            Guid iid = sessionMgrIid;
                            int hr = dev.Activate(ref iid, ClsCtxAll, IntPtr.Zero, out object? iface);
                            if (hr != 0 || iface == null) continue;

                            mgr = (IAudioSessionManager2)iface;
                            hr = mgr.GetSessionEnumerator(out sessionEnum);
                            if (hr != 0 || sessionEnum == null) continue;

                            if (sessionEnum.GetCount(out int count) != 0) continue;

                            int endpointRank = isDefault ? 0 : 1;

                            for (int i = 0; i < count; i++)
                            {
                                IAudioSessionControl? ctrl = null;
                                try
                                {
                                    if (sessionEnum.GetSession(i, out ctrl) != 0 || ctrl == null) continue;

                                    int state = 0;
                                    if (ctrl.GetState(out state) == 0 && state == 2)
                                    {
                                        continue; // Skip AudioSessionStateExpired (2)
                                    }

                                    if (ctrl is not IAudioSessionControl2 ctrl2) continue;

                                    ctrl2.GetProcessId(out uint pid);
                                    if (pid == 0 || ctrl2.IsSystemSoundsSession() == 0) continue;

                                    string procName = ResolveProcessName(pid, pidNames);
                                    ctrl2.GetSessionIdentifier(out string sessionIdent);
                                    ctrl2.GetSessionInstanceIdentifier(out string instanceIdent);

                                    int candidateRank = MatchSessionCandidateIndex(procName, sessionIdent ?? "", instanceIdent ?? "", processNames);
                                    if (candidateRank < 0) continue;

                                    if (ctrl is ISimpleAudioVolume simpleVol &&
                                        simpleVol.GetMasterVolume(out float level) == 0)
                                    {
                                        // Prefer Active (1) over Inactive (0), default endpoint over secondary, earlier candidate
                                        int stateRank = state == 1 ? 0 : 1;
                                        bool isBetter =
                                            endpointRank < bestEndpointRank ||
                                            (endpointRank == bestEndpointRank && stateRank < bestStateRank) ||
                                            (endpointRank == bestEndpointRank && stateRank == bestStateRank && candidateRank < bestCandidateRank);

                                        if (isBetter)
                                        {
                                            simpleVol.GetMute(out bool isMuted);
                                            bestVolume = isMuted ? 0 : Math.Clamp((int)Math.Round(level * 100f), 0, 100);
                                            bestEndpointRank = endpointRank;
                                            bestStateRank = stateRank;
                                            bestCandidateRank = candidateRank;
                                        }
                                    }
                                }
                                finally
                                {
                                    SafeReleaseCom(ctrl);
                                }
                            }
                        }
                        finally
                        {
                            SafeReleaseCom(sessionEnum);
                            SafeReleaseCom(mgr);
                        }
                    }

                    return bestVolume;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[SystemAudio] GetProcessVolume error: {ex.Message}");
                    return -1;
                }
                finally
                {
                    foreach (var (dev, _) in endpoints)
                    {
                        SafeReleaseCom(dev);
                    }
                    SafeReleaseCom(enumerator);
                }
            }
        }
    }
}
