/**
 * AudioWorkletProcessor that captures mono audio, performs anti-aliased
 * windowed-sinc FIR resampling to 16 kHz whenever inputSampleRate != 16000,
 * and emits 250 ms little-endian PCM16 chunks (4000 samples = 8000 bytes).
 */

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 4000; // 250 ms @ 16 kHz
const FIR_HALF_WIDTH = 12; // 25-tap Hann-windowed sinc anti-aliasing filter

function buildLowPassKernel(cutoffNormalized, halfWidth) {
  const length = halfWidth * 2 + 1;
  const kernel = new Float32Array(length);
  let sum = 0;
  for (let i = 0; i < length; i++) {
    const n = i - halfWidth;
    const sinc =
      n === 0
        ? 2 * cutoffNormalized
        : Math.sin(2 * Math.PI * cutoffNormalized * n) / (Math.PI * n);
    const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (length - 1)));
    const val = sinc * hann;
    kernel[i] = val;
    sum += val;
  }
  if (sum !== 0) {
    for (let i = 0; i < length; i++) {
      kernel[i] /= sum;
    }
  }
  return kernel;
}

class Pcm16ResamplingProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.targetRate = opts.targetSampleRate || TARGET_SAMPLE_RATE;
    this.chunkSize = opts.chunkSamples || CHUNK_SAMPLES;
    this.inputRate = sampleRate;
    this.ratio = this.inputRate / this.targetRate;

    this.needsResample = Math.abs(this.inputRate - this.targetRate) > 1;
    // Anti-aliasing cutoff below Nyquist of target sample rate
    const cutoff = this.needsResample
      ? Math.min(0.45, 0.45 * (this.targetRate / this.inputRate))
      : 0.45;
    this.kernel = this.needsResample ? buildLowPassKernel(cutoff, FIR_HALF_WIDTH) : null;

    // Continuous input buffer for seamless FIR convolution across 128-frame quanta
    this.inputRing = new Float32Array(0);
    this.readPos = this.needsResample ? FIR_HALF_WIDTH : 0;

    this.outBuffer = new Int16Array(this.chunkSize);
    this.outIndex = 0;
    this.energyAcc = 0;
    this.energyCount = 0;
  }

  _appendMono(inputChannelData) {
    const numChannels = inputChannelData.length;
    if (numChannels === 0) return;
    const frameLen = inputChannelData[0].length;
    if (frameLen === 0) return;

    const mono = new Float32Array(frameLen);
    if (numChannels === 1) {
      mono.set(inputChannelData[0]);
    } else {
      for (let i = 0; i < frameLen; i++) {
        let s = 0;
        for (let ch = 0; ch < numChannels; ch++) {
          s += inputChannelData[ch][i];
        }
        mono[i] = s / numChannels;
      }
    }

    const merged = new Float32Array(this.inputRing.length + frameLen);
    merged.set(this.inputRing, 0);
    merged.set(mono, this.inputRing.length);
    this.inputRing = merged;
  }

  _pushOutputSample(sampleFloat) {
    const clamped = Math.max(-1, Math.min(1, sampleFloat));
    this.energyAcc += clamped * clamped;
    this.energyCount += 1;

    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    this.outBuffer[this.outIndex++] = Math.max(-32768, Math.min(32767, int16));

    if (this.outIndex >= this.chunkSize) {
      const rms = this.energyCount > 0 ? Math.sqrt(this.energyAcc / this.energyCount) : 0;
      const pcmCopy = new Int16Array(this.outBuffer);
      this.port.postMessage(
        {
          type: 'pcm',
          sampleRate: this.targetRate,
          rms,
          buffer: pcmCopy.buffer,
        },
        [pcmCopy.buffer]
      );
      this.outIndex = 0;
      this.energyAcc = 0;
      this.energyCount = 0;
    }
  }

  _filterAt(idx) {
    const k = this.kernel;
    const ring = this.inputRing;
    let acc = 0;
    const base = idx - FIR_HALF_WIDTH;
    for (let j = 0; j < k.length; j++) {
      acc += ring[base + j] * k[j];
    }
    return acc;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }

    this._appendMono(input);

    if (!this.needsResample) {
      for (let i = 0; i < this.inputRing.length; i++) {
        this._pushOutputSample(this.inputRing[i]);
      }
      this.inputRing = new Float32Array(0);
      return true;
    }

    // Resample using FIR anti-aliasing filter + linear interpolation between filtered taps
    const maxReadable = this.inputRing.length - FIR_HALF_WIDTH - 2;
    while (this.readPos < maxReadable) {
      const i0 = Math.floor(this.readPos);
      const frac = this.readPos - i0;
      const y0 = this._filterAt(i0);
      const y1 = this._filterAt(i0 + 1);
      this._pushOutputSample(y0 + (y1 - y0) * frac);
      this.readPos += this.ratio;
    }

    // Trim consumed input samples while preserving FIR lookback window
    const dropCount = Math.floor(this.readPos) - FIR_HALF_WIDTH;
    if (dropCount > 0) {
      this.inputRing = this.inputRing.subarray(dropCount);
      this.readPos -= dropCount;
    }

    return true;
  }
}

registerProcessor('pcm16-resampling-processor', Pcm16ResamplingProcessor);
