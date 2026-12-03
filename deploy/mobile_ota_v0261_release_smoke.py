"""Isolated smoke check for v0.26.1 self-hosted mobile OTA & native update-check endpoints."""

import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"
os.environ["SMTP_HOST"] = ""
os.environ["SMTP_USER"] = ""
os.environ["SMTP_PASSWORD"] = ""
os.environ["OTP_DEV_ALLOW"] = "true"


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

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.routers import app_release

settings = get_settings()
settings.SMTP_HOST = ""
settings.SMTP_USER = ""
settings.SMTP_PASSWORD = ""
settings.OTP_DEV_ALLOW = True

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
sessions = sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
Base.metadata.create_all(engine)

app = FastAPI()
app.include_router(app_release.router, prefix="/api/v1/app")
app.include_router(app_release.admin_router, prefix="/api/v1/admin")


def override_db():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = override_db

headers = {"X-API-Key": settings.ADMIN_API_KEY}
valid_sha = "a" * 64

with TestClient(app) as client:
    empty_res = client.get(
        "/api/v1/app/update-check",
        params={"platform": "ios", "native_version": "0.26.1", "native_build": 4},
    )
    if empty_res.status_code != 200 or empty_res.headers.get("cache-control") != "no-store":
        raise RuntimeError(f"Unexpected empty update-check headers/status: {empty_res.status_code} {empty_res.headers}")
    if empty_res.json().get("action") != "none":
        raise RuntimeError(f"Expected none when unconfigured: {empty_res.json()}")

    put_res = client.put(
        "/api/v1/admin/app-release",
        headers=headers,
        json={
            "ota": {
                "version": "0.26.2",
                "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.26.2.zip",
                "sha256": valid_sha,
                "min_native_version": "0.26.0",
                "min_native_build": 4,
            },
            "ios": {
                "latest_version": "0.26.1",
                "latest_build": 4,
                "min_version": "0.26.0",
                "min_build": 4,
                "url": "https://testflight.apple.com/join/smoke",
                "force_update": False,
            },
        },
    )
    if put_res.status_code != 200:
        raise RuntimeError(f"Admin PUT /app-release failed: {put_res.status_code} {put_res.text}")

    ota_res = client.get(
        "/api/v1/app/update-check",
        params={"platform": "ios", "native_version": "0.26.1", "native_build": 4},
    ).json()
    if ota_res.get("action") != "ota_update" or ota_res.get("ota", {}).get("sha256") != valid_sha:
        raise RuntimeError(f"Expected ota_update: {ota_res}")

    cur_res = client.get(
        "/api/v1/app/update-check",
        params={"platform": "ios", "native_version": "0.26.1", "native_build": 4, "bundle_version": "0.26.2"},
    ).json()
    if cur_res.get("action") != "none":
        raise RuntimeError(f"Expected none when already on bundle_version: {cur_res}")

    old_res = client.get(
        "/api/v1/app/update-check",
        params={"platform": "ios", "native_version": "0.22.1", "native_build": 3},
    ).json()
    if old_res.get("action") != "native_update" or not old_res.get("mandatory") or old_res.get("ota") is not None:
        raise RuntimeError(f"Expected mandatory native_update for build 3: {old_res}")

print(json.dumps({"status": "ok", "version": settings.APP_VERSION}))
