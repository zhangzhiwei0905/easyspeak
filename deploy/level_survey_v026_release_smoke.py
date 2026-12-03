"""Isolated smoke check for v0.26.0 level survey, next-day switch, any-tier fallback, and cover inheritance."""

import json
import os
import socket
from datetime import datetime, timedelta, timezone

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
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.routers import admin, auth, daily, user
from app.routers.auth import create_token
from app.schemas.daily import ContentImport
from app.utils import publication

settings = get_settings()
settings.SMTP_HOST = ""
settings.SMTP_USER = ""
settings.SMTP_PASSWORD = ""
settings.OTP_DEV_ALLOW = True

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
sessions = sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
Base.metadata.create_all(engine)

db_inspector = inspect(engine)
cols = {c["name"] for c in db_inspector.get_columns("users")}
required_user_cols = {
    "previous_difficulty_preference",
    "difficulty_effective_date",
    "learning_scenarios",
    "survey_version",
    "survey_completed_at",
    "survey_skipped",
}
missing = required_user_cols - cols
if missing:
    raise RuntimeError(f"Missing columns on users: {sorted(missing)}")

now_utc = datetime(2026, 12, 3, 2, 0, tzinfo=timezone.utc)
today = now_utc.astimezone(timezone(timedelta(hours=8))).date()
yesterday = today - timedelta(days=1)
tomorrow = today + timedelta(days=1)

with sessions() as db:
    for diff, cefr in (("beginner", "A1-A2"), ("intermediate", "B1-B2"), ("advanced", "C1-C2")):
        row = DailyContent(
            date=today, difficulty=diff, cefr_level=cefr,
            theme_zh="机场登机", theme_en="Airport Boarding",
            category="travel", category_zh="旅行出行",
            introduction="导语", status="published",
            image_path="covers/shared-cover.png" if diff == "intermediate" else None,
        )
        db.add(row)
        db.flush()
        db.add(Phrase(content_id=row.id, phrase=f"phrase {diff}", meaning="短语", explanation="解释", sort_order=1))
        db.add(Word(content_id=row.id, word=f"word_{diff}", phonetic="/t/", meaning="单词", sort_order=1))

    # Date with only advanced tier tests any-tier fallback
    adv_only = DailyContent(
        date=yesterday, difficulty="advanced", cefr_level="C1-C2",
        theme_zh="高阶课程", theme_en="Advanced Only",
        category="daily", category_zh="日常", status="published",
    )
    db.add(adv_only)
    db.flush()
    db.add(Phrase(content_id=adv_only.id, phrase="read between lines", meaning="听出弦外之音", explanation="解释", sort_order=1))
    db.add(Word(content_id=adv_only.id, word="nuanced", phonetic="/n/", meaning="细腻的", sort_order=1))

    # Same-day revision should inherit sibling cover image_path
    rev = publication.stage_content(
        db,
        ContentImport(
            date=today,
            difficulty="beginner",
            theme_zh="机场登机",
            theme_en="Airport Boarding",
            category="travel",
            category_zh="旅行出行",
            introduction="导语",
            phrases=[],
            words=[],
        ),
    )
    if rev.image_path != "covers/shared-cover.png":
        raise RuntimeError(f"Expected inherited image_path, got: {rev.image_path}")

    # Legacy user lacking survey_version
    legacy_user = User(
        openid="email:smokelegacy123",
        email="smoke@163.com",
        difficulty_preference="intermediate",
        onboarding_completed_at=datetime(2026, 12, 1, 0, 0, tzinfo=timezone.utc),
    )
    db.add(legacy_user)
    db.commit()

app = FastAPI()
app.include_router(auth.router, prefix="/api/v1/auth")
app.include_router(user.router, prefix="/api/v1/user")
app.include_router(daily.router, prefix="/api/v1/daily")
app.include_router(admin.router, prefix="/api/v1/admin")


def override_db():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = override_db
daily._now_shanghai = lambda: now_utc.astimezone(timezone(timedelta(hours=8)))
daily._today_shanghai = lambda: today
daily._visible_before_date = lambda: today
publication.visible_before = lambda now=None: today
auth.visible_before = lambda now=None: today
user.visible_before = lambda now=None: today

headers = {"Authorization": f"Bearer {create_token('email:smokelegacy123')}"}

with TestClient(app) as client:
    me = client.get("/api/v1/auth/me", headers=headers).json()
    if not me.get("needs_onboarding"):
        raise RuntimeError(f"Expected legacy user to need v1 survey: {me}")

    survey_done = client.put(
        "/api/v1/user/preferences",
        headers=headers,
        json={
            "difficulty_preference": "beginner",
            "learning_scenarios": ["daily", "work"],
            "survey_version": "v1",
        },
    ).json()
    if survey_done.get("needs_onboarding") or survey_done.get("difficulty_effective_date") is not None:
        raise RuntimeError(f"Unexpected initial survey response: {survey_done}")

    later = client.put(
        "/api/v1/user/preferences",
        headers=headers,
        json={"difficulty_preference": "advanced"},
    ).json()
    if later.get("effective_difficulty_today") != "beginner" or later.get("difficulty_effective_date") != str(tomorrow):
        raise RuntimeError(f"Unexpected next-day schedule response: {later}")

    hist = client.get(f"/api/v1/daily/date/{yesterday}", headers=headers).json()
    if hist.get("difficulty") != "advanced" or hist.get("fallback_from_difficulty") != "beginner":
        raise RuntimeError(f"Unexpected any-tier fallback: {hist}")

    users_res = client.get(
        "/api/v1/admin/users",
        headers={"X-API-Key": settings.ADMIN_API_KEY},
    ).json()
    summary = users_res.get("survey_summary") or {}
    if summary.get("completed_count") != 1 or summary.get("scenario_counts", {}).get("daily") != 1:
        raise RuntimeError(f"Unexpected admin survey_summary: {summary}")

print(json.dumps({"status": "ok", "version": settings.APP_VERSION}))
