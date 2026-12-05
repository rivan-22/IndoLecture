import { create } from 'zustand';
import {
  AudioDeviceInfo,
  BackendStatusPayload,
  BufferConfig,
  LiveTranscriptSegment,
  OverlaySettings,
  PageId,
  SessionDetail,
  SessionSummary,
  WebSocketState,
} from '../types';

// Bumped storage key so users start cleanly with the formal light monochrome overlay default
const STORAGE_KEY = 'indolecture_caption_preferences_v2';

export const DEFAULT_OVERLAY_SETTINGS: OverlaySettings = {
  theme: 'light',
  fontSize: 28,
  textColor: '#111111',
  backgroundOpacity: 0.92,
  maxLines: 3,
  width: 860,
  height: 168,
  position: 'bottom',
  clickThrough: false,
};

export const DEFAULT_BUFFER_CONFIG: BufferConfig = {
  buffer_duration_s: 12.0,
  overlap_duration_s: 2.5,
  update_interval_s: 1.2,
  min_audio_duration_s: 0.8,
  silence_commit_s: 1.2,
  vad_rms_threshold: 0.008,
};

interface PersistedPreferences {
  selectedDeviceId: string;
  overlaySettings: OverlaySettings;
  bufferConfig: BufferConfig;
}

function loadPreferences(): PersistedPreferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        selectedDeviceId: 'default',
        overlaySettings: { ...DEFAULT_OVERLAY_SETTINGS },
        bufferConfig: { ...DEFAULT_BUFFER_CONFIG },
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedPreferences>;
    return {
      selectedDeviceId: parsed.selectedDeviceId || 'default',
      overlaySettings: { ...DEFAULT_OVERLAY_SETTINGS, ...(parsed.overlaySettings || {}) },
      bufferConfig: { ...DEFAULT_BUFFER_CONFIG, ...(parsed.bufferConfig || {}) },
    };
  } catch {
    return {
      selectedDeviceId: 'default',
      overlaySettings: { ...DEFAULT_OVERLAY_SETTINGS },
      bufferConfig: { ...DEFAULT_BUFFER_CONFIG },
    };
  }
}

function savePreferences(prefs: PersistedPreferences): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

const initialPrefs = loadPreferences();

interface AppStoreState {
  activePage: PageId;
  platform: string;
  arch: string;
  clickThroughShortcut: string;
  clickThroughShortcutLabel: string;
  backendStatus: BackendStatusPayload;
  wsState: WebSocketState;
  micPermission: string;
  audioDevices: AudioDeviceInfo[];
  selectedDeviceId: string;
  audioLevel: number;
  actualInputSampleRate: number | null;

  isRecording: boolean;
  recordingDurationS: number;
  confirmedSegments: LiveTranscriptSegment[];
  provisionalText: string;
  lastInferenceTimeS: number | null;
  errorBanner: string | null;

  overlayOpen: boolean;
  overlaySettings: OverlaySettings;
  bufferConfig: BufferConfig;

  sessions: SessionSummary[];
  selectedSession: SessionDetail | null;
  sessionsLoading: boolean;

  setActivePage: (page: PageId) => void;
  setPlatformInfo: (info: {
    platform: string;
    arch: string;
    clickThroughShortcut: string;
    clickThroughShortcutLabel: string;
  }) => void;
  setBackendStatus: (status: BackendStatusPayload) => void;
  patchModelStatusFromWs: (patch: {
    status?: string;
    device?: string;
    cuda_available?: boolean;
    cuda_device_name?: string | null;
    mps_available?: boolean;
    model_path?: string;
    model_load_time_s?: number | null;
    fallback_reason?: string | null;
    error?: string | null;
  }) => void;
  setWsState: (state: WebSocketState) => void;
  setMicPermission: (status: string) => void;
  setAudioDevices: (devices: AudioDeviceInfo[]) => void;
  setSelectedDeviceId: (deviceId: string) => void;
  setAudioLevel: (rms: number) => void;
  setActualInputSampleRate: (rate: number | null) => void;

  setIsRecording: (recording: boolean) => void;
  setRecordingDurationS: (seconds: number) => void;
  incrementRecordingDuration: () => void;
  appendFinalSegment: (text: string, timestamp: number, inferenceTimeS?: number) => void;
  setProvisionalText: (text: string, inferenceTimeS?: number) => void;
  clearTranscript: () => void;
  setErrorBanner: (message: string | null) => void;

  setOverlayState: (isOpen: boolean, settings?: OverlaySettings) => void;
  updateOverlaySettingsLocal: (patch: Partial<OverlaySettings>) => void;
  updateBufferConfigLocal: (patch: Partial<BufferConfig>) => void;

  setSessions: (sessions: SessionSummary[]) => void;
  setSelectedSession: (session: SessionDetail | null) => void;
  setSessionsLoading: (loading: boolean) => void;
}

