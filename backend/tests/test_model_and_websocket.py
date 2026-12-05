"""Integration & unit tests for device priority (CUDA->MPS->CPU), model loading, WebSocket, and process lifecycle."""

from __future__ import annotations

import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from app.config import AppConfig, TranscriptionConfig, resolve_model_path
from app.inference import model_loader as ml_mod
from app.inference.model_loader import ModelLoader
from app.main import create_app

FIXTURE_WAV = Path(__file__).resolve().parent / "fixtures" / "sample_id.wav"


def test_device_selection_priority_cuda_over_mps_over_cpu(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    # 1. Both CUDA and MPS available -> CUDA wins
    monkeypatch.setattr(ml_mod, "is_cuda_available", lambda: True)
    monkeypatch.setattr(ml_mod, "get_cuda_device_name", lambda: "NVIDIA RTX 4060")
    monkeypatch.setattr(ml_mod, "is_mps_available", lambda: True)
    loader = ModelLoader(model_path=tmp_path, preferred_device="auto")
    assert loader._select_initial_device() == "cuda"
    assert loader.cuda_device_name == "NVIDIA RTX 4060"

    # 2. CUDA unavailable, MPS available -> MPS wins
    monkeypatch.setattr(ml_mod, "is_cuda_available", lambda: False)
    monkeypatch.setattr(ml_mod, "get_cuda_device_name", lambda: None)
    monkeypatch.setattr(ml_mod, "is_mps_available", lambda: True)
    assert loader._select_initial_device() == "mps"

    # 3. Neither CUDA nor MPS available -> CPU fallback
    monkeypatch.setattr(ml_mod, "is_mps_available", lambda: False)
    assert loader._select_initial_device() == "cpu"

    # 4. Explicit CPU preference overrides available CUDA
    monkeypatch.setattr(ml_mod, "is_cuda_available", lambda: True)
    cpu_loader = ModelLoader(model_path=tmp_path, preferred_device="cpu")
    assert cpu_loader._select_initial_device() == "cpu"


def test_health_and_config_endpoints_without_model_weights(tmp_path: Path) -> None:
    cfg = AppConfig(
        db_path=tmp_path / "ci_api_test.db",
        skip_model_load=True,
    )
    app = create_app(cfg)
    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        body = health.json()
        assert body["backend_status"] == "ready"
        assert "cuda_available" in body
        assert "mps_available" in body

        cfg_resp = client.get("/api/config")
        assert cfg_resp.status_code == 200
        cfg_body = cfg_resp.json()
        assert cfg_body["language"] == "indonesian"
        assert cfg_body["task"] == "transcribe"


@pytest.mark.requires_model
def test_local_model_loader_mps_and_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    model_dir = resolve_model_path()
    assert model_dir.is_dir(), f"Expected local model directory at {model_dir}"

    # 1. Verify actual loading on auto device (CUDA on NVIDIA, MPS on Apple Silicon, CPU otherwise)
    loader = ModelLoader(model_path=model_dir, preferred_device="auto")
    loader.load()
    assert loader.is_ready is True
    assert loader.device in ("cuda", "mps", "cpu")
    if loader.cuda_available:
        assert loader.device == "cuda"
    elif loader.mps_available:
        assert loader.device == "mps"
    assert loader.load_time_s is not None and loader.load_time_s > 0

    # 2. Verify graceful automatic CPU fallback when accelerator warmup fails
    fallback_loader = ModelLoader(model_path=model_dir, preferred_device="auto")
    orig_warmup = fallback_loader._warmup_on_device

    def failing_accel_warmup(device: str) -> None:
        if device in ("cuda", "mps"):
            raise RuntimeError("Simulated accelerator op incompatibility")
        orig_warmup(device)

    monkeypatch.setattr(fallback_loader, "_warmup_on_device", failing_accel_warmup)
    fallback_loader.load()
    assert fallback_loader.is_ready is True
    assert fallback_loader.device == "cpu"
    if fallback_loader.cuda_available or fallback_loader.mps_available:
        assert fallback_loader.fallback_reason is not None
        assert "Simulated accelerator op incompatibility" in fallback_loader.fallback_reason


@pytest.mark.requires_model
def test_websocket_real_indonesian_transcription_and_rest_api(tmp_path: Path) -> None:
    assert FIXTURE_WAV.is_file(), f"Missing Indonesian speech fixture at {FIXTURE_WAV}"
    audio_f32, sr = sf.read(str(FIXTURE_WAV), dtype="float32")
    assert sr == 16000
    pcm_bytes = np.clip(audio_f32 * 32767.0, -32768, 32767).astype("<i2").tobytes()

    cfg = AppConfig(
        db_path=tmp_path / "ws_test.db",
        transcription=TranscriptionConfig(
            buffer_duration_s=12.0,
            overlap_duration_s=2.5,
            update_interval_s=0.6,
            min_audio_duration_s=0.5,
            silence_commit_s=1.0,
            vad_rms_threshold=0.005,
        ),
    )
    app = create_app(cfg)

    with TestClient(app) as client:
        deadline = time.time() + 30.0
        health_data = {}
        while time.time() < deadline:
            resp = client.get("/health")
            assert resp.status_code == 200
            health_data = resp.json()
            if health_data["model_status"] == "ready":
                break
            assert health_data["model_status"] != "error", f"Model load error: {health_data}"
            time.sleep(0.25)

        assert health_data["model_status"] == "ready"
        assert health_data["backend_status"] == "ready"

        received_events: list[dict] = []
        with client.websocket_connect("/ws/transcription") as ws:
            ev1 = ws.receive_json()
            ev2 = ws.receive_json()
            assert ev1["event"] == "backend_status"
            assert ev2["event"] == "model_status"
            assert ev2["status"] == "ready"

            ws.send_json({"type": "start_recording", "sample_rate": 16000})
            started = ws.receive_json()
            assert started["event"] == "recording_started"

            chunk_bytes = 16000
            for offset in range(0, len(pcm_bytes), chunk_bytes):
                ws.send_bytes(pcm_bytes[offset : offset + chunk_bytes])
                time.sleep(0.08)

            time.sleep(1.0)
            ws.send_json({"type": "stop_recording"})

            while True:
                msg = ws.receive_json()
                received_events.append(msg)
                if msg.get("event") == "recording_stopped":
                    break

        transcriptions = [e for e in received_events if e.get("event") == "transcription"]
        finals = [e["text"] for e in transcriptions if e.get("type") == "final" and e.get("text")]
        combined = " ".join(finals).lower()

        assert len(finals) >= 1, f"Expected final transcription events, got: {received_events}"
        assert "selamat pagi" in combined
        assert "kecerdasan buatan" in combined or "bahasa alami" in combined

        save_resp = client.post(
            "/api/sessions",
            json={
                "title": "Test Kuliah AI",
                "duration_s": 8.9,
                "device": health_data["device"],
                "segments": [{"text": text, "timestamp_s": float(i)} for i, text in enumerate(finals)],
            },
        )
        assert save_resp.status_code == 201
        saved = save_resp.json()
        assert saved["title"] == "Test Kuliah AI"
        assert len(client.get("/api/sessions").json()) == 1


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def test_backend_subprocess_startup_and_graceful_shutdown(tmp_path: Path) -> None:
    port = _find_free_port()
    backend_dir = Path(__file__).resolve().parents[1]
    env = os.environ.copy()
    env["INDOLECTURE_PORT"] = str(port)
    env["INDOLECTURE_DB_PATH"] = str(tmp_path / "proc_test.db")
    env["INDOLECTURE_SKIP_MODEL_LOAD"] = "1"

    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
        cwd=str(backend_dir),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    try:
        ready = False
        deadline = time.time() + 15.0
        with httpx.Client(trust_env=False, timeout=1.0) as http_client:
            while time.time() < deadline:
                try:
                    resp = http_client.get(f"http://127.0.0.1:{port}/health")
                    if resp.status_code == 200 and resp.json()["backend_status"] == "ready":
                        ready = True
                        break
                except Exception:
                    time.sleep(0.2)
        assert ready is True, (
            f"Uvicorn backend failed to become healthy within 15s "
            f"(poll={proc.poll()}, stderr={proc.stderr.read().decode('utf-8', errors='replace') if proc.stderr and proc.poll() is not None else 'still running'})"
        )

        if os.name == "nt":
            proc.terminate()
            exit_code = proc.wait(timeout=8.0)
            assert exit_code is not None
        else:
            proc.send_signal(signal.SIGTERM)
            exit_code = proc.wait(timeout=8.0)
            stderr_text = proc.stderr.read().decode("utf-8", errors="replace") if proc.stderr else ""
            assert exit_code in (0, -signal.SIGTERM), (
                f"Expected graceful exit code (0 or -SIGTERM) on SIGTERM, got {exit_code}. stderr={stderr_text}"
            )
            assert "IndoLecture backend shutdown complete." in stderr_text, (
                f"Lifespan shutdown message missing from stderr: {stderr_text}"
            )
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=5.0)
