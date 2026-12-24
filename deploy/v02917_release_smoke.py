"""Isolated no-network smoke check for v0.29.17 version bump."""

import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02917-smoke-admin",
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

from app.config import get_settings

get_settings.cache_clear()
settings = get_settings()
assert settings.APP_VERSION == "0.29.17", f"Expected APP_VERSION=0.29.17, got {settings.APP_VERSION}"
print("SMOKE_OK v0.29.17")
