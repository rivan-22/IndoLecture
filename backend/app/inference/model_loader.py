"""Local fine-tuned Whisper Small Indonesian model loader with CUDA, Apple MPS, and CPU support."""

from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Any

import numpy as np
import torch
from transformers import WhisperForConditionalGeneration, WhisperProcessor

from app.config import REQUIRED_MODEL_FILES

logger = logging.getLogger(__name__)


def is_cuda_available() -> bool:
    try:
        return bool(torch.cuda.is_available())
    except Exception:
        return False


def get_cuda_device_name() -> str | None:
    if not is_cuda_available():
        return None
    try:
        return str(torch.cuda.get_device_name(0))
    except Exception:
        return None


def is_mps_available() -> bool:
    try:
        mps_backend = getattr(torch.backends, "mps", None)
        return bool(mps_backend is not None and mps_backend.is_available())
    except Exception:
        return False


def synchronize_device(device: str) -> None:
    """Synchronize asynchronous GPU execution so latency measurements reflect true completion."""
    if device == "cuda" and is_cuda_available():
        torch.cuda.synchronize()
    elif device == "mps" and is_mps_available():
        torch.mps.synchronize()


class ModelLoader:
    """Loads and validates the local fine-tuned Whisper Small Indonesian model."""

    def __init__(
        self,
        model_path: Path,
        preferred_device: str = "auto",
        language: str = "indonesian",
        task: str = "transcribe",
        max_new_tokens: int = 128,
    ) -> None:
        self.model_path = Path(model_path)
        self.preferred_device = preferred_device.lower()
        self.language = language
        self.task = task
        self.max_new_tokens = max_new_tokens

        self.processor: WhisperProcessor | None = None
        self.model: WhisperForConditionalGeneration | None = None
        self.status: str = "idle"
        self.device: str = "uninitialized"
        self.cuda_available: bool = is_cuda_available()
        self.cuda_device_name: str | None = get_cuda_device_name()
        self.mps_available: bool = is_mps_available()
        self.load_time_s: float | None = None
        self.fallback_reason: str | None = None
        self.error: str | None = None

    @property
    def is_ready(self) -> bool:
        return self.status == "ready" and self.model is not None and self.processor is not None

    def validate_model_files(self) -> list[str]:
        """Return list of missing required files in model_path."""
        if not self.model_path.is_dir():
            return [f"directory:{self.model_path}"]
        return [name for name in REQUIRED_MODEL_FILES if not (self.model_path / name).is_file()]

    def _select_initial_device(self) -> str:
        """Select inference device in priority order: NVIDIA CUDA -> Apple MPS -> CPU."""
        self.cuda_available = is_cuda_available()
        self.cuda_device_name = get_cuda_device_name()
        self.mps_available = is_mps_available()

        if self.preferred_device == "cpu":
            return "cpu"
        if self.preferred_device == "cuda":
            if self.cuda_available:
                return "cuda"
            self.fallback_reason = "CUDA requested but torch.cuda.is_available() is False"
            return "cpu"
        if self.preferred_device == "mps":
            if self.mps_available:
                return "mps"
            self.fallback_reason = "MPS requested but torch.backends.mps.is_available() is False"
            return "cpu"

        if self.cuda_available:
            return "cuda"
        if self.mps_available:
            return "mps"
        return "cpu"

    def _warmup_on_device(self, device: str) -> None:
        """Run a short silent inference to verify op compatibility and warm up GPU kernels."""
        assert self.model is not None and self.processor is not None
        self.model.to(device)
        synchronize_device(device)

        silent = np.zeros(8000, dtype=np.float32)
        inputs = self.processor(silent, sampling_rate=16000, return_tensors="pt")
        input_features = inputs.input_features.to(device)
        with torch.no_grad():
            _ = self.model.generate(
                input_features,
                language=self.language,
                task=self.task,
                max_length=24,
            )
        synchronize_device(device)

    def load(self) -> None:
        """Load local WhisperProcessor and WhisperForConditionalGeneration without network access."""
        self.status = "loading"
        self.error = None
        self.fallback_reason = None
        t0 = time.perf_counter()

        try:
            missing = self.validate_model_files()
            if missing:
                raise FileNotFoundError(
                    f"Local fine-tuned Whisper model incomplete at {self.model_path}. "
                    f"Missing: {', '.join(missing)}"
                )

            logger.info("Loading local WhisperProcessor from %s", self.model_path)
            processor = WhisperProcessor.from_pretrained(
                str(self.model_path),
                local_files_only=True,
            )

            logger.info("Loading local WhisperForConditionalGeneration from %s", self.model_path)
            model = WhisperForConditionalGeneration.from_pretrained(
                str(self.model_path),
                local_files_only=True,
            )
            model.eval()
            model.generation_config.language = self.language
            model.generation_config.task = self.task
            model.generation_config.forced_decoder_ids = None
            model.generation_config.max_new_tokens = None
            model.generation_config.max_length = min(448, max(64, self.max_new_tokens + 16))
            model.config.forced_decoder_ids = None

            self.processor = processor
            self.model = model

            target_device = self._select_initial_device()
            logger.info("Initializing Whisper inference on device=%s", target_device)

            try:
                self._warmup_on_device(target_device)
                self.device = target_device
            except Exception as accel_exc:
                if target_device in ("cuda", "mps"):
                    logger.warning(
                        "%s initialization/warmup failed (%s: %s); falling back to CPU.",
                        target_device.upper(),
                        type(accel_exc).__name__,
                        accel_exc,
                    )
                    self.fallback_reason = (
                        f"{target_device.upper()} failed ({type(accel_exc).__name__}: {accel_exc})"
                    )
                    self._warmup_on_device("cpu")
                    self.device = "cpu"
                else:
                    raise

            self.load_time_s = round(time.perf_counter() - t0, 3)
            self.status = "ready"
            logger.info(
                "Whisper model ready on device=%s in %.2fs",
                self.device,
                self.load_time_s,
            )
        except Exception as exc:
            self.status = "error"
            self.error = f"{type(exc).__name__}: {exc}"
            self.load_time_s = round(time.perf_counter() - t0, 3)
            logger.exception("Failed to load local fine-tuned Whisper model")
            raise

    def get_status_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "device": self.device,
            "cuda_available": self.cuda_available,
            "cuda_device_name": self.cuda_device_name,
            "mps_available": self.mps_available,
            "model_path": str(self.model_path),
            "model_load_time_s": self.load_time_s,
            "fallback_reason": self.fallback_reason,
            "error": self.error,
        }
