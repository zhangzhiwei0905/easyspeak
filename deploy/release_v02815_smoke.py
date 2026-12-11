"""Isolated no-network smoke check for v0.28.15 admin AI provider management & retry resolution."""

import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02815-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    OTP_DEV_ALLOW="true",
    OSS_BUCKET="",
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
import app.utils.conversation_schema as conv_schema
import app.utils.memory_schema as mem_schema
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.utils import ai_client, gen_jobs
from app.utils.content_gen import resolve_content_provider
from app.utils.provider import resolve_image_provider

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.15":
    raise RuntimeError(f"Expected APP_VERSION=0.28.15, got {settings.APP_VERSION}")

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, autoflush=False)

orig_db_engine, orig_db_sessions = app_db.engine, app_db.SessionLocal
orig_main_engine = app_main.engine
orig_jobs_sessions = gen_jobs.SessionLocal
app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine
gen_jobs.SessionLocal = smoke_sessions


def override_db():
    with smoke_sessions() as db:
        yield db


app_main.app.dependency_overrides[app_db.get_db] = override_db
ADMIN_HEADERS = {"X-API-Key": "v02815-smoke-admin"}


try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.15"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        amz = client.post("/api/v1/admin/ai/providers", headers=ADMIN_HEADERS, json={
            "name": "Amazingzz",
            "protocol": "openai_compatible",
            "base_url": "https://amz.example.com/v1",
            "api_key": "sk-amz-smoke-1234",
            "models": ["gpt-4o"],
            "default_model": "gpt-4o",
            "is_default": True,
        })
        if amz.status_code != 200:
            raise RuntimeError(f"Create Amazingzz failed: {amz.status_code} {amz.text}")
        amz_id = amz.json()["id"]

        bak = client.post("/api/v1/admin/ai/providers", headers=ADMIN_HEADERS, json={
            "name": "Backup",
            "protocol": "openai_compatible",
            "base_url": "https://bak.example.com/v1",
            "api_key": "sk-bak-smoke-5678",
            "models": ["claude-sonnet-4-5", "wan2.7-image-pro"],
            "default_model": "claude-sonnet-4-5",
            "enabled": True,
            "is_default": False,
        })
        if bak.status_code != 200:
            raise RuntimeError(f"Create Backup failed: {bak.status_code} {bak.text}")
        bak_id = bak.json()["id"]

        # Updating models without resending old default replaces default_model cleanly
        upd = client.put(f"/api/v1/admin/ai/providers/{amz_id}", headers=ADMIN_HEADERS, json={
            "models": ["gpt-6.2-sol"],
        })
        if upd.status_code != 200 or upd.json().get("default_model") != "gpt-6.2-sol":
            raise RuntimeError(f"Update default_model failed: {upd.status_code} {upd.text}")

        # Disabling default provider promotes next enabled provider; re-enable afterwards
        off = client.put(f"/api/v1/admin/ai/providers/{amz_id}", headers=ADMIN_HEADERS, json={"enabled": False})
        if off.status_code != 200 or off.json().get("enabled") is not False:
            raise RuntimeError(f"Disable provider failed: {off.status_code} {off.text}")
        cfg_off = client.get("/api/v1/admin/ai/config", headers=ADMIN_HEADERS).json()
        if cfg_off.get("default_provider_id") != bak_id:
            raise RuntimeError(f"Expected Backup promoted on disable, got: {cfg_off}")

        on = client.put(f"/api/v1/admin/ai/providers/{amz_id}", headers=ADMIN_HEADERS, json={"enabled": True})
        if on.status_code != 200 or on.json().get("enabled") is not True:
            raise RuntimeError(f"Enable provider failed: {on.status_code} {on.text}")

        # Switch text & image providers via PUT /admin/ai/config
        saved = client.put("/api/v1/admin/ai/config", headers=ADMIN_HEADERS, json={
            "text_provider_id": amz_id,
            "text_model": "gpt-6.2-sol",
            "image_provider_id": bak_id,
            "image_model": "wan2.7-image-pro",
            "image_enabled": True,
        })
        if saved.status_code != 200:
            raise RuntimeError(f"Save config failed: {saved.status_code} {saved.text}")
        saved_body = saved.json()
        if (
            saved_body.get("default_provider_name") != "Amazingzz"
            or saved_body.get("model") != "gpt-6.2-sol"
            or saved_body.get("image", {}).get("provider_id") != bak_id
            or saved_body.get("image", {}).get("provider_name") != "Backup"
        ):
            raise RuntimeError(f"Unexpected saved config: {saved_body}")

        # Validate /ai/providers/models route exists and validates empty URL offline
        models_check = client.post("/api/v1/admin/ai/providers/models", headers=ADMIN_HEADERS, json={"base_url": ""})
        if models_check.status_code != 200 or models_check.json().get("ok") is not False:
            raise RuntimeError(f"Unexpected models route check: {models_check.status_code} {models_check.text}")

        # Verify resolve_image_provider, resolve_content_provider, and /generate/issues active model
        with smoke_sessions() as db:
            img_cfg = resolve_image_provider(db)
            if img_cfg.provider_id != bak_id or img_cfg.base_url != "https://bak.example.com/v1":
                raise RuntimeError(f"Unexpected image provider resolution: {img_cfg}")
            content_cfg = resolve_content_provider(db, "intermediate")
            if (content_cfg.provider_name, content_cfg.model) != ("Amazingzz", "gpt-6.2-sol"):
                raise RuntimeError(f"Unexpected content provider resolution: {content_cfg}")
            failed = gen_jobs.new_job("autofill", "2026-12-15", model="qwen3.5-plus", db=db, difficulty="intermediate")
            gen_jobs.record_fail(failed, "smoke timeout", db=db)

        issues = client.get("/api/v1/admin/generate/issues", headers=ADMIN_HEADERS)
        if issues.status_code != 200:
            raise RuntimeError(f"Get issues failed: {issues.status_code} {issues.text}")
        issues_body = issues.json()
        if (
            issues_body.get("active_provider_name") != "Amazingzz"
            or issues_body.get("active_model") != "gpt-6.2-sol"
            or issues_body.get("failed_count") != 1
        ):
            raise RuntimeError(f"Unexpected issues response: {issues_body}")
finally:
    gen_jobs.reset()
    ai_client.reset_config_cache()
    app_main.app.dependency_overrides.clear()
    gen_jobs.SessionLocal = orig_jobs_sessions
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.15"},
    "provider_management_verified": True,
    "image_provider_binding_verified": True,
    "issues_active_model_verified": True,
}, ensure_ascii=False))
