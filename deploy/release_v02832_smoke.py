"""Isolated no-network smoke check for v0.28.32 release."""

from datetime import date
import json
import os
from pathlib import Path
import socket
import sys

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02832-smoke-admin",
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

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, inspect as sa_inspect  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.config import get_settings  # noqa: E402

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.32":
    raise RuntimeError(f"Expected APP_VERSION=0.28.32, got {settings.APP_VERSION}")

import app.database as app_db  # noqa: E402
import app.main as app_main  # noqa: E402
import app.utils.conversation_recap as conv_recap  # noqa: E402
import app.utils.conversation_schema as conv_schema  # noqa: E402
import app.utils.gemini_relay as gemini_relay  # noqa: E402
import app.utils.memory_schema as mem_schema  # noqa: E402
import app.utils.qwen_relay as qwen_relay  # noqa: E402
import app.utils.speaking_seed as spk_seed  # noqa: E402
from app.camp.travel_content import TRAVEL_CAMP  # noqa: E402
from app.models.camp import CampEnrollment  # noqa: E402
from app.models.user import User  # noqa: E402
from app.utils import ai_call_log, camp as camp_utils, camp_ai, gen_jobs  # noqa: E402

if TRAVEL_CAMP.get("window_days") != 7:
    raise RuntimeError(f"Expected TRAVEL_CAMP['window_days'] == 7, got {TRAVEL_CAMP.get('window_days')}")
if not callable(getattr(camp_ai, "evaluate_checkin", None)):
    raise RuntimeError("Expected camp_ai.evaluate_checkin to be callable")
if camp_ai._extract_json_dict('```json\n{"score":90}\n```') != {"score": 90}:
    raise RuntimeError("Expected camp_ai._extract_json_dict to parse fenced JSON")

