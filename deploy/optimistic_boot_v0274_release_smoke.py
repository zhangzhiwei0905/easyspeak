"""Isolated smoke check for v0.27.4 APP_VERSION and health endpoint."""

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
os.environ["OSS_BUCKET"] = ""


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi.testclient import TestClient

import app.main as app_main
from app.config import get_settings

settings = get_settings()
if settings.APP_VERSION != "0.27.4":
    raise RuntimeError(f"Expected APP_VERSION=0.27.4, got {settings.APP_VERSION}")

with TestClient(app_main.app) as client:
    resp = client.get("/api/v1/health")
    if resp.status_code != 200:
        raise RuntimeError(f"Health endpoint failed: {resp.status_code} {resp.text}")
    payload = resp.json()
    if payload != {"status": "ok", "version": "0.27.4"}:
        raise RuntimeError(f"Unexpected health payload: {payload}")

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": payload,
}, ensure_ascii=False))
