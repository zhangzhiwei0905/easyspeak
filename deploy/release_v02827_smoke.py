"""Isolated no-network smoke check for v0.28.27 Gemini provider proxy release."""

import inspect
import json
import os
from pathlib import Path
import socket
import sys

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02827-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    ALIYUN_PNS_KEY_ID="",
    ALIYUN_PNS_KEY_SECRET="",
    ALIYUN_PNS_SIGN_NAME="",
    OTP_DEV_ALLOW="false",
    OSS_BUCKET="",
    GEMINI_PROXY="http://host.docker.internal:7890",
)

REPO_BACKEND = Path(__file__).resolve().parents[1] / "backend"
if (REPO_BACKEND / "app").is_dir() and str(REPO_BACKEND) not in sys.path:
    sys.path.insert(0, str(REPO_BACKEND))


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

import app.database as app_db  # noqa: E402
import app.main as app_main  # noqa: E402
import app.utils.conversation_hints as conv_hints  # noqa: E402
import app.utils.conversation_recap as conv_recap  # noqa: E402
import app.utils.conversation_schema as conv_schema  # noqa: E402
import app.utils.gemini_relay as gemini_relay  # noqa: E402
import app.utils.memory_schema as mem_schema  # noqa: E402
import app.utils.qwen_relay as qwen_relay  # noqa: E402
import app.utils.speaking_seed as spk_seed  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.utils import gen_jobs  # noqa: E402
from app.utils.provider import _redact_sensitive, _resolve_request_proxy  # noqa: E402

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.27":
    raise RuntimeError(f"Expected APP_VERSION=0.28.27, got {settings.APP_VERSION}")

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
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.27"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

gem_proxy = _resolve_request_proxy("https://generativelanguage.googleapis.com/v1beta/models")
if gem_proxy != "http://host.docker.internal:7890":
    raise RuntimeError(f"Unexpected Gemini proxy resolution: {gem_proxy!r}")

for non_gem_url in (
    "https://open.bigmodel.cn/api/coding/paas/v4/models",
    "https://relay.example.com/v1beta/models",
):
    if _resolve_request_proxy(non_gem_url) is not None:
        raise RuntimeError(f"Unexpected proxy on non-Gemini host: {non_gem_url}")

redacted = _redact_sensitive(
    "err sk-abc http://u:p@1.2.3.4:7890",
    api_key="sk-abc",
    proxy="http://u:p@1.2.3.4:7890",
)
if "sk-abc" in redacted or ":p@" in redacted:
    raise RuntimeError(f"Sensitive leak in redaction output: {redacted}")

hints_src = inspect.getsource(conv_hints.generate_hints)
if "max_tokens=1200" not in hints_src:
    raise RuntimeError("Expected conversation_hints.generate_hints max_tokens=1200")

print(json.dumps({
    "status": "ok",
    "version": "0.28.27",
    "gemini_proxy_ok": True,
    "hints_budget_ok": True,
    "production_database_touched": False,
}))