redacted = ai_call_log.redact_secrets(
    "Bearer sk-secret123 http://u:p@proxy:8080",
    ["sk-secret123"],
)
if "sk-secret123" in redacted or "u:p@" in redacted:
    raise RuntimeError(f"Secret redaction failed: {redacted}")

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
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.32"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

    expected_tables = {
        "ai_call_logs",
        "camp_orders",
        "camp_enrollments",
        "camp_redeem_codes",
        "camp_day_progress",
        "camp_attempts",
        "camp_roleplay_sessions",
    }
    actual_tables = set(sa_inspect(smoke_engine).get_table_names())
    if not expected_tables.issubset(actual_tables):
        raise RuntimeError(f"Missing expected tables: {sorted(expected_tables - actual_tables)}")

    with smoke_sessions() as db:
        db.add_all([
            User(openid="smoke_unext", nickname="Unext"),
            User(openid="smoke_ext", nickname="Ext"),
            CampEnrollment(
                openid="smoke_unext",
                camp_slug="travel",
                status="active",
                channel="free",
                level="basic",
                start_date=date(2026, 12, 17),
                expires_on=date(2026, 12, 26),
                makeup_used=False,
            ),
            CampEnrollment(
                openid="smoke_ext",
                camp_slug="travel",
                status="active",
                channel="free",
                level="basic",
                start_date=date(2026, 12, 17),
                expires_on=date(2026, 12, 26),
                makeup_used=True,
            ),
        ])
        db.commit()
        migrated = camp_utils.normalize_legacy_camp_window(db)
        if migrated != 1:
            raise RuntimeError(f"Expected 1 legacy enrollment migrated, got {migrated}")
        unext = db.query(CampEnrollment).filter(CampEnrollment.openid == "smoke_unext").one()
        ext = db.query(CampEnrollment).filter(CampEnrollment.openid == "smoke_ext").one()
        if unext.expires_on != date(2026, 12, 23):
            raise RuntimeError(f"Expected unext expires_on 2026-12-23, got {unext.expires_on}")
        if ext.expires_on != date(2026, 12, 26):
            raise RuntimeError(f"Expected ext expires_on 2026-12-26, got {ext.expires_on}")

    ok_id = ai_call_log.record_ai_call(
        scene="camp_checkin_eval",
        provider_id="p_smoke",
        provider_name="SmokeProvider",
        protocol="openai_compatible",
        model="smoke-model",
        stream=False,
        status="success",
        duration_ms=123,
        prompt_text="Checkin prompt sk-secret123",
        error_log="should-be-cleared",
        secrets=["sk-secret123"],
    )
    err_id = ai_call_log.record_ai_call(
        scene="camp_roleplay_turn",
        provider_id="p_smoke",
        provider_name="SmokeProvider",
        protocol="openai_compatible",
        model="smoke-model",
        stream=False,
        status="error",
        duration_ms=456,
        prompt_text="Roleplay prompt http://u:p@proxy:8080",
        error_log="Bearer sk-secret123 failed",
        secrets=["sk-secret123"],
    )
    if not ok_id or not err_id:
        raise RuntimeError(f"Failed to record smoke AI call logs: ok={ok_id}, err={err_id}")

    unauth_logs = client.get("/api/v1/admin/ai/call-logs")
    if unauth_logs.status_code == 200:
        raise RuntimeError("Expected unauthenticated admin AI call-logs request to be rejected")

    logs_resp = client.get("/api/v1/admin/ai/call-logs", headers={"X-API-Key": "v02832-smoke-admin"})
    if logs_resp.status_code != 200:
        raise RuntimeError(f"Admin AI call-logs failed: {logs_resp.status_code} {logs_resp.text}")
    summary = logs_resp.json().get("summary") or {}
    if not (
        summary.get("total_calls") == 2
        and summary.get("success_count") == 1
        and summary.get("error_count") == 1
    ):
        raise RuntimeError(f"Unexpected AI call-log summary: {summary}")

    ok_detail = client.get(
        f"/api/v1/admin/ai/call-logs/{ok_id}",
        headers={"X-API-Key": "v02832-smoke-admin"},
    )
    err_detail = client.get(
        f"/api/v1/admin/ai/call-logs/{err_id}",
        headers={"X-API-Key": "v02832-smoke-admin"},
    )
    if ok_detail.status_code != 200 or err_detail.status_code != 200:
        raise RuntimeError("Failed to fetch AI call-log details")
    ok_body = ok_detail.json()
    err_body = err_detail.json()
    if ok_body.get("error_log") is not None or "sk-secret123" in (ok_body.get("prompt_text") or ""):
        raise RuntimeError(f"Unexpected success AI call-log detail: {ok_body}")
    if "[redacted]" not in (err_body.get("error_log") or "") or "sk-secret123" in (err_body.get("error_log") or ""):
        raise RuntimeError(f"Unexpected error AI call-log detail: {err_body}")

    r = client.get("/api/v1/admin/camp/settings", headers={"X-API-Key": "v02832-smoke-admin"})
    if r.status_code != 200:
        raise RuntimeError(f"Admin camp settings failed: {r.status_code} {r.text}")
    cfg = r.json()
    if not (
        cfg.get("enabled") is True
        and cfg.get("public") is False
        and cfg.get("allowlist") == "8678"
        and cfg.get("price_cents") == 0
        and cfg.get("original_price_cents") == 990
    ):
        raise RuntimeError(f"Unexpected camp settings: {cfg}")

    r_me_no_hdr = client.get("/api/v1/camp/me")
    if r_me_no_hdr.status_code != 422:
        raise RuntimeError(f"Expected 422 without auth header on /api/v1/camp/me, got {r_me_no_hdr.status_code}")

    r_me = client.get("/api/v1/camp/me", headers={"Authorization": "Bearer invalid"})
    if r_me.status_code != 401:
        raise RuntimeError(f"Expected 401 with invalid Bearer on /api/v1/camp/me, got {r_me.status_code}")

print(json.dumps({
    "status": "ok",
    "version": "0.28.32",
    "camp_gate": "allowlist-8678",
    "window_days": 7,
    "ai_call_logs": "verified",
    "production_database_touched": False,
}))
