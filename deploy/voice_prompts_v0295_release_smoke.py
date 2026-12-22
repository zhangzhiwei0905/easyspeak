"""Isolated no-network smoke check for v0.29.5 admin voice prompt manager & duplex brevity defaults."""

from datetime import date
import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="prompts-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    OTP_DEV_ALLOW="true",
    OSS_BUCKET="",
    GEMINI_API_KEY="isolated-gemini-key",
    GEMINI_LIVE_MODEL="gemini-live-1",
    GEMINI_LIVE_VOICE="Aoede",
    GEMINI_LIVE_API_VERSION="v1beta",
    GEMINI_LIVE_THINKING_LEVEL="minimal",
    GEMINI_DUPLEX_MODEL="gemini-live-duplex-1",
    GEMINI_DUPLEX_VOICE="Fola",
    GEMINI_DUPLEX_LANGUAGE="en-US",
    GEMINI_DUPLEX_API_VERSION="v1beta",
    GEMINI_DUPLEX_THINKING_LEVEL="low",
    GEMINI_PROXY="http://host.docker.internal:7890",
    CONVERSATION_ALLOWED_ORIGINS="http://testserver",
)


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

import app.main as app_main
from app.config import get_settings
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.quota import ConversationSession
from app.models.user import User
from app.models.word import Word
from app.routers import admin, conversation
from app.utils import conversation_prompts, conversation_provider as providers

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.29.5":
    raise RuntimeError(f"Expected APP_VERSION=0.29.5, got {settings.APP_VERSION}")

with TestClient(app_main.app) as health_client:
    resp = health_client.get("/api/v1/health")
    if resp.status_code != 200:
        raise RuntimeError(f"Health endpoint failed: {resp.status_code} {resp.text}")
    health_payload = resp.json()
    if health_payload != {"status": "ok", "version": "0.29.5"}:
        raise RuntimeError(f"Unexpected health payload: {health_payload}")

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
sessions = sessionmaker(bind=engine, autoflush=False)
Base.metadata.create_all(engine)

current_openid = "sms:13800008678"
with sessions() as db:
    db.add_all([
        User(openid="sms:13800008678", nickname="体验号"),
        User(openid="sms:13900002049", nickname="普通学员"),
    ])
    lesson = DailyContent(
        date=date(2026, 12, 22),
        status="published",
        theme_zh="更好的睡眠习惯",
        theme_en="Better Sleep Habits",
        category="life",
        category_zh="生活场景",
        difficulty="intermediate",
        cefr_level="B1",
        introduction="Talk about evening routines and sleep.",
        phrases=[Phrase(phrase="wind down", meaning="放松下来", explanation="Relax before bed", sort_order=1)],
        words=[Word(word="bedtime", meaning="就寝时间", sort_order=1)],
    )
    db.add(lesson)
    db.commit()
    lesson_id = lesson.id

smoke_app = FastAPI()
smoke_app.include_router(conversation.router, prefix="/api/v1/conversation")
smoke_app.include_router(admin.router, prefix="/api/v1/admin")


def database():
    with sessions() as db:
        yield db


smoke_app.dependency_overrides[get_db] = database
smoke_app.dependency_overrides[conversation.get_current_user] = lambda: User(openid=current_openid)
smoke_app.dependency_overrides[admin.verify_admin] = lambda: "admin"

with TestClient(smoke_app) as client:
    headers = {"X-API-Key": "prompts-smoke-admin"}
    assert client.put("/api/v1/admin/conversation/config", headers=headers, json={"provider": "gemini"}).status_code == 200
    assert client.put(
        "/api/v1/admin/conversation/user-overrides",
        headers=headers,
        json={"openid": "sms:13800008678", "provider": "gemini_duplex"},
    ).status_code == 200

    cfg_res = client.get("/api/v1/admin/conversation/config", headers=headers)
    assert cfg_res.status_code == 200, cfg_res.text
    cfg = cfg_res.json()
    assert len(cfg["prompts"]) == 15
    assert cfg["prompts"][0]["key"] == "gemini_duplex_system_prompt"
    assert cfg["gemini_duplex_system_prompt_is_custom"] is False

    # Atomic rejection on unknown key
    bad = client.put(
        "/api/v1/admin/conversation/prompts",
        headers=headers,
        json={"prompts": {"gemini_duplex_system_prompt": "SHOULD_NOT_SAVE", "bad_key": "nope"}},
    )
    assert bad.status_code == 422
    assert client.get("/api/v1/admin/conversation/config", headers=headers).json()["gemini_duplex_system_prompt_is_custom"] is False

    # Save custom prompts with literal braces in template
    custom_duplex = "SMOKE_DUPLEX_BASE"
    custom_output = "[Output Rules]\nSMOKE_OUTPUT_SHORT"
    custom_topic_open = "Start '{theme_en}' at {cefr} with literal {braces}."
    saved = client.put(
        "/api/v1/admin/conversation/prompts",
        headers=headers,
        json={"prompts": {
            "gemini_duplex_system_prompt": custom_duplex,
            "output_rules": custom_output,
            "opening_topic": custom_topic_open,
        }},
    )
    assert saved.status_code == 200, saved.text

    # 8678 gets gemini_duplex with custom duplex base + output + safe topic template
    current_openid = "sms:13800008678"
    b_duplex = client.post("/api/v1/conversation/sessions", json={"mode": "topic", "content_id": lesson_id})
    assert b_duplex.status_code == 200, b_duplex.text
    sid_duplex = b_duplex.json()["session_id"]

    # 2049 gets standard gemini with default gemini base (not duplex base) + custom output
    current_openid = "sms:13900002049"
    b_std = client.post("/api/v1/conversation/sessions", json={"mode": "free"})
    assert b_std.status_code == 200, b_std.text
    sid_std = b_std.json()["session_id"]

    with sessions() as db:
        row_duplex = db.query(ConversationSession).filter_by(session_id=sid_duplex).one()
        pol_duplex = json.loads(row_duplex.policy_snapshot_json)
        assert custom_duplex in pol_duplex["system_prompt"]
        assert conversation_prompts.DEFAULT_GEMINI_SYSTEM_PROMPT not in pol_duplex["system_prompt"]
        assert custom_output in pol_duplex["system_prompt"]
        assert pol_duplex["opening_prompt"] == "Start 'Better Sleep Habits' at B1-B2 with literal {braces}."

        row_std = db.query(ConversationSession).filter_by(session_id=sid_std).one()
        pol_std = json.loads(row_std.policy_snapshot_json)
        assert conversation_prompts.DEFAULT_GEMINI_SYSTEM_PROMPT in pol_std["system_prompt"]
        assert custom_duplex not in pol_std["system_prompt"]
        assert custom_output in pol_std["system_prompt"]

    # Reset back to default
    reset = client.put(
        "/api/v1/admin/conversation/prompts",
        headers=headers,
        json={"prompts": {
            "gemini_duplex_system_prompt": None,
            "output_rules": None,
            "opening_topic": None,
        }},
    )
    assert reset.status_code == 200, reset.text
    assert reset.json()["gemini_duplex_system_prompt_is_custom"] is False

print("SMOKE_OK v0.29.5")
