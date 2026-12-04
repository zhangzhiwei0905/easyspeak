"""Isolated smoke check for v0.27.1 Admin Users API performance optimization."""

import inspect
import json
import os
import socket
from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"
os.environ["SMTP_HOST"] = ""
os.environ["SMTP_USER"] = ""
os.environ["SMTP_PASSWORD"] = ""
os.environ["OTP_DEV_ALLOW"] = "true"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.memory import MemoryPolicy, MemoryState
from app.models.phrase import Phrase
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers import admin
from app.utils.memory_projection import public_memory, public_memory_summaries

settings = get_settings()
if settings.APP_VERSION != "0.27.1":
    raise RuntimeError(f"Expected APP_VERSION=0.27.1, got {settings.APP_VERSION}")

for handler in (admin.list_users, admin.get_users_new_summary, admin.mark_users_seen):
    if inspect.iscoroutinefunction(handler):
        raise RuntimeError(f"{handler.__name__} must be synchronous def for threadpool execution")

SHANGHAI_TZ = timezone(timedelta(hours=8))


def _utc_naive(shanghai_dt: datetime) -> datetime:
    return shanghai_dt.astimezone(timezone.utc).replace(tzinfo=None)


engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
sessions = sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
Base.metadata.create_all(engine)

now_shanghai = datetime(2026, 12, 4, 10, 30, tzinfo=SHANGHAI_TZ)
now_utc = now_shanghai.astimezone(timezone.utc)
acq_at = _utc_naive(datetime(2026, 12, 3, 12, 0, tzinfo=SHANGHAI_TZ))

with sessions() as db:
    db.add(MemoryPolicy(id=1, mode="active"))
    pub_day = DailyContent(
        date=date(2026, 12, 3),
        difficulty="intermediate",
        cefr_level="B1-B2",
        theme_zh="公开课",
        theme_en="Public",
        category="daily",
        category_zh="日常生活",
        status="published",
    )
    hidden_day = DailyContent(
        date=date(2026, 12, 5),
        difficulty="intermediate",
        cefr_level="B1-B2",
        theme_zh="未开放",
        theme_en="Future",
        category="daily",
        category_zh="日常生活",
        status="published",
    )
    db.add_all([pub_day, hidden_day])
    db.flush()

    w1 = Word(content_id=pub_day.id, word="resilient", sort_order=1)
    p1 = Phrase(content_id=pub_day.id, phrase="break a leg", explanation="good luck", sort_order=1)
    w_future = Word(content_id=hidden_day.id, word="ephemeral", sort_order=1)
    db.add_all([w1, p1, w_future])
    db.flush()

    users = [User(openid=f"sms:13800001{idx:03d}", created_at=acq_at) for idx in range(10)]
    db.add_all(users)
    db.flush()

    for idx, u in enumerate(users):
        if idx < 7:
            step_w = idx % 5
            step_p = (idx + 2) % 5
            db.add_all([
                UserProgress(openid=u.openid, word_id=w1.id, mastery=step_w),
                UserProgress(openid=u.openid, phrase_id=p1.id, mastery=step_p),
                MemoryState(
                    openid=u.openid, item_type="word", item_id=w1.id,
                    word_id=w1.id, step=step_w, due_on=date(2026, 12, 5),
                    acquired_on=date(2026, 12, 3), acquired_at=acq_at,
                ),
                MemoryState(
                    openid=u.openid, item_type="phrase", item_id=p1.id,
                    phrase_id=p1.id, step=step_p, due_on=date(2026, 12, 5),
                    acquired_on=date(2026, 12, 3), acquired_at=acq_at,
                ),
            ])
        else:
            db.add_all([
                UserProgress(openid=u.openid, word_id=w_future.id, mastery=4),
                MemoryState(
                    openid=u.openid, item_type="word", item_id=w_future.id,
                    word_id=w_future.id, step=4, due_on=date(2026, 12, 6),
                    acquired_on=date(2026, 12, 3), acquired_at=acq_at,
                ),
            ])
    db.commit()

    bulk = public_memory_summaries(db, now=now_utc)
    expected = {
        u.openid: (proj.counts["total"], proj.average_step)
        for u in users
        for proj in (public_memory(db, u.openid, now_utc),)
        if proj.counts["total"] > 0
    }
    if bulk != expected:
        raise RuntimeError(f"Summary mismatch: {bulk} != {expected}")

app = FastAPI()
app.include_router(admin.router, prefix="/api/v1/admin")


def override_db():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = override_db

query_count = 0


def count_query(*args):
    global query_count
    query_count += 1


event.listen(engine, "before_cursor_execute", count_query)
try:
    with TestClient(app) as client, patch(
        "app.routers.admin._admin_users_now",
        return_value=now_utc,
    ):
        res = client.get("/api/v1/admin/users", headers={"X-API-Key": settings.ADMIN_API_KEY})
finally:
    event.remove(engine, "before_cursor_execute", count_query)

if res.status_code != 200:
    raise RuntimeError(f"GET /admin/users failed: {res.status_code} {res.text}")
if query_count > 15:
    raise RuntimeError(f"Expected O(1) queries (<=15), got {query_count}")
body = res.json()
dash = body.get("dashboard") or {}
if dash.get("total_users") != 10 or len(dash.get("daily_trend") or []) != 14:
    raise RuntimeError(f"Unexpected dashboard payload: {dash}")

print(json.dumps({"status": "ok", "version": settings.APP_VERSION, "queries": query_count}))
