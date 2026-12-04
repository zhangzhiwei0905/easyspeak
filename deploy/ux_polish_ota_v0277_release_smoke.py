"""Isolated no-network smoke check for v0.27.7 feedback summary, staged OTA workflow, and health endpoint."""

import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="ux-smoke-admin",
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

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.main as app_main
from app.config import get_settings
from app.database import Base, get_db
from app.models.feedback import UserFeedback
from app.routers import admin, app_release, feedback

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.27.7":
    raise RuntimeError(f"Expected APP_VERSION=0.27.7, got {settings.APP_VERSION}")
admin.settings = settings

with TestClient(app_main.app) as health_client:
    resp = health_client.get("/api/v1/health")
    if resp.status_code != 200:
        raise RuntimeError(f"Health endpoint failed: {resp.status_code} {resp.text}")
    health_payload = resp.json()
    if health_payload != {"status": "ok", "version": "0.27.7"}:
        raise RuntimeError(f"Unexpected health payload: {health_payload}")

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
sessions = sessionmaker(bind=engine, autoflush=False)
Base.metadata.create_all(engine)

with sessions() as db:
    db.add(UserFeedback(openid="sms:13800138000", content="smoke feedback item", status="pending", admin_unread_count=1))
    db.commit()

smoke_app = FastAPI()
smoke_app.include_router(app_release.router, prefix="/api/v1/app")
smoke_app.include_router(app_release.admin_router, prefix="/api/v1/admin")
smoke_app.include_router(feedback.admin_router, prefix="/api/v1/admin")


def database():
    with sessions() as db:
        yield db


smoke_app.dependency_overrides[get_db] = database

with TestClient(smoke_app) as client:
    headers = {"X-API-Key": "ux-smoke-admin"}

    summary = client.get("/api/v1/admin/feedback/summary", headers=headers)
    assert summary.status_code == 200, summary.text
    assert summary.json() == {"pending_count": 1, "unread_admin_count": 1}

    staged = client.put(
        "/api/v1/admin/app-release",
        headers=headers,
        json={
            "ota": {
                "version": "0.27.6",
                "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.6.zip",
                "sha256": "a" * 64,
                "min_native_version": "0.26.1",
                "min_native_build": 4,
                "notes": "0.27.6 notes",
                "mandatory": False,
            },
            "pending_ota": {
                "version": "0.27.7",
                "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.7.zip",
                "sha256": "b" * 64,
                "size_bytes": 3710000,
                "min_native_version": "0.26.1",
                "min_native_build": 4,
                "notes": "",
                "mandatory": False,
            },
        },
    )
    assert staged.status_code == 200, staged.text

    check_hidden = client.get(
        "/api/v1/app/update-check",
        params={"platform": "ios", "native_version": "0.26.1", "native_build": 5, "bundle_version": "0.27.6"},
    )
    assert check_hidden.status_code == 200
    assert check_hidden.json()["action"] == "none"

    published = client.post(
        "/api/v1/admin/app-release/ota/publish",
        headers=headers,
        json={"notes": "- Smoke user-facing note"},
    )
    assert published.status_code == 200, published.text
    assert published.json()["ota"]["version"] == "0.27.7"
    assert published.json()["previous_ota"]["version"] == "0.27.6"

    check_live = client.get(
        "/api/v1/app/update-check",
        params={"platform": "ios", "native_version": "0.26.1", "native_build": 5, "bundle_version": "0.27.6"},
    )
    assert check_live.status_code == 200
    assert check_live.json()["action"] == "ota_update"
    assert check_live.json()["ota"]["version"] == "0.27.7"

    rolled = client.post("/api/v1/admin/app-release/ota/rollback", headers=headers)
    assert rolled.status_code == 200, rolled.text
    assert rolled.json()["ota"]["version"] == "0.27.6"

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": health_payload,
    "staged_ota_flow": True,
}, ensure_ascii=False))
