"""Thread-safe Whisper inference predictor executing off the FastAPI event loop."""

from __future__ import annotations

import asyncio
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

import numpy as np
import torch

from app.inference.model_loader import ModelLoader, synchronize_device

logger = logging.getLogger(__name__)


@dataclass
class PredictionResult:
    text: str
    inference_time_s: float
    audio_duration_s: float
    device: str


class WhisperPredictor:
    """Runs local Whisper inference sequentially on a dedicated worker thread."""

    def __init__(self, model_loader: ModelLoader, max_new_tokens: int = 128) -> None:
        self.model_loader = model_loader
        self.max_new_tokens = max_new_tokens
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="whisper-infer")

    def transcribe_sync(self, audio: np.ndarray, sample_rate: int = 16000) -> PredictionResult:
        """Synchronously transcribe 1D float32 mono audio in Indonesian."""
        if not self.model_loader.is_ready:
            raise RuntimeError(
                f"Whisper model is not ready (status={self.model_loader.status}, error={self.model_loader.error})"
            )

        audio_f32 = np.asarray(audio, dtype=np.float32).reshape(-1)
        audio_duration_s = float(audio_f32.size) / float(sample_rate) if sample_rate > 0 else 0.0
        if audio_f32.size < int(sample_rate * 0.1):
            return PredictionResult(
                text="",
                inference_time_s=0.0,
                audio_duration_s=audio_duration_s,
                device=self.model_loader.device,
            )

        processor = self.model_loader.processor
        model = self.model_loader.model
        assert processor is not None and model is not None

        with self._lock:
            device = self.model_loader.device
            t0 = time.perf_counter()
            inputs = processor(
                audio_f32,
                sampling_rate=sample_rate,
                return_tensors="pt",
            )
            input_features = inputs.input_features.to(device)
            with torch.no_grad():
                predicted_ids = model.generate(
                    input_features,
                    language=self.model_loader.language,
                    task=self.model_loader.task,
                    max_length=min(448, max(64, self.max_new_tokens + 16)),
                )
            synchronize_device(device)
            inference_time_s = time.perf_counter() - t0

            decoded = processor.batch_decode(
                predicted_ids,
                skip_special_tokens=True,
                clean_up_tokenization_spaces=False,
            )[0].strip()

        cleaned = " ".join(decoded.split())
        return PredictionResult(
            text=cleaned,
            inference_time_s=round(inference_time_s, 4),
            audio_duration_s=round(audio_duration_s, 3),
            device=device,
        )

    async def transcribe_async(self, audio: np.ndarray, sample_rate: int = 16000) -> PredictionResult:
        """Run inference in the dedicated worker thread without blocking the asyncio event loop."""
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(self._executor, self.transcribe_sync, audio, sample_rate)

    def close(self) -> None:
        self._executor.shutdown(wait=False, cancel_futures=True)
