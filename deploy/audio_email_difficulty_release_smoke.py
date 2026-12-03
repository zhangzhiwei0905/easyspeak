"""Isolated smoke check for email OTP auth, onboarding preferences, and 3-tier difficulty routing."""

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
from app.models.word import Word
from app.routers import admin, auth, daily, email_auth, user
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
if "email_otps" not in db_inspector.get_table_names():
    raise RuntimeError("email_otps table missing")
for table_name, required_cols in (
    ("users", {"email", "difficulty_preference", "onboarding_completed_at"}),
    ("daily_content", {"difficulty", "cefr_level"}),
    ("content_revisions", {"difficulty", "cefr_level"}),
):
    cols = {c["name"] for c in db_inspector.get_columns(table_name)}
    missing = required_cols - cols
    if missing:
        raise RuntimeError(f"Missing columns on {table_name}: {sorted(missing)}")

now_utc = datetime(2026, 12, 3, 2, 0, tzinfo=timezone.utc)
today = now_utc.astimezone(timezone(timedelta(hours=8))).date()
yesterday = today - timedelta(days=1)

with sessions() as db:
    for diff, cefr in (("beginner", "A1-A2"), ("intermediate", "B1-B2"), ("advanced", "C1-C2")):
        row = DailyContent(
            date=today, difficulty=diff, cefr_level=cefr,
            theme_zh="机场登机", theme_en="Airport Boarding",
            category="travel", category_zh="旅行出行",
            introduction="导语", status="published",
        )
        db.add(row)
        db.flush()
        db.add(Phrase(content_id=row.id, phrase=f"phrase {diff}", meaning="短语", explanation="解释", sort_order=1))
        db.add(Word(content_id=row.id, word=f"word_{diff}", phonetic="/t/", meaning="单词", sort_order=1))

    hist = DailyContent(
        date=yesterday, difficulty="intermediate", cefr_level="B1-B2",
        theme_zh="历史课程", theme_en="Legacy", category="daily", category_zh="日常", status="published",
    )
    db.add(hist)
    db.commit()

app = FastAPI()
app.include_router(auth.router, prefix="/api/v1/auth")
app.include_router(email_auth.router, prefix="/api/v1/auth")
app.include_router(user.router, prefix="/api/v1/user")
app.include_router(daily.router, prefix="/api/v1/daily")
app.include_router(admin.router, prefix="/api/v1/admin")


def override_db():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = override_db
daily._now_shanghai = lambda: now_utc.astimezone(timezone(timedelta(hours=8)))
daily._today_shanghai = lambda: today
publication.visible_before = lambda now=None: today

with TestClient(app) as client:
    send_res = client.post("/api/v1/auth/email/send", json={"email": "smoke@163.com"})
    if send_res.status_code != 200 or not send_res.json().get("dev_code"):
        raise RuntimeError(f"Email send smoke failed: {send_res.status_code} {send_res.text}")
    code = send_res.json()["dev_code"]

    login_res = client.post("/api/v1/auth/email/login", json={"email": "smoke@163.com", "code": code})
    if login_res.status_code != 200:
        raise RuntimeError(f"Email login smoke failed: {login_res.status_code} {login_res.text}")
    login_body = login_res.json()
    if not login_body["is_new_user"] or not login_body["needs_onboarding"] or login_body["difficulty_preference"] != "intermediate":
        raise RuntimeError(f"Unexpected email login payload: {login_body}")

    headers = {"Authorization": f"Bearer {login_body['token']}"}
    me_res = client.get("/api/v1/auth/me", headers=headers)
    me_body = me_res.json()
    if me_body.get("account_type") != "email" or me_body.get("cefr_level") != "B1-B2":
        raise RuntimeError(f"Unexpected /auth/me payload: {me_body}")

    pref_res = client.put("/api/v1/user/preferences", headers=headers, json={"difficulty_preference": "beginner"})
    if pref_res.status_code != 200 or pref_res.json().get("cefr_level") != "A1-A2" or pref_res.json().get("needs_onboarding"):
        raise RuntimeError(f"Unexpected preferences payload: {pref_res.status_code} {pref_res.text}")

    today_res = client.get("/api/v1/daily/today", headers=headers).json()
    if today_res.get("difficulty") != "beginner" or today_res.get("cefr_level") != "A1-A2":
        raise RuntimeError(f"Unexpected today difficulty routing: {today_res}")

    hist_res = client.get(f"/api/v1/daily/date/{yesterday}", headers=headers).json()
    if hist_res.get("difficulty") != "intermediate" or hist_res.get("fallback_from_difficulty") != "beginner":
        raise RuntimeError(f"Unexpected historical fallback: {hist_res}")

    admin_res = client.get(
        "/api/v1/admin/content/library?difficulty=advanced",
        headers={"X-API-Key": settings.ADMIN_API_KEY},
    ).json()
    if admin_res.get("total") != 1 or admin_res["items"][0].get("cefr_level") != "C1-C2":
        raise RuntimeError(f"Unexpected admin library difficulty output: {admin_res}")

print(json.dumps({"status": "ok", "version": settings.APP_VERSION}))
