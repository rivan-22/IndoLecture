#!/usr/bin/env python3
"""Validate the local fine-tuned Whisper Small Indonesian model on CUDA, Apple MPS, or CPU."""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

REQUIRED_FILES = [
    "model.safetensors",
    "config.json",
    "generation_config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "preprocessor_config.json",
    "processor_config.json",
]

OPTIONAL_FILES = [
    "training_args.bin",
    "vocab.json",
    "merges.txt",
]


def resolve_model_dir(explicit_path: str | None = None) -> Path:
    repo_root = Path(__file__).resolve().parents[2]
    candidates: list[Path] = []
    if explicit_path:
        candidates.append(Path(explicit_path).expanduser().resolve())
    env_path = os.environ.get("INDOLECTURE_MODEL_PATH")
    if env_path:
        candidates.append(Path(env_path).expanduser().resolve())
    candidates.extend(
        [
            repo_root / "model" / "whisper-small-id",
            repo_root / "models" / "whisper-small-id",
        ]
    )
    for candidate in candidates:
        if candidate.is_dir():
            return candidate
    searched = "\n  - ".join(str(c) for c in candidates)
    raise FileNotFoundError(f"Model directory not found. Checked:\n  - {searched}")


def sync_device(torch_mod, device: str) -> None:
    if device == "cuda" and torch_mod.cuda.is_available():
        torch_mod.cuda.synchronize()
    elif device == "mps":
        mps_backend = getattr(torch_mod.backends, "mps", None)
        if mps_backend is not None and mps_backend.is_available():
            torch_mod.mps.synchronize()


