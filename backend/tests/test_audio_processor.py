"""Unit tests for PCM16 audio preprocessing, polyphase resampling, VAD, and rolling buffer."""

from __future__ import annotations

import numpy as np
import pytest

from app.audio.buffer import RollingAudioBuffer
from app.audio.processor import AudioProcessor


def test_pcm16_decoding_and_validation() -> None:
    samples = np.array([0, 16384, -16384, 32767, -32768], dtype="<i2")
    decoded = AudioProcessor.pcm16_bytes_to_float32(samples.tobytes())
    assert decoded.dtype == np.float32
    assert np.allclose(decoded, [0.0, 0.5, -0.5, 32767 / 32768, -1.0], atol=1e-4)

    with pytest.raises(ValueError, match="even number of bytes"):
        AudioProcessor.pcm16_bytes_to_float32(b"\x00\x01\x02")


def test_polyphase_resampling_preserves_duration_and_frequency() -> None:
    # 1 second 440 Hz sine wave at 48 kHz -> must become 16000 samples with dominant 440 Hz peak
    sr_in = 48000
    sr_out = 16000
    t = np.arange(sr_in, dtype=np.float32) / sr_in
    tone_48k = 0.5 * np.sin(2.0 * np.pi * 440.0 * t)
    pcm_bytes = (tone_48k * 32767.0).astype("<i2").tobytes()

    proc = AudioProcessor(target_sample_rate=sr_out)
    out = proc.process_pcm16_chunk(pcm_bytes, source_rate=sr_in)

    assert abs(len(out) - sr_out) <= 4
    spectrum = np.abs(np.fft.rfft(out))
    freqs = np.fft.rfftfreq(len(out), d=1.0 / sr_out)
    peak_freq = freqs[int(np.argmax(spectrum))]
    assert abs(peak_freq - 440.0) < 2.0


def test_vad_distinguishes_silence_from_signal() -> None:
    silence = np.zeros(1600, dtype=np.float32)
    loud = 0.2 * np.ones(1600, dtype=np.float32)
    assert AudioProcessor.is_speech(silence, rms_threshold=0.008) is False
    assert AudioProcessor.is_speech(loud, rms_threshold=0.008) is True


def test_rolling_audio_buffer_trim_and_overlap() -> None:
    buf = RollingAudioBuffer(sample_rate=16000, max_duration_s=5.0, overlap_duration_s=1.5)
    for idx in range(6):
        chunk = np.full(16000, fill_value=float(idx), dtype=np.float32)
        buf.append(chunk)

    assert buf.exceeds_max() is True
    assert pytest.approx(buf.duration_s, rel=1e-3) == 6.0
    assert pytest.approx(buf.total_duration_s, rel=1e-3) == 6.0

    dropped = buf.trim_to_overlap(1.5)
    assert pytest.approx(dropped, rel=1e-3) == 4.5
    assert pytest.approx(buf.duration_s, rel=1e-3) == 1.5
    assert pytest.approx(buf.window_start_s, rel=1e-3) == 4.5
    tail = buf.get_audio()
    # Last 1.0s came from chunk index 5, preceded by 0.5s from chunk index 4
    assert np.all(tail[-16000:] == 5.0)
    assert np.all(tail[:8000] == 4.0)
