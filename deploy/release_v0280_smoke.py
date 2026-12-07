"""Isolated no-network smoke check for v0.28.0 dual-mode scenario conversation and native check-in reminders."""

from datetime import date, timedelta
import json
import os
import socket
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0280-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    OTP_DEV_ALLOW="true",
    OSS_BUCKET="",
    GEMINI_API_KEY="smoke-gemini-key",
    CONVERSATION_ALLOWED_ORIGINS="http://testserver",
    ELEVENLABS_API_KEY="smoke-eleven-key",
    ELEVENLABS_AGENT_ID="agent-smoke",
)


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

import app.database as app_db
import app.main as app_main
import app.utils.conversation_provider as conv_providers
import app.utils.gemini_relay as gemini_relay
import app.utils.memory_schema as mem_schema
import app.utils.qwen_relay as qwen_relay
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.quota import ConversationSession
from app.models.user import User
from app.models.word import Word
from app.routers import auth

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.0":
    raise RuntimeError(f"Expected APP_VERSION=0.28.0, got {settings.APP_VERSION}")

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, autoflush=False)

orig_db_engine, orig_db_sessions = app_db.engine, app_db.SessionLocal
orig_main_engine = app_main.engine
orig_qwen_sessions, orig_gemini_sessions = qwen_relay.SessionLocal, gemini_relay.SessionLocal
app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine
qwen_relay.SessionLocal = smoke_sessions
gemini_relay.SessionLocal = smoke_sessions


def override_db():
    with smoke_sessions() as db:
        yield db


def override_current_user(db: Session = Depends(app_db.get_db)):
    user = db.get(User, "smoke-user-v0280")
    if user is None:
        raise RuntimeError("Smoke user missing")
    return user


app_main.app.dependency_overrides[app_db.get_db] = override_db
app_main.app.dependency_overrides[auth.get_current_user] = override_current_user

TODAY = date(2026, 12, 7)

