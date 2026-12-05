"""Rolling audio window buffer supporting configurable window and overlap durations."""

from __future__ import annotations

from collections import deque

import numpy as np


class RollingAudioBuffer:
    """Maintains a rolling float32 mono audio buffer for overlapping Whisper windows."""

    def __init__(
        self,
        sample_rate: int = 16000,
        max_duration_s: float = 12.0,
        overlap_duration_s: float = 2.5,
    ) -> None:
        if sample_rate <= 0:
            raise ValueError("sample_rate must be positive")
        self.sample_rate = sample_rate
        self.max_duration_s = max(2.0, float(max_duration_s))
        self.overlap_duration_s = max(0.0, min(self.max_duration_s * 0.5, float(overlap_duration_s)))

        self._chunks: deque[np.ndarray] = deque()
        self._num_samples: int = 0
        self._total_samples_received: int = 0
        self._window_start_sample: int = 0

    def configure(self, max_duration_s: float, overlap_duration_s: float) -> None:
        self.max_duration_s = max(2.0, float(max_duration_s))
        self.overlap_duration_s = max(0.0, min(self.max_duration_s * 0.5, float(overlap_duration_s)))

    def append(self, samples: np.ndarray) -> None:
        if samples.size == 0:
            return
        chunk = np.asarray(samples, dtype=np.float32).reshape(-1)
        self._chunks.append(chunk)
        self._num_samples += chunk.size
        self._total_samples_received += chunk.size

    @property
    def num_samples(self) -> int:
        return self._num_samples

    @property
    def duration_s(self) -> float:
        return self._num_samples / float(self.sample_rate)

    @property
    def total_duration_s(self) -> float:
        return self._total_samples_received / float(self.sample_rate)

    @property
    def window_start_s(self) -> float:
        return self._window_start_sample / float(self.sample_rate)

    def exceeds_max(self) -> bool:
        return self.duration_s >= self.max_duration_s

    def get_audio(self) -> np.ndarray:
        if self._num_samples == 0:
            return np.empty(0, dtype=np.float32)
        if len(self._chunks) == 1:
            return self._chunks[0].copy()
        merged = np.concatenate(list(self._chunks))
        self._chunks.clear()
        self._chunks.append(merged)
        return merged.copy()

    def trim_to_overlap(self, keep_seconds: float | None = None) -> float:
        """Keep only the most recent `keep_seconds` of audio and drop older samples."""
        keep_s = self.overlap_duration_s if keep_seconds is None else max(0.0, float(keep_seconds))
        keep_samples = int(round(keep_s * self.sample_rate))
        if keep_samples <= 0:
            dropped = self._num_samples
            self._chunks.clear()
            self._num_samples = 0
            self._window_start_sample = self._total_samples_received
            return dropped / float(self.sample_rate)

        if self._num_samples <= keep_samples:
            return 0.0

        audio = self.get_audio()
        dropped = audio.size - keep_samples
        tail = audio[-keep_samples:].copy()
        self._chunks.clear()
        self._chunks.append(tail)
        self._num_samples = tail.size
        self._window_start_sample += dropped
        return dropped / float(self.sample_rate)

    def clear_window(self) -> None:
        """Clear the active rolling audio window while preserving total session elapsed time."""
        self._chunks.clear()
        self._num_samples = 0
        self._window_start_sample = self._total_samples_received

    def reset(self) -> None:
        """Reset all buffer samples and session timing counters."""
        self._chunks.clear()
        self._num_samples = 0
        self._total_samples_received = 0
        self._window_start_sample = 0
