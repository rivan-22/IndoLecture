import { AudioInputOptions, AudioInputSource } from './AudioInputSource';

interface WorkletPcmMessage {
  type: 'pcm';
  sampleRate: number;
  rms: number;
  buffer: ArrayBuffer;
}

export class MicrophoneAudioSource implements AudioInputSource {
  readonly kind = 'microphone' as const;
  private stream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private sinkGainNode: GainNode | null = null;
  private _isActive = false;
  private _outputSampleRate = 16000;

  get isActive(): boolean {
    return this._isActive;
  }

  get outputSampleRate(): number {
    return this._outputSampleRate;
  }

  async start(
    options: AudioInputOptions
  ): Promise<{ actualInputSampleRate: number; outputSampleRate: number }> {
    await this.stop();

    const targetRate = options.targetSampleRate ?? 16000;
    this._outputSampleRate = targetRate;

    const audioConstraints: MediaTrackConstraints = {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };

    if (options.deviceId && options.deviceId !== 'default') {
      audioConstraints.deviceId = { exact: options.deviceId };
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
      video: false,
    });
    this.stream = stream;

    // Create AudioContext at native device rate so our AudioWorklet performs deterministic FIR resampling
    const audioContext = new AudioContext();
    this.audioContext = audioContext;
    if (audioContext.state === 'suspended') {
      await audioContext.resume();
    }

    const workletUrl = new URL('./pcm-worklet.js', window.location.href).href;
    await audioContext.audioWorklet.addModule(workletUrl);

    const sourceNode = audioContext.createMediaStreamSource(stream);
    const workletNode = new AudioWorkletNode(audioContext, 'pcm16-resampling-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      processorOptions: {
        targetSampleRate: targetRate,
        chunkSamples: Math.round(targetRate * 0.25),
      },
    });

    // Silent gain keeps the Web Audio graph pulling without playing mic audio back through speakers
    const sinkGain = audioContext.createGain();
    sinkGain.gain.value = 0;

    workletNode.port.onmessage = (event: MessageEvent<WorkletPcmMessage>) => {
      const msg = event.data;
      if (!msg || msg.type !== 'pcm') return;
      options.onChunk({
        pcm16Buffer: msg.buffer,
        sampleRate: msg.sampleRate,
        rms: msg.rms,
      });
    };

    workletNode.onprocessorerror = () => {
      options.onError?.(new Error('AudioWorklet processor encountered a runtime error.'));
    };

    sourceNode.connect(workletNode);
    workletNode.connect(sinkGain);
    sinkGain.connect(audioContext.destination);

    this.sourceNode = sourceNode;
    this.workletNode = workletNode;
    this.sinkGainNode = sinkGain;
    this._isActive = true;

    return {
      actualInputSampleRate: audioContext.sampleRate,
      outputSampleRate: targetRate,
    };
  }

  async stop(): Promise<void> {
    this._isActive = false;

    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      try {
        this.workletNode.disconnect();
      } catch {
        // Ignore
      }
      this.workletNode = null;
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore
      }
      this.sourceNode = null;
    }

    if (this.sinkGainNode) {
      try {
        this.sinkGainNode.disconnect();
      } catch {
        // Ignore
      }
      this.sinkGainNode = null;
    }

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }

    if (this.audioContext) {
      try {
        await this.audioContext.close();
      } catch {
        // Ignore
      }
      this.audioContext = null;
    }
  }
}

export async function enumerateMicrophones(): Promise<Array<{ deviceId: string; label: string }>> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === 'audioinput')
    .map((d, idx) => ({
      deviceId: d.deviceId,
      label: d.label || `Microphone ${idx + 1}`,
    }));
}
