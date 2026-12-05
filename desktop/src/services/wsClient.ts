import { BufferConfig, WebSocketState } from '../types';

export interface BackendWsMessage {
  event: string;
  type?: 'partial' | 'final';
  text?: string;
  timestamp?: number;
  inference_time_s?: number;
  status?: string;
  device?: string;
  cuda_available?: boolean;
  cuda_device_name?: string | null;
  mps_available?: boolean;
  model_path?: string;
  model_load_time_s?: number | null;
  fallback_reason?: string | null;
  error?: string | null;
  message?: string;
  code?: string;
  duration_s?: number;
}

export interface WsClientCallbacks {
  onStateChange: (state: WebSocketState) => void;
  onMessage: (message: BackendWsMessage) => void;
}

export class TranscriptionWsClient {
  private ws: WebSocket | null = null;
  private url = 'ws://127.0.0.1:8765/ws/transcription';
  private callbacks: WsClientCallbacks;
  private shouldReconnect = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;

  constructor(callbacks: WsClientCallbacks) {
    this.callbacks = callbacks;
  }

  connect(url: string): void {
    this.url = url;
    this.shouldReconnect = true;
    this.clearReconnectTimer();

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.callbacks.onStateChange(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

    try {
      const socket = new WebSocket(this.url);
      socket.binaryType = 'arraybuffer';
      this.ws = socket;

      socket.onopen = () => {
        this.reconnectAttempt = 0;
        this.callbacks.onStateChange('connected');
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        try {
          const parsed = JSON.parse(event.data) as BackendWsMessage;
          this.callbacks.onMessage(parsed);
        } catch {
          // Ignore malformed frame
        }
      };

      socket.onerror = () => {
        // Close event handles reconnect scheduling cleanly
      };

      socket.onclose = () => {
        this.ws = null;
        if (this.shouldReconnect) {
          this.scheduleReconnect();
        } else {
          this.callbacks.onStateChange('disconnected');
        }
      };
    } catch {
      if (this.shouldReconnect) {
        this.scheduleReconnect();
      }
    }
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.clearReconnectTimer();
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client disconnect');
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.callbacks.onStateChange('disconnected');
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  sendStartRecording(sampleRate: number, config: BufferConfig): boolean {
    return this.sendJson({
      type: 'start_recording',
      sample_rate: sampleRate,
      config,
    });
  }

  sendStopRecording(): boolean {
    return this.sendJson({ type: 'stop_recording' });
  }

  sendUpdateConfig(config: Partial<BufferConfig>): boolean {
    return this.sendJson({ type: 'update_config', config });
  }

  sendPcmChunk(buffer: ArrayBuffer): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(buffer);
    return true;
  }

  private sendJson(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    this.callbacks.onStateChange('reconnecting');
    const delayMs = Math.min(5000, 1000 * Math.pow(1.6, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.clearReconnectTimer();
    this.reconnectTimer = window.setTimeout(() => {
      if (this.shouldReconnect) {
        this.connect(this.url);
      }
    }, delayMs);
  }
}
