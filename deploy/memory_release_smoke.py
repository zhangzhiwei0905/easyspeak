"""No-network candidate smoke; SQLite is not PostgreSQL locking/migration proof."""
import os
import socket
from datetime import date, datetime, timedelta, timezone

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Memory smoke requires isolated SQLite configuration")
os.environ["DEBUG"] = "false"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in memory smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

import app.models  # noqa: E402,F401
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402
from app.database import Base  # noqa: E402
from app.models.daily import DailyContent  # noqa: E402
from app.models.memory import MemoryPolicy, MemoryState  # noqa: E402
from app.models.user import User, UserProgress  # noqa: E402
from app.models.word import Word  # noqa: E402
from app.utils.memory import (  # noqa: E402
    CheckEvidence, MemoryDisabled, apply_memory_outcome, freeze_memory_policy,
    open_memory_assessment,
)
from app.utils.memory_migration import (  # noqa: E402
    finish_memory_migration, migrate_memory_user, migration_checkpoint,
)

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)
day = date(2026, 11, 11)
now = datetime(2026, 11, 11, 2, tzinfo=timezone.utc)
with Session(engine) as db:
    db.add_all([User(openid="isolated-smoke"), DailyContent(
        id=1, date=day, theme_zh="测试", theme_en="fixture", status="published",
        category="daily", category_zh="日常",
    )])
    db.flush()
    db.add(Word(id=1, content_id=1, word="fixture"))
    db.flush()
    db.add(UserProgress(openid="isolated-smoke", word_id=1, mastery=4,
                        next_review=now - timedelta(days=1)))
    db.commit()
    migration_checkpoint(db, day)
    db.commit()
    user = db.get(User, "isolated-smoke")
    migrate_memory_user(db, user, day, now, apply=True)
    finish_memory_migration(db, now)
    db.commit()
    assert db.query(MemoryState).one().step == 4
    try:
        open_memory_assessment(db, user, "disabled", "review", {("word", 1): ["recall"]}, now)
    except MemoryDisabled:
        db.rollback()
    else:
        raise AssertionError("Default-disabled policy admitted a writer")
    db.add(MemoryPolicy(id=1, mode="active"))
    db.commit()
    open_memory_assessment(db, user, "fixture", "review", {("word", 1): ["recall"]}, now)
    receipt = apply_memory_outcome(db, user, "fixture", "word", 1, [CheckEvidence("recall", False)], now)
    db.commit()
    freeze_memory_policy(db)
    db.commit()
    replay = apply_memory_outcome(db, user, "fixture", "word", 1, [CheckEvidence("recall", False)], now)
    assert replay.duplicate and replay.receipt_id == receipt.receipt_id
    assert db.query(MemoryState).one().step == 0
    try:
        open_memory_assessment(db, user, "new-frozen", "review", {("word", 1): ["recall"]}, now)
    except MemoryDisabled:
        db.rollback()
    else:
        raise AssertionError("Committed freeze admitted a new writer")
engine.dispose()
print('{"memory_smoke":"passed","database":"isolated SQLite, not PostgreSQL proof"}')
