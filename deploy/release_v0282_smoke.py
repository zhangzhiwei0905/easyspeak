"""Isolated no-network smoke check for v0.28.2 Gemini Live burst buffering and VAD configuration."""

import asyncio
import base64
from contextlib import asynccontextmanager
import json
import os
import socket
from unittest.mock import patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0282-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    OTP_DEV_ALLOW="true",
    OSS_BUCKET="",
    GEMINI_API_KEY="smoke-gemini-secret",
    GEMINI_LIVE_MODEL="gemini-4-live",
    GEMINI_LIVE_VOICE="Aoede",
    GEMINI_LIVE_API_VERSION="v1beta",
    GEMINI_LIVE_THINKING_LEVEL="minimal",
    GEMINI_PROXY="",
    CONVERSATION_ALLOWED_ORIGINS="http://testserver",
)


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
from app.config import get_settings
from app.models.quota import ConversationSession
from app.models.user import User
from app.routers.auth import get_current_user
from app.utils import conversation_provider as providers
from app.utils import gemini_relay
import app.utils.memory_schema as mem_schema
from app.utils.provider import set_setting
import app.utils.speaking_seed as spk_seed

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.2":
    raise RuntimeError(f"Expected APP_VERSION=0.28.2, got {settings.APP_VERSION}")
if gemini_relay.MAX_INPUT_BURST_BYTES < 96_000.0:
    raise RuntimeError(f"Expected MAX_INPUT_BURST_BYTES>=96000, got {gemini_relay.MAX_INPUT_BURST_BYTES}")


class FakeGeminiUpstream:
    def __init__(self):
        self.received = []
        self.queue = asyncio.Queue()

    async def recv(self):
        value = await self.queue.get()
        await asyncio.sleep(0.005)
        return value

    async def send(self, raw):
        event = json.loads(raw)
        self.received.append(event)
        if "setup" in event:
            self.queue.put_nowait(json.dumps({"setupComplete": {}}).encode("utf-8"))

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.recv()


smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, autoflush=False)

orig_db_engine, orig_db_sessions = app_db.engine, app_db.SessionLocal
orig_main_engine = app_main.engine
orig_gemini_sessions = gemini_relay.SessionLocal
app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
gemini_relay.SessionLocal = smoke_sessions
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine
app_db.Base.metadata.create_all(smoke_engine)


def override_db():
    with smoke_sessions() as db:
        yield db


OPENID = "smoke-gemini-v0282"
app_main.app.dependency_overrides[app_db.get_db] = override_db
app_main.app.dependency_overrides[get_current_user] = lambda: User(openid=OPENID)

upstream_holder = {}


@asynccontextmanager
async def fake_connect(url, **options):
    upstream = FakeGeminiUpstream()
    upstream_holder["instance"] = upstream
    yield upstream


try:
    with patch.object(gemini_relay, "connect", fake_connect), TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.2"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        with smoke_sessions() as db:
            db.add(User(openid=OPENID))
            set_setting(db, providers.PROVIDER_KEY, "gemini")
            db.commit()

        boot = client.post("/api/v1/conversation/sessions")
        if boot.status_code != 200:
            raise RuntimeError(f"Unexpected session bootstrap: {boot.status_code} {boot.text}")
        boot_json = boot.json()

        with client.websocket_connect("/api/v1/conversation/relay", headers={"origin": "http://testserver"}) as ws:
            ws.send_json({"type": "authenticate", "ticket": boot_json["connection"]["ticket"]})
            ready = ws.receive_json()
            if ready.get("type") != "ready":
                raise RuntimeError(f"Expected ready event, got {ready}")
            for _ in range(60):
                ws.send_bytes(b"\x01\x00" * 320)
            ws.send_json({"type": "ping"})
            msg = ws.receive_json()
            while msg.get("type") != "pong":
                if msg.get("type") == "error":
                    raise RuntimeError(f"Unexpected relay error during 60-frame burst: {msg}")
                msg = ws.receive_json()
            ws.send_json({"type": "stop"})
            end_msg = ws.receive_json()
            while end_msg.get("type") != "ended":
                if end_msg.get("type") == "error":
                    raise RuntimeError(f"Unexpected relay error on stop: {end_msg}")
                end_msg = ws.receive_json()

        upstream = upstream_holder["instance"]
        setup_cfg = upstream.received[0]["setup"]
        vad_cfg = setup_cfg.get("realtimeInputConfig", {}).get("automaticActivityDetection")
        if vad_cfg != gemini_relay.GEMINI_AUTOMATIC_ACTIVITY_DETECTION:
            raise RuntimeError(f"Unexpected VAD config: {vad_cfg}")
        forwarded_bytes = sum(
            len(base64.b64decode(item["realtimeInput"]["audio"]["data"]))
            for item in upstream.received
            if "realtimeInput" in item
        )
        if forwarded_bytes != 60 * 640:
            raise RuntimeError(f"Expected 38400 forwarded bytes, got {forwarded_bytes}")

        with smoke_sessions() as db:
            row = db.query(ConversationSession).filter_by(session_id=boot_json["session_id"]).one()
            if not str(row.status).startswith("settled"):
                raise RuntimeError(f"Expected settled session status, got {row.status}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    gemini_relay.SessionLocal = orig_gemini_sessions
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.2"},
    "gemini_burst_38400b_verified": True,
    "gemini_low_sensitivity_vad_verified": True,
}, ensure_ascii=False))
