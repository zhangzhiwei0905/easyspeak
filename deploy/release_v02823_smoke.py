"""Isolated no-network smoke check for v0.28.23 Plan A conversation recap release."""

import asyncio
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import socket
import sys

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02823-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    ALIYUN_PNS_KEY_ID="",
    ALIYUN_PNS_KEY_SECRET="",
    ALIYUN_PNS_SIGN_NAME="",
    OTP_DEV_ALLOW="false",
    OSS_BUCKET="",
)

REPO_BACKEND = Path(__file__).resolve().parents[1] / "backend"
if (REPO_BACKEND / "app").is_dir() and str(REPO_BACKEND) not in sys.path:
    sys.path.insert(0, str(REPO_BACKEND))


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.database as app_db
import app.main as app_main
import app.utils.conversation_recap as conv_recap
import app.utils.conversation_schema as conv_schema
import app.utils.gemini_relay as gemini_relay
import app.utils.memory_schema as mem_schema
import app.utils.qwen_relay as qwen_relay
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.conversation_experience import ConversationRecap
from app.models.quota import ConversationSession, UserQuota
from app.models.user import User
from app.routers.auth import create_token
from app.utils import gen_jobs

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.23":
    raise RuntimeError(f"Expected APP_VERSION=0.28.23, got {settings.APP_VERSION}")

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, expire_on_commit=False, autoflush=False)

app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine
gen_jobs.SessionLocal = smoke_sessions
qwen_relay.SessionLocal = smoke_sessions
gemini_relay.SessionLocal = smoke_sessions
conv_recap.SessionLocal = smoke_sessions


def _iter_db():
    with smoke_sessions() as db:
        yield db


app_main.app.dependency_overrides[app_db.get_db] = _iter_db

with TestClient(app_main.app) as client:
    health = client.get("/api/v1/health")
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.23"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

    with smoke_sessions() as db:
        db.add(User(openid="v02823-smoke"))
        db.add(UserQuota(openid="v02823-smoke", balance_seconds=900, consumed_seconds=0, gifted_seconds=900))
        db.add(
            ConversationSession(
                session_id="smoke-open-1",
                openid="v02823-smoke",
                provider="qwen",
                provider_model="qwen-live",
                mode="free",
                status="settled",
                started_at=datetime.now(timezone.utc),
                ended_at=datetime.now(timezone.utc),
                transcript_status="ready",
                transcript_message_count=1,
                transcript_json=json.dumps({"version": 1, "messages": [{"role": "agent", "text": "Hi!", "final": True}]}),
            )
        )
        db.commit()
        sess = db.query(ConversationSession).filter_by(session_id="smoke-open-1").one()
        conv_recap.ensure_recap_row(db, sess)

    asyncio.run(conv_recap.process_recap_row("smoke-open-1", session_factory=smoke_sessions))
    token = create_token("v02823-smoke")
    res = client.get("/api/v1/conversation/sessions/smoke-open-1/recap", headers={"Authorization": f"Bearer {token}"})
    payload = res.json()["payload"]
    if res.status_code != 200 or payload.get("version") != 2 or not payload.get("headline", {}).get("en"):
        raise RuntimeError(f"Unexpected open_mic v2 payload: {res.status_code} {res.text}")

    # Verify create_missing_recaps flags payload_version=1 rows for v2 upgrade.
    with smoke_sessions() as db:
        row = db.query(ConversationRecap).filter_by(session_id="smoke-open-1").one()
        row.payload_version = 1
        row.status = "ready"
        db.commit()
    conv_recap.create_missing_recaps()
    with smoke_sessions() as db:
        if db.query(ConversationRecap).filter_by(session_id="smoke-open-1").one().status != "pending":
            raise RuntimeError("Expected v1 recap to be scheduled for v2 upgrade")

    # Verify Plan A v2 validation accepts multi-upgrade & vocab without rigid full-sentence lock.
    sample_msgs = [
        {"role": "agent", "text": "How was your morning?", "final": True},
        {"role": "user", "text": "Good morning. I'm driving to the company.", "final": True},
        {"role": "user", "text": "In the afternoon, I will feel tired.", "final": True},
    ]
    cls = conv_recap.classify_messages(sample_msgs, "immersive")
    v2_payload, err = conv_recap.validate_model_payload(
        {
            "summary_zh": "聊了早高峰通勤与下午精力管理。",
            "headline": {"en": "I tend to get tired in the afternoon on workdays.", "zh": "工作日午后我容易犯困。", "highlights": ["tend to"]},
            "upgrades": [
                {"you_said": "Good morning. I'm driving to the company.", "better": "I'm driving to work.", "note": "开车上班说 drive to work。"},
                {"you_said": "In the afternoon, I will feel tired.", "better": "I tend to get tired in the afternoon.", "note": "表达经常性状态用 tend to。"},
            ],
            "vocab": [{"term": "drive to work", "zh": "开车上班"}],
            "next_try": {"en": "Try combining commute and afternoon slump in one reply.", "zh": "下次把通勤和午后犯困串成一句。"},
        },
        session=sess,
        messages=sample_msgs,
        classification=cls,
        evidence={"user_turn_count": 2, "substantive_user_turns": 2},
        corrections="immersive",
    )
    if err or not v2_payload or len(v2_payload["upgrades"]) != 2:
        raise RuntimeError(f"Expected valid v2 Plan A payload, got err={err} payload={v2_payload}")

print(
    json.dumps(
        {
            "status": "ok",
            "version": "0.28.23",
            "health": health.json(),
            "v2_open_mic_non_null_headline": True,
            "v2_auto_upgrade_scheduled": True,
            "v2_plan_a_validated": True,
            "production_database_touched": False,
        }
    )
)
