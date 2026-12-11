"""Isolated no-network smoke check for v0.28.16 live AI progress & stage reporting."""

import inspect
import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02816-smoke-admin",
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
from app.routers.quiz import prewarm_content_distractors
from app.utils import ai_client, gen_jobs
from app.utils.content_gen import generate_day_content

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.16":
    raise RuntimeError(f"Expected APP_VERSION=0.28.16, got {settings.APP_VERSION}")

if "on_status" not in inspect.signature(generate_day_content).parameters:
    raise RuntimeError("generate_day_content missing on_status parameter")
if "on_progress" not in inspect.signature(prewarm_content_distractors).parameters:
    raise RuntimeError("prewarm_content_distractors missing on_progress parameter")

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
ADMIN_HEADERS = {"X-API-Key": "v02816-smoke-admin"}


try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.16"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        with smoke_sessions() as db:
            regen = gen_jobs.new_job("regenerate", "2026-12-15", model="gpt-6.2-sol", db=db, difficulty="intermediate")
            cat = gen_jobs.new_job("category", "daily", model="wan2.7-image-pro", db=db)
            dist = gen_jobs.new_job("distractor", "99", model="gpt-6.2-sol", db=db)
            if not regen.get("stage") or not regen.get("stage_label"):
                raise RuntimeError(f"Missing initial stage metadata on regenerate job: {regen}")
            if cat.get("stage") != "preparing" or dist.get("stage") != "preparing":
                raise RuntimeError(f"Missing stage metadata on category/distractor jobs: {cat} / {dist}")
            gen_jobs.update_job_status(
                regen,
                pct=28,
                stage="thinking",
                stage_label="模型深度思考中…",
                force_persist=True,
                db=db,
            )

        job_res = client.get(f"/api/v1/admin/generate/job/{regen['id']}", headers=ADMIN_HEADERS)
        if job_res.status_code != 200:
            raise RuntimeError(f"Get job failed: {job_res.status_code} {job_res.text}")
        job_body = job_res.json()
        if job_body.get("stage") != "thinking" or job_body.get("stage_label") != "模型深度思考中…" or job_body.get("progress") != 28:
            raise RuntimeError(f"Unexpected job snapshot: {job_body}")

        issues_res = client.get("/api/v1/admin/generate/issues", headers=ADMIN_HEADERS)
        if issues_res.status_code != 200:
            raise RuntimeError(f"Get issues failed: {issues_res.status_code} {issues_res.text}")
        issues_items = issues_res.json().get("items") or []
        if not issues_items or issues_items[0].get("stage") != "thinking" or issues_items[0].get("stage_label") != "模型深度思考中…":
            raise RuntimeError(f"Issues endpoint missing live stage metadata: {issues_res.json()}")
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
    "health": {"status": "ok", "version": "0.28.16"},
    "job_stage_verified": True,
    "issues_stage_verified": True,
    "non_date_jobs_verified": True,
}, ensure_ascii=False))