def transcribe_once(model, processor, audio_array, sampling_rate: int, device: str) -> tuple[str, float]:
    import torch

    inputs = processor(
        audio_array,
        sampling_rate=sampling_rate,
        return_tensors="pt",
    )
    input_features = inputs.input_features.to(device)

    t0 = time.perf_counter()
    with torch.no_grad():
        predicted_ids = model.generate(
            input_features,
            language="indonesian",
            task="transcribe",
            max_length=144,
        )
    sync_device(torch, device)
    elapsed = time.perf_counter() - t0

    text = processor.batch_decode(
        predicted_ids,
        skip_special_tokens=True,
        clean_up_tokenization_spaces=False,
    )[0].strip()
    return text, elapsed


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate local fine-tuned Whisper Small Indonesian model.")
    parser.add_argument("--model-path", type=str, default=None, help="Explicit path to model directory.")
    parser.add_argument("--audio", type=str, default=None, help="Path to a 16 kHz Indonesian WAV audio file.")
    parser.add_argument(
        "--device",
        type=str,
        default="auto",
        choices=["auto", "cuda", "mps", "cpu"],
        help="Force inference device or auto-select (CUDA -> MPS -> CPU).",
    )
    args = parser.parse_args()

    print("=== IndoLecture Caption: Local Whisper Model Validation ===")

    try:
        model_dir = resolve_model_dir(args.model_path)
    except FileNotFoundError as exc:
        print(f"[FAIL] {exc}")
        return 1
    print(f"[OK] Model directory found: {model_dir}")

    missing_required = [f for f in REQUIRED_FILES if not (model_dir / f).is_file()]
    missing_optional = [f for f in OPTIONAL_FILES if not (model_dir / f).is_file()]
    for f in REQUIRED_FILES:
        path = model_dir / f
        if path.is_file():
            size_mb = path.stat().st_size / (1024 * 1024)
            print(f"  [OK] {f} ({size_mb:.2f} MB)")
        else:
            print(f"  [MISSING] {f}")
    if missing_optional:
        print(f"  [INFO] Optional/legacy files not present: {', '.join(missing_optional)}")
    if missing_required:
        print(f"[FAIL] Missing required model files: {', '.join(missing_required)}")
        return 1

    import numpy as np
    import soundfile as sf
    import torch
    import transformers
    from scipy.signal import resample_poly
    from transformers import WhisperForConditionalGeneration, WhisperProcessor

    cuda_avail = bool(torch.cuda.is_available())
    cuda_name = torch.cuda.get_device_name(0) if cuda_avail else "none"
    mps_backend = getattr(torch.backends, "mps", None)
    mps_avail = bool(mps_backend is not None and mps_backend.is_available())

    print(f"[INFO] Python: {sys.version.split()[0]}")
    print(f"[INFO] PyTorch: {torch.__version__} | CUDA: {cuda_avail} ({cuda_name}) | MPS: {mps_avail}")
    print(f"[INFO] Transformers: {transformers.__version__}")

    t_proc = time.perf_counter()
    processor = WhisperProcessor.from_pretrained(str(model_dir), local_files_only=True)
    proc_elapsed = time.perf_counter() - t_proc
    print(f"[OK] WhisperProcessor loaded locally in {proc_elapsed:.2f}s")

    t_model = time.perf_counter()
    model = WhisperForConditionalGeneration.from_pretrained(str(model_dir), local_files_only=True)
    model.eval()
    model.generation_config.language = "indonesian"
    model.generation_config.task = "transcribe"
    model.generation_config.forced_decoder_ids = None
    model.generation_config.max_new_tokens = None
    model.generation_config.max_length = 144
    model.config.forced_decoder_ids = None
    model_elapsed = time.perf_counter() - t_model
    print(f"[OK] WhisperForConditionalGeneration loaded locally in {model_elapsed:.2f}s")

    if args.device == "auto":
        if cuda_avail:
            device = "cuda"
        elif mps_avail:
            device = "mps"
        else:
            device = "cpu"
    else:
        device = args.device
    print(f"[INFO] Target device: {device}")

    repo_root = Path(__file__).resolve().parents[2]
    audio_path = Path(args.audio) if args.audio else (repo_root / "backend" / "tests" / "fixtures" / "sample_id.wav")
    if not audio_path.is_file():
        print(f"[WARN] No test audio found at {audio_path}. Running silence tensor check only.")
        audio = np.zeros(16000 * 2, dtype=np.float32)
        sr = 16000
    else:
        audio, sr = sf.read(str(audio_path), dtype="float32")
        if audio.ndim > 1:
            audio = audio.mean(axis=1)
        if sr != 16000:
            from math import gcd

            g = gcd(sr, 16000)
            audio = resample_poly(audio, 16000 // g, sr // g).astype(np.float32)
            sr = 16000
        print(f"[OK] Loaded test audio: {audio_path} ({len(audio)/sr:.2f}s @ {sr} Hz)")

    active_device = device
    try:
        t_move = time.perf_counter()
        model.to(active_device)
        sync_device(torch, active_device)
        print(f"[OK] Moved model to {active_device} in {time.perf_counter() - t_move:.2f}s")

        _, t1 = transcribe_once(model, processor, audio, sr, active_device)
        text2, t2 = transcribe_once(model, processor, audio, sr, active_device)
        audio_dur = len(audio) / sr
        print(f"[OK] Device '{active_device}' warmup: {t1:.3f}s | steady-state: {t2:.3f}s (RTF={t2/audio_dur:.3f})")
        print(f"[OK] Transcription output: {text2!r}")
    except Exception as exc:
        print(f"[WARN] Inference failed on device '{active_device}': {type(exc).__name__}: {exc}")
        if active_device in ("cuda", "mps") and args.device == "auto":
            print("[INFO] Falling back to CPU...")
            active_device = "cpu"
            model.to("cpu")
            text2, t2 = transcribe_once(model, processor, audio, sr, "cpu")
            audio_dur = len(audio) / sr
            print(f"[OK] CPU fallback inference: {t2:.3f}s (RTF={t2/audio_dur:.3f})")
            print(f"[OK] Transcription output: {text2!r}")
        else:
            return 1

    print(f"=== Validation PASSED on device={active_device} (total load={proc_elapsed + model_elapsed:.2f}s) ===")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
