"""Near-real-time rolling-window transcription coordinator with LocalAgreement stabilization."""

from __future__ import annotations

import logging
import re
from collections import deque
from dataclasses import dataclass
from typing import Any, Protocol

import numpy as np

from app.audio.buffer import RollingAudioBuffer
from app.audio.processor import AudioProcessor
from app.config import TranscriptionConfig
from app.inference.predictor import PredictionResult

logger = logging.getLogger(__name__)

_PUNCT_EDGE_RE = re.compile(r"^[^\w]+|[^\w]+$", re.UNICODE)
_SENTENCE_END_CHARS = (".", "!", "?")
_COMMON_SILENCE_HALLUCINATIONS = {
    "terima kasih",
    "terima kasih.",
    "terima kasih banyak",
    "terima kasih banyak.",
    "subtitles by",
    "thank you",
    "thank you.",
    "you",
    "...",
}


class PredictorProtocol(Protocol):
    async def transcribe_async(self, audio: np.ndarray, sample_rate: int = 16000) -> PredictionResult:
        ...


@dataclass
class TranscriptionEvent:
    kind: str  # "partial" | "final"
    text: str
    timestamp: float
    inference_time_s: float | None = None

    def to_ws_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "event": "transcription",
            "type": self.kind,
            "text": self.text,
            "timestamp": round(self.timestamp, 2),
        }
        if self.inference_time_s is not None:
            payload["inference_time_s"] = round(self.inference_time_s, 3)
        return payload


def normalize_word(word: str) -> str:
    """Normalize a word token for overlap and prefix agreement comparisons."""
    return _PUNCT_EDGE_RE.sub("", word.lower()).strip()


def longest_common_prefix_len(prev_words: list[str], curr_words: list[str]) -> int:
    """Return length of normalized longest common prefix between two hypotheses."""
    limit = min(len(prev_words), len(curr_words))
    idx = 0
    while idx < limit:
        a = normalize_word(prev_words[idx])
        b = normalize_word(curr_words[idx])
        if not a or not b or a != b:
            break
        idx += 1
    return idx


def strip_committed_overlap(words: list[str], committed_tail: list[str]) -> list[str]:
    """Strip any prefix of `words` that duplicates the tail of already-committed text."""
    if not words or not committed_tail:
        return list(words)

    norm_words = [normalize_word(w) for w in words]
    norm_tail = [normalize_word(w) for w in committed_tail[-24:]]
    max_k = min(len(norm_words), len(norm_tail))

    # 1. Exact suffix-of-committed == prefix-of-hypothesis alignment
    for k in range(max_k, 0, -1):
        if norm_tail[-k:] == norm_words[:k]:
            return words[k:]

    # 2. Allow up to 2 clipped/noisy leading tokens if followed by >=2 committed tail words
    max_offset = min(2, max(0, len(norm_words) - 2))
    for offset in range(1, max_offset + 1):
        sub_max_k = min(len(norm_words) - offset, len(norm_tail))
        for k in range(sub_max_k, 1, -1):
            if norm_tail[-k:] == norm_words[offset : offset + k]:
                return words[offset + k :]

    # 3. Handle full containment when a shorter overlapping window repeats an already-committed tail
    if len(norm_words) >= 2:
        tail_len = len(norm_tail)
        word_len = len(norm_words)
        for start in range(max(0, tail_len - word_len), -1, -1):
            if norm_tail[start : start + word_len] == norm_words:
                return []

    return list(words)


def _is_likely_hallucination(text: str, window_rms: float, vad_threshold: float) -> bool:
    stripped = text.strip()
    if not stripped:
        return True
    if not any(ch.isalnum() for ch in stripped):
        return True
    lowered = stripped.lower()
    if lowered in _COMMON_SILENCE_HALLUCINATIONS and window_rms < max(vad_threshold * 1.5, 0.012):
        return True
    return False


