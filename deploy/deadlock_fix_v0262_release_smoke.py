"""Isolated smoke check for v0.26.2 asyncio/PostgreSQL deadlock hardening."""

import inspect
import json
import os
import socket
from datetime import date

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
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, build_engine_kwargs, get_db
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.routers import admin, feedback, memory_activity, quiz, review, user
from app.routers.auth import create_token

settings = get_settings()
settings.SMTP_HOST = ""
settings.SMTP_USER = ""
settings.SMTP_PASSWORD = ""
settings.OTP_DEV_ALLOW = True

pg_kwargs = build_engine_kwargs("postgresql://user:pass@db:5432/easyspeak", False)
pg_options = pg_kwargs.get("connect_args", {}).get("options", "")
if "lock_timeout=8000" not in pg_options or "idle_in_transaction_session_timeout=25000" not in pg_options:
    raise RuntimeError(f"Missing PG timeout circuit breakers: {pg_kwargs}")

for handler in (
    user.get_achievements,
    quiz.submit_quiz,
    review.get_due_reviews,
    review.complete_review,
    memory_activity.checkpoint,
    feedback.admin_accept_feedback,
    feedback.admin_reject_feedback,
    admin.delete_user,
):
    if inspect.iscoroutinefunction(handler):
        raise RuntimeError(f"{handler.__name__} must be synchronous def to run in threadpool")

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
sessions = sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
Base.metadata.create_all(engine)

with sessions() as db:
    day = DailyContent(
        date=date(2026, 12, 3),
        difficulty="intermediate",
        cefr_level="B1-B2",
        theme_zh="测试主题",
        theme_en="Test Theme",
        category="daily",
        category_zh="日常生活",
        introduction="导语",
        status="published",
    )
    db.add(day)
    db.flush()
    db.add(Phrase(content_id=day.id, phrase="break a leg", meaning="祝好运", explanation="解释", sort_order=1))
    db.add(Phrase(content_id=day.id, phrase="call it a day", meaning="收工", explanation="解释", sort_order=2))
    db.add(Word(content_id=day.id, word="resilient", phonetic="/r/", meaning="有韧性的", sort_order=1))
    db.add(Word(content_id=day.id, word="candid", phonetic="/k/", meaning="坦率的", sort_order=2))
    db.add(User(openid="sms:13800000002"))
    db.commit()

app = FastAPI()
app.include_router(quiz.router, prefix="/api/v1/quiz")


def override_db():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = override_db

order = []
orig_lock = quiz.lock_achievement_user


async def tracked_enhance(questions, phrase_pool, word_pool, db):
    order.append("enhance")
    return questions


def tracked_lock(u, db):
    order.append("lock")
    return orig_lock(u, db)


quiz._enhance_with_ai = tracked_enhance
quiz.lock_achievement_user = tracked_lock

with TestClient(app) as client:
    res = client.post(
        "/api/v1/quiz/generate",
        headers={"Authorization": f"Bearer {create_token('sms:13800000002')}"},
        json={"mode": "random", "question_count": 2},
    )
    if res.status_code != 200:
        raise RuntimeError(f"quiz/generate failed: {res.status_code} {res.text}")
    if order != ["enhance", "lock"]:
        raise RuntimeError(f"Unexpected enhance/lock order: {order}")

print(json.dumps({"status": "ok", "version": settings.APP_VERSION}))
