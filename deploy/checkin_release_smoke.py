"""Exercise check-in schema, ladder and reward atomicity without network or production data."""

import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Check-in smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in check-in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

import json
from datetime import date, datetime, timezone

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.checkin import LearningCheckIn
from app.models.daily import DailyContent
from app.models.memory import MemoryPolicy
from app.models.phrase import Phrase
from app.models.quota import QuotaTransaction, UserQuota
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers import checkin, learn
from app.routers.auth import get_current_user
from app.utils import publication
from app.utils.checkin import CHECKIN_REWARDS_SECONDS, grant_learning_checkin

DAY = date(2026, 11, 26)
OWNER = "checkin-smoke"


class _FixedDateTime(datetime):
    """Pin smoke clock to 12:00 Asia/Shanghai on DAY so smoke works on any date/hour."""

    @classmethod
    def now(cls, tz=None):
        fixed = datetime(2026, 11, 26, 4, 0, tzinfo=timezone.utc)
        return fixed.astimezone(tz) if tz is not None else fixed.replace(tzinfo=None)


learn.datetime = _FixedDateTime
publication.datetime = _FixedDateTime

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
sessions = sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
Base.metadata.create_all(engine)

if "learning_check_ins" not in inspect(engine).get_table_names():
    raise RuntimeError("Check-in table was not created")

with sessions() as db:
    db.add_all([
        User(openid=OWNER),
        MemoryPolicy(id=1, mode="disabled"),
        DailyContent(
            id=1, date=DAY, theme_zh="签到", theme_en="check in",
            category="daily", category_zh="日常", status="published",
        ),
        Phrase(id=1, content_id=1, phrase="check in", meaning="登记", explanation="登记"),
        Word(id=1, content_id=1, word="refill", meaning="续杯"),
    ])
    db.commit()
    owner = db.get(User, OWNER)
    first, balance = grant_learning_checkin(db, owner, DAY)
    second, repeated_balance = grant_learning_checkin(db, owner, DAY)
    db.commit()

    if first is None or second is not None:
        raise RuntimeError("Check-in reward is not idempotent")
    if repeated_balance != balance:
        raise RuntimeError("Duplicate reward changed the quota balance")
    if db.query(LearningCheckIn).count() != 1:
        raise RuntimeError("Expected exactly one check-in row")
    if db.query(QuotaTransaction).filter_by(kind="check_in").count() != 1:
        raise RuntimeError("Expected exactly one check-in ledger row")
    if db.query(UserQuota).filter_by(openid=OWNER).one().balance_seconds != balance:
        raise RuntimeError("Quota balance was not credited atomically")

    db.add_all([
        UserProgress(openid=OWNER, phrase_id=1, mastery=4),
        UserProgress(openid=OWNER, word_id=1, mastery=4),
    ])
    db.commit()

app = FastAPI()
app.include_router(checkin.router, prefix="/api/v1/checkin")
app.include_router(learn.router, prefix="/api/v1/learn")


def database():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = database
app.dependency_overrides[get_current_user] = lambda: User(openid=OWNER)

with TestClient(app) as client:
    response = client.post("/api/v1/learn/report", json={
        "content_id": 1,
        "learn_type": "word",
        "total_items": 1,
        "first_pass_correct": 1,
        "retry_correct": 0,
        "duration_seconds": 40,
        "mastery_distribution": {"forgot": 0, "fuzzy": 0, "remembered": 0, "solid": 1},
    })
    if response.status_code != 200:
        raise RuntimeError(f"Report failed: {response.status_code}")
    body = response.json()
    if not body.get("daily_completed") or "check_in" not in body:
        raise RuntimeError("Completed report did not issue check-in feedback")

    status = client.get("/api/v1/checkin/me")
    if status.status_code != 200 or not status.json().get("checked_in"):
        raise RuntimeError("Check-in status is unreadable")

print(json.dumps({
    "checkin_table": True,
    "reward_ladder": len(CHECKIN_REWARDS_SECONDS),
    "reward_minutes": [seconds // 60 for seconds in CHECKIN_REWARDS_SECONDS],
    "idempotent_reward": True,
    "report_integration": True,
    "read_only_status": True,
    "production_database_touched": False,
}))