class RealTimeTranscriptionSession:
    """Coordinates audio buffering, VAD, LocalAgreement stabilization, and deduplication."""

    def __init__(
        self,
        predictor: PredictorProtocol,
        config: TranscriptionConfig | None = None,
        source_sample_rate: int = 16000,
    ) -> None:
        self.predictor = predictor
        self.config = (config or TranscriptionConfig()).clamp()
        self.source_sample_rate = int(source_sample_rate)
        self.processor = AudioProcessor(target_sample_rate=self.config.target_sample_rate)
        self.buffer = RollingAudioBuffer(
            sample_rate=self.config.target_sample_rate,
            max_duration_s=self.config.buffer_duration_s,
            overlap_duration_s=self.config.overlap_duration_s,
        )

        # Short pre-roll (~0.35s) prevents clipping the first syllable when VAD activates
        self._preroll_max_samples = int(0.35 * self.config.target_sample_rate)
        self._preroll_chunks: deque[np.ndarray] = deque()
        self._preroll_samples: int = 0

        self._has_speech_in_window: bool = False
        self._trailing_silence_s: float = 0.0
        self._dirty_since_last_infer: bool = False
        self._inference_in_progress: bool = False
        self._total_audio_s: float = 0.0

        self._prev_hypothesis_words: list[str] = []
        self._committed_tail_words: list[str] = []
        self._last_partial_text: str = ""
        self.confirmed_segments: list[TranscriptionEvent] = []

    def update_config(self, updates: dict[str, Any]) -> TranscriptionConfig:
        """Apply partial configuration updates safely during an active or idle session."""
        merged = TranscriptionConfig(
            target_sample_rate=self.config.target_sample_rate,
            buffer_duration_s=updates.get("buffer_duration_s", self.config.buffer_duration_s),
            overlap_duration_s=updates.get("overlap_duration_s", self.config.overlap_duration_s),
            update_interval_s=updates.get("update_interval_s", self.config.update_interval_s),
            min_audio_duration_s=updates.get("min_audio_duration_s", self.config.min_audio_duration_s),
            silence_commit_s=updates.get("silence_commit_s", self.config.silence_commit_s),
            vad_rms_threshold=updates.get("vad_rms_threshold", self.config.vad_rms_threshold),
        ).clamp()
        self.config = merged
        self.buffer.configure(merged.buffer_duration_s, merged.overlap_duration_s)
        return self.config

    def set_source_sample_rate(self, sample_rate: int) -> None:
        if sample_rate <= 0:
            raise ValueError("source sample_rate must be positive")
        self.source_sample_rate = int(sample_rate)

    def reset(self) -> None:
        self.buffer.reset()
        self._preroll_chunks.clear()
        self._preroll_samples = 0
        self._has_speech_in_window = False
        self._trailing_silence_s = 0.0
        self._dirty_since_last_infer = False
        self._total_audio_s = 0.0
        self._prev_hypothesis_words.clear()
        self._committed_tail_words.clear()
        self._last_partial_text = ""
        self.confirmed_segments.clear()

    def _push_preroll(self, samples: np.ndarray) -> None:
        self._preroll_chunks.append(samples)
        self._preroll_samples += samples.size
        while self._preroll_samples > self._preroll_max_samples and len(self._preroll_chunks) > 1:
            dropped = self._preroll_chunks.popleft()
            self._preroll_samples -= dropped.size

    def _pop_preroll(self) -> np.ndarray:
        if not self._preroll_chunks:
            return np.empty(0, dtype=np.float32)
        merged = np.concatenate(list(self._preroll_chunks))
        self._preroll_chunks.clear()
        self._preroll_samples = 0
        if merged.size > self._preroll_max_samples:
            return merged[-self._preroll_max_samples :]
        return merged

    def ingest_pcm16(self, pcm_bytes: bytes) -> float:
        """Decode, resample, and buffer incoming PCM16 audio; returns chunk RMS."""
        samples = self.processor.process_pcm16_chunk(pcm_bytes, source_rate=self.source_sample_rate)
        return self.ingest_samples(samples)

    def ingest_samples(self, samples: np.ndarray) -> float:
        """Ingest 16 kHz float32 samples into the rolling buffer with VAD tracking."""
        if samples.size == 0:
            return 0.0

        chunk_dur = samples.size / float(self.config.target_sample_rate)
        self._total_audio_s += chunk_dur
        rms = self.processor.compute_rms(samples)
        speech_detected = self.processor.is_speech(samples, self.config.vad_rms_threshold)

        if speech_detected:
            if not self._has_speech_in_window:
                preroll = self._pop_preroll()
                if preroll.size > 0:
                    self.buffer.append(preroll)
                self._has_speech_in_window = True
            self.buffer.append(samples)
            self._trailing_silence_s = 0.0
            self._dirty_since_last_infer = True
        else:
            if self._has_speech_in_window:
                self.buffer.append(samples)
                self._trailing_silence_s += chunk_dur
                self._dirty_since_last_infer = True
            else:
                self._push_preroll(samples)

        return rms

    def _emit_final(self, words: list[str], timestamp: float, inference_time_s: float | None) -> TranscriptionEvent | None:
        text = " ".join(words).strip()
        if not text:
            return None
        event = TranscriptionEvent(
            kind="final",
            text=text,
            timestamp=timestamp,
            inference_time_s=inference_time_s,
        )
        self.confirmed_segments.append(event)
        self._committed_tail_words.extend(words)
        if len(self._committed_tail_words) > 32:
            self._committed_tail_words = self._committed_tail_words[-32:]
        return event

    def _reconcile_hypothesis(
        self,
        raw_text: str,
        timestamp: float,
        inference_time_s: float | None,
        force_flush: bool = False,
        window_trimming: bool = False,
    ) -> list[TranscriptionEvent]:
        """Convert a Whisper window hypothesis into deduplicated final/partial events."""
        events: list[TranscriptionEvent] = []
        words = raw_text.split()
        new_words = strip_committed_overlap(words, self._committed_tail_words)

        if force_flush:
            # Promote remaining words (or last provisional hypothesis if flush returned empty)
            to_commit = new_words if new_words else self._prev_hypothesis_words
            final_ev = self._emit_final(to_commit, timestamp, inference_time_s)
            if final_ev:
                events.append(final_ev)
            if self._last_partial_text:
                self._last_partial_text = ""
                events.append(TranscriptionEvent(kind="partial", text="", timestamp=timestamp))
            self._prev_hypothesis_words.clear()
            return events

        if not new_words:
            return events

        lcp = longest_common_prefix_len(self._prev_hypothesis_words, new_words)
        commit_count = 0

        if lcp > 0:
            if lcp < len(new_words):
                commit_count = lcp
            elif new_words[-1].endswith(_SENTENCE_END_CHARS):
                commit_count = lcp
            elif lcp >= 2:
                # Keep the trailing word provisional while speech is active to avoid mid-word cuts
                commit_count = lcp - 1

        if window_trimming and commit_count == 0 and len(new_words) > 3:
            # Prevent unbounded provisional drift during long uninterrupted monologues
            commit_count = len(new_words) - 2

        if commit_count > 0:
            committed = new_words[:commit_count]
            remaining = new_words[commit_count:]
            final_ev = self._emit_final(committed, timestamp, inference_time_s)
            if final_ev:
                events.append(final_ev)
        else:
            remaining = new_words

        self._prev_hypothesis_words = list(remaining)
        partial_text = " ".join(remaining).strip()
        if partial_text != self._last_partial_text:
            self._last_partial_text = partial_text
            events.append(
                TranscriptionEvent(
                    kind="partial",
                    text=partial_text,
                    timestamp=timestamp,
                    inference_time_s=inference_time_s,
                )
            )

        return events

    async def process_tick(self) -> list[TranscriptionEvent]:
        """Run one periodic transcription cycle without queuing stale work."""
        if self._inference_in_progress or not self._has_speech_in_window:
            return []

        silence_ready_to_commit = self._trailing_silence_s >= self.config.silence_commit_s
        if not self._dirty_since_last_infer and not silence_ready_to_commit:
            return []

        if self.buffer.duration_s < self.config.min_audio_duration_s and not silence_ready_to_commit:
            return []

        self._inference_in_progress = True
        try:
            audio = self.buffer.get_audio()
            window_rms = self.processor.compute_rms(audio)
            timestamp = self._total_audio_s
            self._dirty_since_last_infer = False

            result = await self.predictor.transcribe_async(
                audio,
                sample_rate=self.config.target_sample_rate,
            )

            text = "" if _is_likely_hallucination(result.text, window_rms, self.config.vad_rms_threshold) else result.text

            if silence_ready_to_commit:
                events = self._reconcile_hypothesis(
                    text,
                    timestamp=timestamp,
                    inference_time_s=result.inference_time_s,
                    force_flush=True,
                )
                # Buffer is completely flushed on pause; reset overlap state for the next utterance
                self.buffer.clear_window()
                self._has_speech_in_window = False
                self._trailing_silence_s = 0.0
                self._committed_tail_words.clear()
                return events

            window_trimming = self.buffer.exceeds_max()
            events = self._reconcile_hypothesis(
                text,
                timestamp=timestamp,
                inference_time_s=result.inference_time_s,
                force_flush=False,
                window_trimming=window_trimming,
            )

            if window_trimming:
                self.buffer.trim_to_overlap(self.config.overlap_duration_s)

            return events
        finally:
            self._inference_in_progress = False

    async def flush(self) -> list[TranscriptionEvent]:
        """Flush remaining buffered audio when stopping a lecture session."""
        if not self._has_speech_in_window and not self._prev_hypothesis_words:
            if self._last_partial_text:
                self._last_partial_text = ""
                return [TranscriptionEvent(kind="partial", text="", timestamp=self._total_audio_s)]
            return []

        audio = self.buffer.get_audio()
        timestamp = self._total_audio_s
        text = ""
        inference_time_s: float | None = None

        if audio.size >= int(self.config.target_sample_rate * 0.25):
            window_rms = self.processor.compute_rms(audio)
            result = await self.predictor.transcribe_async(
                audio,
                sample_rate=self.config.target_sample_rate,
            )
            inference_time_s = result.inference_time_s
            if not _is_likely_hallucination(result.text, window_rms, self.config.vad_rms_threshold):
                text = result.text

        events = self._reconcile_hypothesis(
            text,
            timestamp=timestamp,
            inference_time_s=inference_time_s,
            force_flush=True,
        )
        self.buffer.clear_window()
        self._has_speech_in_window = False
        self._trailing_silence_s = 0.0
        self._committed_tail_words.clear()
        return events
