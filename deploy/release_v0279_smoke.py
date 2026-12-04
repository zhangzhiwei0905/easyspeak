"""Isolated no-network smoke check for v0.27.9 publish-gated release notes, relay origins, and health."""

import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v0279-smoke-admin",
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
from app.config import Settings, get_settings
from app.database import Base, get_db
from app.routers import admin, app_release

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.27.9":
    raise RuntimeError(f"Expected APP_VERSION=0.27.9, got {settings.APP_VERSION}")
default_origins = Settings(DATABASE_URL="sqlite://").CONVERSATION_ALLOWED_ORIGINS
for required_origin in ("capacitor://localhost", "https://localhost"):
    if required_origin not in default_origins:
        raise RuntimeError(f"Missing Capacitor default origin {required_origin!r}")
admin.settings = settings

with TestClient(app_main.app) as health_client:
    resp = health_client.get("/api/v1/health")
    if resp.status_code != 200:
        raise RuntimeError(f"Health endpoint failed: {resp.status_code} {resp.text}")
    health_payload = resp.json()
    if health_payload != {"status": "ok", "version": "0.27.9"}:
        raise RuntimeError(f"Unexpected health payload: {health_payload}")

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
sessions = sessionmaker(bind=engine, autoflush=False)
Base.metadata.create_all(engine)

smoke_app = FastAPI()
smoke_app.include_router(app_release.router, prefix="/api/v1/app")
smoke_app.include_router(app_release.admin_router, prefix="/api/v1/admin")


def database():
    with sessions() as db:
        yield db


smoke_app.dependency_overrides[get_db] = database

with TestClient(smoke_app) as client:
    headers = {"X-API-Key": "v0279-smoke-admin"}

    staged_0277 = client.put(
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
                "min_native_version": "0.26.1",
                "min_native_build": 4,
                "notes": "draft notes",
                "mandatory": False,
            },
        },
    )
    assert staged_0277.status_code == 200, staged_0277.text

    hidden = client.get("/api/v1/app/release-notes")
    assert hidden.status_code == 200, hidden.text
    assert hidden.json() == {"min_version": "0.27.7", "current_version": "0.27.6", "items": []}

    pub_0277 = client.post(
        "/api/v1/admin/app-release/ota/publish",
        headers=headers,
        json={"notes": "- 0.27.7 公开说明"},
    )
    assert pub_0277.status_code == 200, pub_0277.text

    staged_0279 = client.put(
        "/api/v1/admin/app-release",
        headers=headers,
        json={
            "ota": pub_0277.json()["ota"],
            "pending_ota": {
                "version": "0.27.9",
                "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.9.zip",
                "sha256": "c" * 64,
                "min_native_version": "0.26.1",
                "min_native_build": 4,
                "notes": "",
                "mandatory": False,
            },
        },
    )
    assert staged_0279.status_code == 200, staged_0279.text
    during_draft = client.get("/api/v1/app/release-notes").json()
    assert during_draft["current_version"] == "0.27.7"
    assert [item["version"] for item in during_draft["items"]] == ["0.27.7"]

    pub_0279 = client.post(
        "/api/v1/admin/app-release/ota/publish",
        headers=headers,
        json={"notes": "- 修复 iOS 实时对话麦克风建连失败", "mandatory": False},
    )
    assert pub_0279.status_code == 200, pub_0279.text
    notes_0279 = client.get("/api/v1/app/release-notes").json()
    assert notes_0279["current_version"] == "0.27.9"
    assert [item["version"] for item in notes_0279["items"]] == ["0.27.9", "0.27.7"]

    rolled = client.post("/api/v1/admin/app-release/ota/rollback", headers=headers)
    assert rolled.status_code == 200, rolled.text
    notes_rolled = client.get("/api/v1/app/release-notes").json()
    assert notes_rolled["current_version"] == "0.27.7"
    assert [item["version"] for item in notes_rolled["items"]] == ["0.27.7"]

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": health_payload,
    "gated_release_flow": True,
}, ensure_ascii=False))
