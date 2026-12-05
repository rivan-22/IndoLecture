"""SQLite persistence layer for local lecture transcription history."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from app.database.models import (
    SessionCreate,
    SessionDetail,
    SessionSummary,
    TranscriptSegmentOut,
)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class TranscriptionDatabase:
    """Lightweight SQLite store for lecture sessions and transcript segments."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_db(self) -> None:
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    duration_s REAL NOT NULL DEFAULT 0.0,
                    device TEXT NOT NULL DEFAULT 'unknown',
                    model_name TEXT NOT NULL DEFAULT 'whisper-small-id',
                    full_text TEXT NOT NULL DEFAULT ''
                );

                CREATE TABLE IF NOT EXISTS segments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    timestamp_s REAL NOT NULL DEFAULT 0.0,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(session_id) REFERENCES sessions(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_segments_session_id
                    ON segments(session_id);
                """
            )

    def create_session(self, payload: SessionCreate) -> SessionDetail:
        now = _utc_now_iso()
        cleaned_segments = [
            (seg.text.strip(), float(seg.timestamp_s))
            for seg in payload.segments
            if seg.text.strip()
        ]
        full_text = (
            payload.full_text.strip()
            if payload.full_text is not None and payload.full_text.strip()
            else " ".join(text for text, _ in cleaned_segments)
        )

        with self._connect() as conn:
            cursor = conn.execute(
                """
                INSERT INTO sessions (title, created_at, duration_s, device, model_name, full_text)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.title.strip(),
                    now,
                    float(payload.duration_s),
                    payload.device,
                    payload.model_name,
                    full_text,
                ),
            )
            session_id = int(cursor.lastrowid)

            for text, ts in cleaned_segments:
                conn.execute(
                    """
                    INSERT INTO segments (session_id, text, timestamp_s, created_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (session_id, text, ts, now),
                )

        detail = self.get_session(session_id)
        if detail is None:
            raise RuntimeError(f"Failed to retrieve newly created session {session_id}")
        return detail

    def list_sessions(self, limit: int = 100) -> list[SessionSummary]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT
                    s.id,
                    s.title,
                    s.created_at,
                    s.duration_s,
                    s.device,
                    s.model_name,
                    s.full_text,
                    COUNT(seg.id) AS segment_count
                FROM sessions s
                LEFT JOIN segments seg ON seg.session_id = s.id
                GROUP BY s.id
                ORDER BY s.id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()

        summaries: list[SessionSummary] = []
        for row in rows:
            full_text = str(row["full_text"] or "")
            preview = full_text[:180] + ("..." if len(full_text) > 180 else "")
            summaries.append(
                SessionSummary(
                    id=int(row["id"]),
                    title=str(row["title"]),
                    created_at=str(row["created_at"]),
                    duration_s=float(row["duration_s"]),
                    device=str(row["device"]),
                    model_name=str(row["model_name"]),
                    segment_count=int(row["segment_count"]),
                    preview=preview,
                )
            )
        return summaries

    def get_session(self, session_id: int) -> SessionDetail | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, title, created_at, duration_s, device, model_name, full_text
                FROM sessions
                WHERE id = ?
                """,
                (session_id,),
            ).fetchone()
            if row is None:
                return None

            seg_rows = conn.execute(
                """
                SELECT id, session_id, text, timestamp_s, created_at
                FROM segments
                WHERE session_id = ?
                ORDER BY id ASC
                """,
                (session_id,),
            ).fetchall()

        return SessionDetail(
            id=int(row["id"]),
            title=str(row["title"]),
            created_at=str(row["created_at"]),
            duration_s=float(row["duration_s"]),
            device=str(row["device"]),
            model_name=str(row["model_name"]),
            full_text=str(row["full_text"]),
            segments=[
                TranscriptSegmentOut(
                    id=int(s["id"]),
                    session_id=int(s["session_id"]),
                    text=str(s["text"]),
                    timestamp_s=float(s["timestamp_s"]),
                    created_at=str(s["created_at"]),
                )
                for s in seg_rows
            ],
        )

    def update_session_title(self, session_id: int, title: str) -> SessionDetail | None:
        with self._connect() as conn:
            cursor = conn.execute(
                "UPDATE sessions SET title = ? WHERE id = ?",
                (title.strip(), session_id),
            )
            if cursor.rowcount == 0:
                return None
        return self.get_session(session_id)

    def delete_session(self, session_id: int) -> bool:
        with self._connect() as conn:
            cursor = conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            return cursor.rowcount > 0
