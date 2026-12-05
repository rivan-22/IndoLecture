"""Unit tests for SQLite transcription history persistence."""

from __future__ import annotations

from pathlib import Path

from app.database.db import TranscriptionDatabase
from app.database.models import SessionCreate, TranscriptSegmentIn


def test_sqlite_session_crud(tmp_path: Path) -> None:
    db_file = tmp_path / "test_history.db"
    db = TranscriptionDatabase(db_file)
    db.init_db()

    created = db.create_session(
        SessionCreate(
            title="Kuliah Machine Learning - Pertemuan 1",
            duration_s=42.5,
            device="mps",
            segments=[
                TranscriptSegmentIn(text="Selamat pagi semuanya.", timestamp_s=2.1),
                TranscriptSegmentIn(text="Hari ini kita bahas regresi linier.", timestamp_s=6.4),
            ],
        )
    )

    assert created.id > 0
    assert created.title == "Kuliah Machine Learning - Pertemuan 1"
    assert len(created.segments) == 2
    assert "regresi linier" in created.full_text

    listed = db.list_sessions()
    assert len(listed) == 1
    assert listed[0].id == created.id
    assert listed[0].segment_count == 2

    renamed = db.update_session_title(created.id, "ML Minggu 1")
    assert renamed is not None
    assert renamed.title == "ML Minggu 1"

    fetched = db.get_session(created.id)
    assert fetched is not None
    assert fetched.title == "ML Minggu 1"
    assert len(fetched.segments) == 2

    assert db.delete_session(created.id) is True
    assert db.get_session(created.id) is None
    assert db.list_sessions() == []
