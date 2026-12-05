"""Pydantic data models for REST API, SQLite persistence, and WebSocket events."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class TranscriptSegmentIn(BaseModel):
    text: str = Field(min_length=1)
    timestamp_s: float = Field(ge=0.0, default=0.0)


class TranscriptSegmentOut(BaseModel):
    id: int
    session_id: int
    text: str
    timestamp_s: float
    created_at: str


class SessionCreate(BaseModel):
    title: str = Field(default="Untitled Lecture", min_length=1, max_length=200)
    duration_s: float = Field(default=0.0, ge=0.0)
    device: str = Field(default="unknown")
    model_name: str = Field(default="whisper-small-id")
    segments: list[TranscriptSegmentIn] = Field(default_factory=list)
    full_text: str | None = None


class SessionTitleUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=200)


class SessionSummary(BaseModel):
    id: int
    title: str
    created_at: str
    duration_s: float
    device: str
    model_name: str
    segment_count: int
    preview: str


class SessionDetail(BaseModel):
    id: int
    title: str
    created_at: str
    duration_s: float
    device: str
    model_name: str
    full_text: str
    segments: list[TranscriptSegmentOut]


class TranscriptionConfigPayload(BaseModel):
    buffer_duration_s: float | None = Field(default=None, ge=4.0, le=28.0)
    overlap_duration_s: float | None = Field(default=None, ge=0.5, le=12.0)
    update_interval_s: float | None = Field(default=None, ge=0.5, le=5.0)
    min_audio_duration_s: float | None = Field(default=None, ge=0.3, le=3.0)
    silence_commit_s: float | None = Field(default=None, ge=0.5, le=5.0)
    vad_rms_threshold: float | None = Field(default=None, ge=0.0, le=0.2)


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded", "error"]
    backend_status: Literal["ready", "starting", "error"]
    model_status: Literal["idle", "loading", "ready", "error"]
    device: str
    cuda_available: bool = False
    cuda_device_name: str | None = None
    mps_available: bool
    model_path: str
    model_load_time_s: float | None = None
    fallback_reason: str | None = None
    error: str | None = None
