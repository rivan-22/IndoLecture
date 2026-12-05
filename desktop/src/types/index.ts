export type PageId = 'dashboard' | 'live' | 'history' | 'settings';

export type BackendProcessState = 'stopped' | 'starting' | 'running' | 'error';
export type WebSocketState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
export type OverlayPosition = 'bottom' | 'top' | 'custom';
export type OverlayTheme = 'light' | 'dark';

export interface BackendStatusPayload {
  state: BackendProcessState;
  managedByApp: boolean;
  url: string;
  wsUrl: string;
  pid: number | null;
  backendStatus: string;
  modelStatus: string;
  device: string;
  cudaAvailable: boolean;
  cudaDeviceName: string | null;
  mpsAvailable: boolean;
  modelPath: string;
  modelLoadTimeS: number | null;
  fallbackReason: string | null;
  error: string | null;
  lastLogs: string[];
}

export interface OverlaySettings {
  theme: OverlayTheme;
  fontSize: number;
  textColor: string;
  backgroundOpacity: number;
  maxLines: number;
  width: number;
  height: number;
  position: OverlayPosition;
  clickThrough: boolean;
}

export interface OverlaySubtitlePayload {
  confirmedLines: string[];
  provisionalText: string;
  isRecording: boolean;
  connectionStatus: string;
  shortcutLabel?: string;
}

export interface OverlayStateSnapshot {
  isOpen: boolean;
  settings: OverlaySettings;
}

export interface BufferConfig {
  buffer_duration_s: number;
  overlap_duration_s: number;
  update_interval_s: number;
  min_audio_duration_s: number;
  silence_commit_s: number;
  vad_rms_threshold: number;
}

export interface LiveTranscriptSegment {
  id: string;
  text: string;
  timestamp: number;
  inferenceTimeS?: number;
}

export interface SessionSummary {
  id: number;
  title: string;
  created_at: string;
  duration_s: number;
  device: string;
  model_name: string;
  segment_count: number;
  preview: string;
}

export interface TranscriptSegmentRecord {
  id: number;
  session_id: number;
  text: string;
  timestamp_s: number;
  created_at: string;
}

export interface SessionDetail {
  id: number;
  title: string;
  created_at: string;
  duration_s: number;
  device: string;
  model_name: string;
  full_text: string;
  segments: TranscriptSegmentRecord[];
}

export interface AudioDeviceInfo {
  deviceId: string;
  label: string;
}

export interface AppPlatformInfo {
  name: string;
  version: string;
  platform: string;
  arch: string;
  clickThroughShortcut: string;
  clickThroughShortcutLabel: string;
}

export interface IndoLectureBridge {
  getAppInfo: () => Promise<AppPlatformInfo>;
  getBackendStatus: () => Promise<BackendStatusPayload>;
  startBackend: () => Promise<BackendStatusPayload>;
  restartBackend: () => Promise<BackendStatusPayload>;
  onBackendStatus: (callback: (status: BackendStatusPayload) => void) => () => void;
  getMicStatus: () => Promise<string>;
  requestMicAccess: () => Promise<{ granted: boolean; status: string }>;
  getOverlayState: () => Promise<OverlayStateSnapshot>;
  openOverlay: (settings?: Partial<OverlaySettings>) => Promise<OverlayStateSnapshot>;
  closeOverlay: () => Promise<OverlayStateSnapshot>;
  updateOverlaySettings: (patch: Partial<OverlaySettings>) => Promise<OverlayStateSnapshot>;
  toggleOverlayClickThrough: () => Promise<OverlayStateSnapshot>;
  sendOverlaySubtitle: (payload: OverlaySubtitlePayload) => void;
  onOverlayState: (callback: (snapshot: OverlayStateSnapshot) => void) => () => void;
  onOverlaySettings: (callback: (settings: OverlaySettings) => void) => () => void;
  onOverlaySubtitle: (callback: (payload: OverlaySubtitlePayload) => void) => () => void;
}

declare global {
  interface Window {
    indoLecture?: IndoLectureBridge;
  }
}
