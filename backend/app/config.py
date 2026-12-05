"""Application configuration and path resolution for IndoLecture Caption backend."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

REQUIRED_MODEL_FILES: tuple[str, ...] = (
    "model.safetensors",
    "config.json",
    "generation_config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "preprocessor_config.json",
    "processor_config.json",
)


def get_repo_root() -> Path:
    """Return the workspace root directory containing backend/ and model(s)/."""
    return Path(__file__).resolve().parents[2]


def get_model_search_candidates(explicit_path: str | Path | None = None) -> list[Path]:
    """Return ordered candidate directories for the local fine-tuned Whisper model."""
    repo_root = get_repo_root()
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
            Path.cwd() / "model" / "whisper-small-id",
            Path.cwd() / "models" / "whisper-small-id",
        ]
    )
    # Deduplicate preserving order
    unique: list[Path] = []
    for path in candidates:
        if path not in unique:
            unique.append(path)
    return unique


def resolve_model_path(explicit_path: str | Path | None = None) -> Path:
    """Resolve the local fine-tuned model directory, falling back to first candidate if absent."""
    candidates = get_model_search_candidates(explicit_path)
    for candidate in candidates:
        if candidate.is_dir():
            return candidate
    return candidates[0]


def resolve_db_path() -> Path:
    """Resolve the local SQLite database path."""
    env_db = os.environ.get("INDOLECTURE_DB_PATH")
    if env_db:
        return Path(env_db).expanduser().resolve()
    return get_repo_root() / "backend" / "data" / "indolecture.db"


@dataclass
class TranscriptionConfig:
    """Configurable parameters for near-real-time rolling-window transcription."""

    target_sample_rate: int = 16000
    buffer_duration_s: float = 12.0
    overlap_duration_s: float = 2.5
    update_interval_s: float = 1.2
    min_audio_duration_s: float = 0.8
    silence_commit_s: float = 1.2
    vad_rms_threshold: float = 0.008

    def clamp(self) -> "TranscriptionConfig":
        """Return a sanitized copy with safe operational bounds."""
        buffer_dur = max(4.0, min(28.0, float(self.buffer_duration_s)))
        overlap_dur = max(0.5, min(buffer_dur * 0.5, float(self.overlap_duration_s)))
        update_int = max(0.5, min(5.0, float(self.update_interval_s)))
        min_audio = max(0.3, min(3.0, float(self.min_audio_duration_s)))
        silence_commit = max(0.5, min(5.0, float(self.silence_commit_s)))
        vad_thresh = max(0.0, min(0.2, float(self.vad_rms_threshold)))
        return TranscriptionConfig(
            target_sample_rate=16000,
            buffer_duration_s=buffer_dur,
            overlap_duration_s=overlap_dur,
            update_interval_s=update_int,
            min_audio_duration_s=min_audio,
            silence_commit_s=silence_commit,
            vad_rms_threshold=vad_thresh,
        )


@dataclass
class AppConfig:
    """Top-level backend runtime configuration."""

    host: str = field(default_factory=lambda: os.environ.get("INDOLECTURE_HOST", "127.0.0.1"))
    port: int = field(default_factory=lambda: int(os.environ.get("INDOLECTURE_PORT", "8765")))
    model_path: Path = field(default_factory=resolve_model_path)
    db_path: Path = field(default_factory=resolve_db_path)
    preferred_device: str = field(default_factory=lambda: os.environ.get("INDOLECTURE_DEVICE", "auto").lower())
    language: str = "indonesian"
    task: str = "transcribe"
    max_new_tokens: int = 128
    skip_model_load: bool = field(
        default_factory=lambda: os.environ.get("INDOLECTURE_SKIP_MODEL_LOAD", "0") == "1"
    )
    transcription: TranscriptionConfig = field(default_factory=TranscriptionConfig)
