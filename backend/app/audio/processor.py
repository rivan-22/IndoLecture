"""Audio validation, PCM16 decoding, polyphase resampling, and simple energy VAD."""

from __future__ import annotations

from math import gcd

import numpy as np
from scipy.signal import resample_poly


class AudioProcessor:
    """Converts incoming binary PCM16 mono audio into 16 kHz float32 Whisper input."""

    def __init__(self, target_sample_rate: int = 16000) -> None:
        if target_sample_rate <= 0:
            raise ValueError("target_sample_rate must be positive")
        self.target_sample_rate = target_sample_rate

    @staticmethod
    def pcm16_bytes_to_float32(pcm_bytes: bytes) -> np.ndarray:
        """Decode little-endian mono PCM16 bytes into float32 samples in [-1.0, 1.0]."""
        if not pcm_bytes:
            return np.empty(0, dtype=np.float32)
        if len(pcm_bytes) % 2 != 0:
            raise ValueError(f"Invalid PCM16 byte length ({len(pcm_bytes)}): expected an even number of bytes")
        samples_i16 = np.frombuffer(pcm_bytes, dtype="<i2")
        return (samples_i16.astype(np.float32) / 32768.0).clip(-1.0, 1.0)

    @staticmethod
    def resample(audio: np.ndarray, source_rate: int, target_rate: int = 16000) -> np.ndarray:
        """Properly resample 1D float32 audio using anti-aliased polyphase filtering."""
        if source_rate <= 0 or target_rate <= 0:
            raise ValueError("Sample rates must be positive integers")
        if audio.size == 0 or source_rate == target_rate:
            return np.asarray(audio, dtype=np.float32)

        divisor = gcd(int(source_rate), int(target_rate))
        up = int(target_rate) // divisor
        down = int(source_rate) // divisor
        resampled = resample_poly(audio.astype(np.float32, copy=False), up, down)
        return np.asarray(resampled, dtype=np.float32).clip(-1.0, 1.0)

    def process_pcm16_chunk(self, pcm_bytes: bytes, source_rate: int | None = None) -> np.ndarray:
        """Validate, decode, and resample a binary PCM16 audio chunk to target_sample_rate."""
        audio = self.pcm16_bytes_to_float32(pcm_bytes)
        if audio.size == 0:
            return audio
        in_rate = self.target_sample_rate if source_rate is None else int(source_rate)
        if in_rate != self.target_sample_rate:
            audio = self.resample(audio, in_rate, self.target_sample_rate)
        if not np.all(np.isfinite(audio)):
            audio = np.nan_to_num(audio, nan=0.0, posinf=1.0, neginf=-1.0)
        return audio

    @staticmethod
    def compute_rms(audio: np.ndarray) -> float:
        """Compute root-mean-square amplitude of a float32 audio buffer."""
        if audio.size == 0:
            return 0.0
        return float(np.sqrt(np.mean(np.square(audio, dtype=np.float64))))

    @classmethod
    def is_speech(cls, audio: np.ndarray, rms_threshold: float = 0.008) -> bool:
        """Return True if chunk RMS energy exceeds the speech activity threshold."""
        if rms_threshold <= 0.0:
            return audio.size > 0
        return cls.compute_rms(audio) >= rms_threshold
