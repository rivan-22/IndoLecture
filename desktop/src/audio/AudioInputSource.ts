/**
 * Extensible audio input abstraction designed so macOS system audio capture
 * (e.g., ScreenCaptureKit / CoreAudio tap) can be added later alongside microphone capture.
 */

export interface AudioChunkPayload {
  pcm16Buffer: ArrayBuffer;
  sampleRate: number;
  rms: number;
}

export interface AudioInputOptions {
  deviceId?: string;
  targetSampleRate?: number;
  onChunk: (chunk: AudioChunkPayload) => void;
  onError?: (error: Error) => void;
}

export interface AudioInputSource {
  readonly kind: 'microphone' | 'system';
  readonly isActive: boolean;
  readonly outputSampleRate: number;
  start(options: AudioInputOptions): Promise<{ actualInputSampleRate: number; outputSampleRate: number }>;
  stop(): Promise<void>;
}
