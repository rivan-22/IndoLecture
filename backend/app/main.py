"""FastAPI entry point for IndoLecture Caption local backend."""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from dataclasses import asdict
from typing import AsyncIterator

from fastapi import FastAPI, HTTPException, WebSocket
from fastapi.middleware.cors import CORSMiddleware

from app.config import AppConfig
from app.database.db import TranscriptionDatabase
from app.database.models import (
    HealthResponse,
    SessionCreate,
    SessionDetail,
    SessionSummary,
    SessionTitleUpdate,
    TranscriptionConfigPayload,
)
from app.inference.model_loader import ModelLoader
from app.inference.predictor import WhisperPredictor
from app.websocket.connection import TranscriptionConnectionManager

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("indolecture.backend")


def create_app(config: AppConfig | None = None) -> FastAPI:
    app_config = config or AppConfig()
    db = TranscriptionDatabase(app_config.db_path)
    model_loader = ModelLoader(
        model_path=app_config.model_path,
        preferred_device=app_config.preferred_device,
        language=app_config.language,
        task=app_config.task,
        max_new_tokens=app_config.max_new_tokens,
    )
    predictor = WhisperPredictor(model_loader=model_loader, max_new_tokens=app_config.max_new_tokens)
    ws_manager = TranscriptionConnectionManager(
        config=app_config,
        model_loader=model_loader,
        predictor=predictor,
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        db.init_db()
        logger.info("SQLite database initialized at %s", app_config.db_path)

        load_task: asyncio.Task[None] | None = None

        async def _load_model_background() -> None:
            loop = asyncio.get_running_loop()
            try:
                await loop.run_in_executor(None, model_loader.load)
            except Exception:
                # ModelLoader records status='error' and detailed error string
                pass
            await ws_manager.broadcast_model_status()

        if not app_config.skip_model_load:
            load_task = asyncio.create_task(_load_model_background())
        else:
            logger.info("Skipping automatic model load (INDOLECTURE_SKIP_MODEL_LOAD=1)")

        try:
            yield
        finally:
            if load_task is not None and not load_task.done():
                load_task.cancel()
                try:
                    await load_task
                except asyncio.CancelledError:
                    pass
            predictor.close()
            logger.info("IndoLecture backend shutdown complete.")

    app = FastAPI(
        title="IndoLecture Caption Local Backend",
        version="0.1.0",
        lifespan=lifespan,
    )

    app.state.config = app_config
    app.state.db = db
    app.state.model_loader = model_loader
    app.state.predictor = predictor
    app.state.ws_manager = ws_manager

    # Allow local Vite dev server and Electron file:// renderer (origin "null")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
            "null",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health", response_model=HealthResponse)
    async def health() -> HealthResponse:
        status_map = {
            "ready": "ok",
            "loading": "degraded",
            "idle": "degraded",
            "error": "error",
        }
        overall = status_map.get(model_loader.status, "degraded")
        return HealthResponse(
            status=overall,  # type: ignore[arg-type]
            backend_status="ready",
            model_status=model_loader.status,  # type: ignore[arg-type]
            device=model_loader.device,
            cuda_available=model_loader.cuda_available,
            cuda_device_name=model_loader.cuda_device_name,
            mps_available=model_loader.mps_available,
            model_path=str(model_loader.model_path),
            model_load_time_s=model_loader.load_time_s,
            fallback_reason=model_loader.fallback_reason,
            error=model_loader.error,
        )

    @app.get("/api/config")
    async def get_config() -> dict[str, object]:
        return {
            "host": app_config.host,
            "port": app_config.port,
            "language": app_config.language,
            "task": app_config.task,
            "model_path": str(app_config.model_path),
            "device": model_loader.device,
            "cuda_available": model_loader.cuda_available,
            "cuda_device_name": model_loader.cuda_device_name,
            "mps_available": model_loader.mps_available,
            "transcription": asdict(app_config.transcription),
        }

    @app.put("/api/config")
    async def update_default_config(payload: TranscriptionConfigPayload) -> dict[str, object]:
        updates = payload.model_dump(exclude_none=True)
        for key, value in updates.items():
            if hasattr(app_config.transcription, key):
                setattr(app_config.transcription, key, value)
        app_config.transcription = app_config.transcription.clamp()
        return {"transcription": asdict(app_config.transcription)}

    @app.get("/api/sessions", response_model=list[SessionSummary])
    async def list_sessions(limit: int = 100) -> list[SessionSummary]:
        return db.list_sessions(limit=max(1, min(limit, 500)))

    @app.post("/api/sessions", response_model=SessionDetail, status_code=201)
    async def create_session(payload: SessionCreate) -> SessionDetail:
        return db.create_session(payload)

    @app.get("/api/sessions/{session_id}", response_model=SessionDetail)
    async def get_session(session_id: int) -> SessionDetail:
        session = db.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Session not found")
        return session

    @app.patch("/api/sessions/{session_id}", response_model=SessionDetail)
    async def rename_session(session_id: int, payload: SessionTitleUpdate) -> SessionDetail:
        updated = db.update_session_title(session_id, payload.title)
        if updated is None:
            raise HTTPException(status_code=404, detail="Session not found")
        return updated

    @app.delete("/api/sessions/{session_id}")
    async def delete_session(session_id: int) -> dict[str, bool]:
        deleted = db.delete_session(session_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Session not found")
        return {"deleted": True}

    @app.websocket("/ws/transcription")
    async def websocket_transcription(websocket: WebSocket) -> None:
        await ws_manager.handle_connection(websocket)

    return app


app = create_app()


if __name__ == "__main__":
    import uvicorn

    cfg = AppConfig()
    uvicorn.run(
        "app.main:app",
        host=cfg.host,
        port=cfg.port,
        log_level="info",
    )