try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.0"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        user_cols = {c["name"] for c in inspect(smoke_engine).get_columns("users")}
        for col in ("reminder_enabled", "reminder_time", "evening_nudge_enabled", "evening_nudge_time"):
            if col not in user_cols:
                raise RuntimeError(f"Missing users column {col}")

        sess_cols = {c["name"] for c in inspect(smoke_engine).get_columns("conversation_sessions")}
        for col in ("mode", "content_id", "scenario_snapshot_json"):
            if col not in sess_cols:
                raise RuntimeError(f"Missing conversation_sessions column {col}")

        with smoke_sessions() as db:
            db.add(User(openid="smoke-user-v0280", difficulty_preference="advanced"))
            lesson = DailyContent(
                id=101,
                date=TODAY,
                theme_zh="自驾租车",
                theme_en="Self-Drive Rental",
                introduction="在柜台核对免赔额与附加条款。",
                category="travel",
                category_zh="旅行出行",
                difficulty="advanced",
                cefr_level="C1-C2",
                status="published",
            )
            db.add(lesson)
            db.flush()
            db.add(Phrase(content_id=101, phrase="read the fine print", meaning="细读附加条款", explanation="签约前核对", sort_order=0))
            db.add(Word(content_id=101, word="deductible", meaning="免赔额", sort_order=0))
            db.add(ContentRevision(
                id="rev-smoke-tomorrow",
                target_date=TODAY + timedelta(days=1),
                difficulty="advanced",
                cefr_level="C1-C2",
                status="approved",
                base_hash="absent",
                payload_json=json.dumps({
                    "date": str(TODAY + timedelta(days=1)),
                    "theme_zh": "酒店升级沟通",
                    "theme_en": "Hotel Room Upgrade",
                    "category": "travel",
                    "category_zh": "旅行出行",
                    "phrases": [{"phrase": "SECRET SPOILER PHRASE", "meaning": "机密", "explanation": "机密", "examples": []}],
                    "words": [],
                }),
            ))
            db.add(ContentRevision(
                id="rev-smoke-pending",
                target_date=TODAY + timedelta(days=2),
                difficulty="advanced",
                cefr_level="C1-C2",
                status="pending",
                base_hash="absent",
                payload_json=json.dumps({
                    "date": str(TODAY + timedelta(days=2)),
                    "theme_zh": "待审核主题不得泄露",
                    "theme_en": "Pending Draft",
                    "category": "life",
                    "category_zh": "生活",
                    "phrases": [],
                    "words": [],
                }),
            ))
            conv_providers.set_setting(db, conv_providers.PROVIDER_KEY, "gemini")
            db.commit()

        with patch("app.utils.publication.visible_before", return_value=TODAY):
            sc_resp = client.get("/api/v1/conversation/scenarios")
            if sc_resp.status_code != 200 or not sc_resp.json().get("supports_topic_mode"):
                raise RuntimeError(f"Unexpected scenarios response: {sc_resp.status_code} {sc_resp.text}")
            if sc_resp.json()["learner_difficulty"] != "advanced":
                raise RuntimeError(f"Unexpected learner_difficulty: {sc_resp.json()}")

            topic_boot = client.post("/api/v1/conversation/sessions", json={"mode": "topic", "content_id": 101})
            if topic_boot.status_code != 200:
                raise RuntimeError(f"Topic session bootstrap failed: {topic_boot.status_code} {topic_boot.text}")
            if "system_prompt" in topic_boot.text:
                raise RuntimeError("Topic session bootstrap leaked system_prompt")
            sid = topic_boot.json()["session_id"]

            with smoke_sessions() as db:
                row = db.query(ConversationSession).filter_by(session_id=sid).one()
                snap = json.loads(row.scenario_snapshot_json)
                if snap.get("learner_difficulty") != "advanced" or "Self-Drive Rental" not in snap.get("system_prompt", ""):
                    raise RuntimeError(f"Unexpected persisted topic snapshot: {snap}")

            term = client.post("/api/v1/conversation/sessions/terminate", json={"session_id": sid})
            if term.status_code != 200:
                raise RuntimeError(f"Terminate topic session failed: {term.status_code} {term.text}")

            with smoke_sessions() as db:
                conv_providers.set_setting(db, conv_providers.PROVIDER_KEY, "elevenlabs")
                db.commit()
            blocked = client.post("/api/v1/conversation/sessions", json={"mode": "topic", "content_id": 101})
            if blocked.status_code != 409:
                raise RuntimeError(f"Expected 409 for ElevenLabs topic mode, got {blocked.status_code} {blocked.text}")

            with smoke_sessions() as db:
                conv_providers.set_setting(db, conv_providers.PROVIDER_KEY, "gemini")
                db.commit()
            free_boot = client.post("/api/v1/conversation/sessions", json={"mode": "free"})
            if free_boot.status_code != 200 or free_boot.json().get("mode") != "free":
                raise RuntimeError(f"Free session bootstrap failed: {free_boot.status_code} {free_boot.text}")
            with smoke_sessions() as db:
                free_row = db.query(ConversationSession).filter_by(session_id=free_boot.json()["session_id"]).one()
                free_snap = json.loads(free_row.scenario_snapshot_json)
                if "CEFR C1-C2" not in free_snap.get("system_prompt", ""):
                    raise RuntimeError(f"Expected C1-C2 guidance in free snapshot: {free_snap}")

            bad_rem = client.put("/api/v1/user/reminder-settings", json={
                "reminder_enabled": True,
                "reminder_time": "25:99",
                "evening_nudge_enabled": True,
                "evening_nudge_time": "20:30",
            })
            if bad_rem.status_code != 422:
                raise RuntimeError(f"Expected 422 on invalid reminder_time, got {bad_rem.status_code} {bad_rem.text}")

            ok_rem = client.put("/api/v1/user/reminder-settings", json={
                "reminder_enabled": True,
                "reminder_time": "09:00",
                "evening_nudge_enabled": True,
                "evening_nudge_time": "20:30",
            })
            if ok_rem.status_code != 200 or not ok_rem.json().get("reminder_enabled"):
                raise RuntimeError(f"Save reminder settings failed: {ok_rem.status_code} {ok_rem.text}")

            plan_resp = client.get("/api/v1/checkin/reminder-plan")
            if plan_resp.status_code != 200:
                raise RuntimeError(f"Get reminder plan failed: {plan_resp.status_code} {plan_resp.text}")
            if "SECRET SPOILER PHRASE" in plan_resp.text or "待审核主题不得泄露" in plan_resp.text:
                raise RuntimeError("Reminder plan leaked unreleased content")
            days = plan_resp.json().get("days") or []
            if len(days) != 7 or days[0].get("theme_zh") != "自驾租车" or days[1].get("theme_zh") != "酒店升级沟通":
                raise RuntimeError(f"Unexpected reminder plan days: {days}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    qwen_relay.SessionLocal, gemini_relay.SessionLocal = orig_qwen_sessions, orig_gemini_sessions
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.0"},
    "schema_verified": True,
    "dual_mode_conversation_verified": True,
    "reminder_plan_verified": True,
}, ensure_ascii=False))
