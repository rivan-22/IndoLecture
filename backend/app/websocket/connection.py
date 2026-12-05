"""WebSocket connection handler for real-time audio streaming and caption events."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from app.config import AppConfig
from app.inference.model_loader import ModelLoader
from app.inference.predictor import WhisperPredictor
from app.services.transcription import RealTimeTranscriptionSession

logger = logging.getLogger(__name__)


class TranscriptionConnectionManager:
    """Manages WebSocket lifecycle, binary PCM audio ingestion, and JSON event broadcasting."""

    def __init__(
        self,
        config: AppConfig,
        model_loader: ModelLoader,
        predictor: WhisperPredictor,
    ) -> None:
        self.config = config
        self.model_loader = model_loader
        self.predictor = predictor
        self._active_connections: set[WebSocket] = set()

    @staticmethod
    async def _send_json_safe(websocket: WebSocket, payload: dict[str, Any]) -> bool:
        try:
            await websocket.send_json(payload)
            return True
        except Exception:
            return False

    async def broadcast_model_status(self) -> None:
        payload = {
            "event": "model_status",
            **self.model_loader.get_status_dict(),
        }
        stale: list[WebSocket] = []
        for ws in list(self._active_connections):
            ok = await self._send_json_safe(ws, payload)
            if not ok:
                stale.append(ws)
        for ws in stale:
            self._active_connections.discard(ws)

    async def handle_connection(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self._active_connections.add(websocket)

        session = RealTimeTranscriptionSession(
            predictor=self.predictor,
            config=self.config.transcription,
            source_sample_rate=self.config.transcription.target_sample_rate,
        )
        is_recording = False
        ticker_task: asyncio.Task[None] | None = None
        recording_started_at: float | None = None

        async def stop_ticker() -> None:
            nonlocal ticker_task
            if ticker_task is not None and not ticker_task.done():
                ticker_task.cancel()
                try:
                    await ticker_task
                except asyncio.CancelledError:
                    pass
            ticker_task = None

        async def run_ticker() -> None:
            try:
                while is_recording:
                    await asyncio.sleep(session.config.update_interval_s)
                    if not is_recording:
                        break
                    try:
                        events = await session.process_tick()
                        for ev in events:
                            if not await self._send_json_safe(websocket, ev.to_ws_dict()):
                                return
                    except Exception as exc:
                        logger.exception("Error during transcription tick")
                        await self._send_json_safe(
                            websocket,
                            {
                                "event": "error",
                                "code": "inference_error",
                                "message": f"Transcription error: {exc}",
                            },
                        )
            except asyncio.CancelledError:
                return

        try:
            # Send initial status immediately upon connection
            await self._send_json_safe(
                websocket,
                {
                    "event": "backend_status",
                    "status": "ready",
                    "host": self.config.host,
                    "port": self.config.port,
                },
            )
            await self._send_json_safe(
                websocket,
                {
                    "event": "model_status",
                    **self.model_loader.get_status_dict(),
                },
            )

            while True:
                message = await websocket.receive()
                msg_type = message.get("type")
                if msg_type == "websocket.disconnect":
                    break

                # Binary PCM16 audio frame
                audio_bytes = message.get("bytes")
                if audio_bytes is not None:
                    if not is_recording:
                        continue
                    try:
                        session.ingest_pcm16(audio_bytes)
                    except ValueError as exc:
                        await self._send_json_safe(
                            websocket,
                            {
                                "event": "error",
                                "code": "invalid_audio",
                                "message": str(exc),
                            },
                        )
                    continue

                # JSON control frame
                text_data = message.get("text")
                if text_data is None:
                    continue

                try:
                    data = json.loads(text_data)
                except json.JSONDecodeError:
                    await self._send_json_safe(
                        websocket,
                        {
                            "event": "error",
                            "code": "invalid_json",
                            "message": "Control message must be valid JSON.",
                        },
                    )
                    continue

                action = data.get("type") or data.get("action")

                if action == "ping":
                    await self._send_json_safe(websocket, {"event": "pong", "timestamp": time.time()})

                elif action == "get_status":
                    await self._send_json_safe(
                        websocket,
                        {"event": "model_status", **self.model_loader.get_status_dict()},
                    )

                elif action == "update_config":
                    cfg_updates = data.get("config") or {}
                    if isinstance(cfg_updates, dict):
                        updated = session.update_config(cfg_updates)
                        await self._send_json_safe(
                            websocket,
                            {
                                "event": "config_updated",
                                "config": {
                                    "buffer_duration_s": updated.buffer_duration_s,
                                    "overlap_duration_s": updated.overlap_duration_s,
                                    "update_interval_s": updated.update_interval_s,
                                    "min_audio_duration_s": updated.min_audio_duration_s,
                                    "silence_commit_s": updated.silence_commit_s,
                                    "vad_rms_threshold": updated.vad_rms_threshold,
                                },
                            },
                        )

                elif action == "start_recording":
                    if not self.model_loader.is_ready:
                        await self._send_json_safe(
                            websocket,
                            {
                                "event": "error",
                                "code": "model_not_ready",
                                "message": f"Whisper model is not ready yet (status={self.model_loader.status}).",
                            },
                        )
                        continue

                    await stop_ticker()
                    session.reset()

                    sample_rate = data.get("sample_rate")
                    if sample_rate is not None:
                        try:
                            session.set_source_sample_rate(int(sample_rate))
                        except (TypeError, ValueError) as exc:
                            await self._send_json_safe(
                                websocket,
                                {"event": "error", "code": "invalid_sample_rate", "message": str(exc)},
                            )
                            continue

                    cfg_updates = data.get("config")
                    if isinstance(cfg_updates, dict):
                        session.update_config(cfg_updates)

                    is_recording = True
                    recording_started_at = time.time()
                    ticker_task = asyncio.create_task(run_ticker())
                    await self._send_json_safe(
                        websocket,
                        {
                            "event": "recording_started",
                            "sample_rate": session.source_sample_rate,
                            "device": self.model_loader.device,
                            "timestamp": 0.0,
                        },
                    )

                elif action == "stop_recording":
                    if is_recording:
                        is_recording = False
                        await stop_ticker()
                        try:
                            flush_events = await session.flush()
                            for ev in flush_events:
                                await self._send_json_safe(websocket, ev.to_ws_dict())
                        except Exception as exc:
                            logger.exception("Error flushing final audio on stop_recording")
                            await self._send_json_safe(
                                websocket,
                                {
                                    "event": "error",
                                    "code": "flush_error",
                                    "message": f"Failed to finalize transcript: {exc}",
                                },
                            )
                        duration_s = (
                            round(time.time() - recording_started_at, 2)
                            if recording_started_at is not None
                            else round(session._total_audio_s, 2)
                        )
                        recording_started_at = None
                        await self._send_json_safe(
                            websocket,
                            {
                                "event": "recording_stopped",
                                "duration_s": duration_s,
                                "timestamp": round(session._total_audio_s, 2),
                            },
                        )
                    else:
                        await self._send_json_safe(
                            websocket,
                            {"event": "recording_stopped", "duration_s": 0.0, "timestamp": 0.0},
                        )

                else:
                    await self._send_json_safe(
                        websocket,
                        {
                            "event": "error",
                            "code": "unknown_action",
                            "message": f"Unsupported control message action: {action!r}",
                        },
                    )

        except WebSocketDisconnect:
            logger.info("WebSocket client disconnected")
        except Exception as exc:
            logger.exception("Unexpected WebSocket error: %s", exc)
        finally:
            is_recording = False
            await stop_ticker()
            self._active_connections.discard(websocket)
