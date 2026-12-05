export type BackendProcessState = 'stopped' | 'starting' | 'running' | 'error';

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

export type OverlayPosition = 'bottom' | 'top' | 'custom';
export type OverlayTheme = 'light' | 'dark';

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
