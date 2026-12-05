#!/usr/bin/env python3
"""Measure real Apple Silicon M2 performance metrics using a recorded Indonesian speech sample."""

from __future__ import annotations

import asyncio
import json
import statistics
import sys
import time
from pathlib import Path

import numpy as np
import psutil
import soundfile as sf

# Allow running directly as `python scripts/benchmark.py`
BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import TranscriptionConfig, resolve_model_path  # noqa: E402
from app.inference.model_loader import ModelLoader  # noqa: E402
from app.inference.predictor import WhisperPredictor  # noqa: E402
from app.services.transcription import RealTimeTranscriptionSession  # noqa: E402


async def run_benchmark(audio_path: Path, device_pref: str = "auto") -> dict:
    proc = psutil.Process()
    rss_before_mb = proc.memory_info().rss / (1024 * 1024)

    model_dir = resolve_model_path()
    loader = ModelLoader(model_path=model_dir, preferred_device=device_pref)
    loader.load()
    rss_after_load_mb = proc.memory_info().rss / (1024 * 1024)

    predictor = WhisperPredictor(model_loader=loader)

    audio, sr = sf.read(str(audio_path), dtype="float32")
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    audio_dur = len(audio) / float(sr)

    # 1. Measure direct full-utterance inference time (3 steady-state runs)
    direct_times: list[float] = []
    direct_text = ""
    for _ in range(3):
        res = predictor.transcribe_sync(audio, sample_rate=sr)
        direct_times.append(res.inference_time_s)
        direct_text = res.text

    # 2. Measure streaming rolling-buffer latency (simulated real-time 250ms chunks)
    cfg = TranscriptionConfig(
        buffer_duration_s=12.0,
        overlap_duration_s=2.5,
        update_interval_s=1.2,
        min_audio_duration_s=0.8,
        silence_commit_s=1.2,
        vad_rms_threshold=0.008,
    )
    session = RealTimeTranscriptionSession(predictor=predictor, config=cfg, source_sample_rate=sr)

    # Append 1.5s trailing silence to observe silence-triggered commit
    padded = np.concatenate([audio, np.zeros(int(sr * 1.5), dtype=np.float32)])
    pcm_bytes = np.clip(padded * 32767.0, -32768, 32767).astype("<i2").tobytes()
    chunk_samples = int(sr * 0.25)
    chunk_bytes = chunk_samples * 2

    stream_start = time.perf_counter()
    first_caption_time: float | None = None
    tick_latencies: list[float] = []
    finals: list[str] = []
    next_tick_at = stream_start + cfg.update_interval_s

    proc.cpu_percent(interval=None)
    for offset in range(0, len(pcm_bytes), chunk_bytes):
        session.ingest_pcm16(pcm_bytes[offset : offset + chunk_bytes])
        await asyncio.sleep(0.25)
        now = time.perf_counter()
        if now >= next_tick_at:
            t_tick = time.perf_counter()
            events = await session.process_tick()
            tick_elapsed = time.perf_counter() - t_tick
            if events:
                tick_latencies.append(tick_elapsed)
                if first_caption_time is None and any(e.text for e in events):
                    first_caption_time = time.perf_counter() - stream_start
                finals.extend(e.text for e in events if e.kind == "final" and e.text)
            next_tick_at = time.perf_counter() + cfg.update_interval_s

    flush_events = await session.flush()
    finals.extend(e.text for e in flush_events if e.kind == "final" and e.text)
    cpu_pct = proc.cpu_percent(interval=None)
    rss_peak_mb = proc.memory_info().rss / (1024 * 1024)
    predictor.close()

    return {
        "model_path": str(model_dir),
        "device": loader.device,
        "mps_available": loader.mps_available,
        "audio_file": str(audio_path),
        "audio_duration_s": round(audio_dur, 2),
        "model_load_and_warmup_s": loader.load_time_s,
        "direct_inference_mean_s": round(statistics.mean(direct_times), 3),
        "direct_inference_runs_s": [round(t, 3) for t in direct_times],
        "direct_rtf": round(statistics.mean(direct_times) / audio_dur, 3),
        "time_to_first_caption_s": round(first_caption_time, 3) if first_caption_time is not None else None,
        "avg_update_inference_latency_s": round(statistics.mean(tick_latencies), 3) if tick_latencies else None,
        "rss_before_mb": round(rss_before_mb, 1),
        "rss_after_load_mb": round(rss_after_load_mb, 1),
        "rss_after_stream_mb": round(rss_peak_mb, 1),
        "process_cpu_percent": round(cpu_pct, 1),
        "direct_transcription": direct_text,
        "streamed_final_transcription": " ".join(finals),
    }


def main() -> int:
    default_wav = BACKEND_ROOT / "tests" / "fixtures" / "sample_id.wav"
    audio_path = Path(sys.argv[1]) if len(sys.argv) > 1 else default_wav
    device = sys.argv[2] if len(sys.argv) > 2 else "auto"
    metrics = asyncio.run(run_benchmark(audio_path, device))
    print(json.dumps(metrics, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
