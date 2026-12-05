"""Unit tests for LocalAgreement stabilization, overlap deduplication, and pause commit."""

from __future__ import annotations

import asyncio
from collections import deque

import numpy as np

from app.config import TranscriptionConfig
from app.inference.predictor import PredictionResult
from app.services.transcription import (
    RealTimeTranscriptionSession,
    longest_common_prefix_len,
    strip_committed_overlap,
)


class ScriptedPredictor:
    """Deterministic fake predictor ONLY for unit-testing text deduplication logic."""

    def __init__(self, outputs: list[str]) -> None:
        self._outputs = deque(outputs)

    async def transcribe_async(self, audio: np.ndarray, sample_rate: int = 16000) -> PredictionResult:
        text = self._outputs.popleft() if self._outputs else ""
        return PredictionResult(
            text=text,
            inference_time_s=0.05,
            audio_duration_s=len(audio) / float(sample_rate),
            device="test",
        )


def test_strip_committed_overlap_handles_exact_and_clipped_prefix() -> None:
    committed = ["Selamat", "pagi", "semuanya.", "Hari", "ini", "kita", "belajar"]
    assert strip_committed_overlap(["Hari", "ini", "kita", "belajar", "kecerdasan", "buatan"], committed) == [
        "kecerdasan",
        "buatan",
    ]
    # Clipped first syllable ("ri") right before overlapping committed phrase
    assert strip_committed_overlap(["ri", "ini", "kita", "belajar", "algoritma"], committed) == ["algoritma"]
    # Complete duplicate of already-committed tail yields empty list
    assert strip_committed_overlap(["kita", "belajar"], committed) == []


def test_longest_common_prefix_ignores_punctuation_and_case() -> None:
    assert longest_common_prefix_len(["Selamat", "pagi", "semua"], ["selamat", "pagi,", "semuanya"]) == 2


def test_realtime_session_promotes_stable_prefix_without_duplicates() -> None:
    predictor = ScriptedPredictor(
        [
            "Selamat pagi semua",
            "Selamat pagi semuanya. Hari ini",
            "Selamat pagi semuanya. Hari ini kita belajar",
            "Hari ini kita belajar jaringan saraf tiruan.",
        ]
    )
    cfg = TranscriptionConfig(
        buffer_duration_s=6.0,
        overlap_duration_s=2.0,
        update_interval_s=0.5,
        min_audio_duration_s=0.4,
        silence_commit_s=1.0,
        vad_rms_threshold=0.005,
    )
    session = RealTimeTranscriptionSession(predictor=predictor, config=cfg)
    speech_1s = (0.1 * np.sin(2 * np.pi * 300 * np.arange(16000) / 16000)).astype(np.float32)
    silence_1_2s = np.zeros(int(16000 * 1.2), dtype=np.float32)

    async def scenario() -> list[tuple[str, str]]:
        emitted: list[tuple[str, str]] = []
        # Tick 1 -> provisional only
        session.ingest_samples(speech_1s)
        emitted.extend((e.kind, e.text) for e in await session.process_tick())
        # Tick 2 -> "Selamat pagi" agrees and becomes final; "semuanya. Hari ini" is partial
        session.ingest_samples(speech_1s)
        emitted.extend((e.kind, e.text) for e in await session.process_tick())
        # Tick 3 -> "semuanya. Hari ini" agrees and becomes final; "kita belajar" is partial
        session.ingest_samples(speech_1s)
        emitted.extend((e.kind, e.text) for e in await session.process_tick())
        # Pause -> triggers silence commit with overlap stripped ("Hari ini kita belajar" -> "kita belajar" already partial)
        session.ingest_samples(silence_1_2s)
        emitted.extend((e.kind, e.text) for e in await session.process_tick())
        return emitted

    emitted = asyncio.run(scenario())
    finals = [text for kind, text in emitted if kind == "final"]
    joined_final = " ".join(finals)

    assert "Selamat pagi" in finals
    assert joined_final.count("Selamat pagi") == 1
    assert joined_final.count("Hari ini") == 1
    assert "jaringan saraf tiruan." in joined_final
    # Final partial after silence commit should clear provisional display
    assert emitted[-1] == ("partial", "")