export const useAppStore = create<AppStoreState>((set, get) => ({
  activePage: 'dashboard',
  platform: navigator.userAgent.includes('Windows') ? 'win32' : 'darwin',
  arch: '',
  clickThroughShortcut: 'CommandOrControl+Shift+T',
  clickThroughShortcutLabel: navigator.userAgent.includes('Windows') ? 'Ctrl+Shift+T' : '⌘⇧T',
  backendStatus: {
    state: 'starting',
    managedByApp: true,
    url: 'http://127.0.0.1:8765',
    wsUrl: 'ws://127.0.0.1:8765/ws/transcription',
    pid: null,
    backendStatus: 'starting',
    modelStatus: 'loading',
    device: 'unknown',
    cudaAvailable: false,
    cudaDeviceName: null,
    mpsAvailable: false,
    modelPath: '',
    modelLoadTimeS: null,
    fallbackReason: null,
    error: null,
    lastLogs: [],
  },
  wsState: 'disconnected',
  micPermission: 'not-determined',
  audioDevices: [],
  selectedDeviceId: initialPrefs.selectedDeviceId,
  audioLevel: 0,
  actualInputSampleRate: null,

  isRecording: false,
  recordingDurationS: 0,
  confirmedSegments: [],
  provisionalText: '',
  lastInferenceTimeS: null,
  errorBanner: null,

  overlayOpen: false,
  overlaySettings: initialPrefs.overlaySettings,
  bufferConfig: initialPrefs.bufferConfig,

  sessions: [],
  selectedSession: null,
  sessionsLoading: false,

  setActivePage: (activePage) => set({ activePage }),
  setPlatformInfo: (info) =>
    set({
      platform: info.platform,
      arch: info.arch,
      clickThroughShortcut: info.clickThroughShortcut,
      clickThroughShortcutLabel: info.clickThroughShortcutLabel,
    }),
  setBackendStatus: (backendStatus) => set({ backendStatus }),
  patchModelStatusFromWs: (patch) =>
    set((state) => ({
      backendStatus: {
        ...state.backendStatus,
        modelStatus: patch.status ?? state.backendStatus.modelStatus,
        device: patch.device ?? state.backendStatus.device,
        cudaAvailable: patch.cuda_available ?? state.backendStatus.cudaAvailable,
        cudaDeviceName:
          patch.cuda_device_name !== undefined
            ? patch.cuda_device_name
            : state.backendStatus.cudaDeviceName,
        mpsAvailable: patch.mps_available ?? state.backendStatus.mpsAvailable,
        modelPath: patch.model_path ?? state.backendStatus.modelPath,
        modelLoadTimeS: patch.model_load_time_s ?? state.backendStatus.modelLoadTimeS,
        fallbackReason: patch.fallback_reason ?? state.backendStatus.fallbackReason,
        error: patch.error !== undefined ? patch.error : state.backendStatus.error,
      },
    })),
  setWsState: (wsState) => set({ wsState }),
  setMicPermission: (micPermission) => set({ micPermission }),
  setAudioDevices: (audioDevices) => set({ audioDevices }),
  setSelectedDeviceId: (selectedDeviceId) => {
    set({ selectedDeviceId });
    const s = get();
    savePreferences({
      selectedDeviceId,
      overlaySettings: s.overlaySettings,
      bufferConfig: s.bufferConfig,
    });
  },
  setAudioLevel: (audioLevel) => set({ audioLevel }),
  setActualInputSampleRate: (actualInputSampleRate) => set({ actualInputSampleRate }),

  setIsRecording: (isRecording) => set({ isRecording }),
  setRecordingDurationS: (recordingDurationS) => set({ recordingDurationS }),
  incrementRecordingDuration: () =>
    set((state) => ({ recordingDurationS: state.recordingDurationS + 1 })),
  appendFinalSegment: (text, timestamp, inferenceTimeS) =>
    set((state) => {
      const cleaned = text.trim();
      if (!cleaned) return state;
      const seg: LiveTranscriptSegment = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        text: cleaned,
        timestamp,
        inferenceTimeS,
      };
      return {
        confirmedSegments: [...state.confirmedSegments, seg],
        lastInferenceTimeS: inferenceTimeS ?? state.lastInferenceTimeS,
      };
    }),
  setProvisionalText: (provisionalText, inferenceTimeS) =>
    set((state) => ({
      provisionalText,
      lastInferenceTimeS: inferenceTimeS ?? state.lastInferenceTimeS,
    })),
  clearTranscript: () =>
    set({
      confirmedSegments: [],
      provisionalText: '',
      recordingDurationS: 0,
      lastInferenceTimeS: null,
    }),
  setErrorBanner: (errorBanner) => set({ errorBanner }),

  setOverlayState: (overlayOpen, settings) => {
    set((state) => {
      const nextSettings = settings ? { ...state.overlaySettings, ...settings } : state.overlaySettings;
      savePreferences({
        selectedDeviceId: state.selectedDeviceId,
        overlaySettings: nextSettings,
        bufferConfig: state.bufferConfig,
      });
      return { overlayOpen, overlaySettings: nextSettings };
    });
  },
  updateOverlaySettingsLocal: (patch) => {
    set((state) => {
      const nextSettings = { ...state.overlaySettings, ...patch };
      savePreferences({
        selectedDeviceId: state.selectedDeviceId,
        overlaySettings: nextSettings,
        bufferConfig: state.bufferConfig,
      });
      return { overlaySettings: nextSettings };
    });
  },
  updateBufferConfigLocal: (patch) => {
    set((state) => {
      const nextBuffer = { ...state.bufferConfig, ...patch };
      savePreferences({
        selectedDeviceId: state.selectedDeviceId,
        overlaySettings: state.overlaySettings,
        bufferConfig: nextBuffer,
      });
      return { bufferConfig: nextBuffer };
    });
  },

  setSessions: (sessions) => set({ sessions }),
  setSelectedSession: (selectedSession) => set({ selectedSession }),
  setSessionsLoading: (sessionsLoading) => set({ sessionsLoading }),
}));
