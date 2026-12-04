"""Isolated smoke check for v0.27.3 feedback dialogue, images, perf guards, and startup DDL."""

import io
import json
import os
from pathlib import Path
import socket
import tempfile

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

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.main as app_main
import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.models.user import User
from app.routers import auth, feedback
from app.utils import publication

settings = get_settings()
if settings.APP_VERSION != "0.27.3":
    raise RuntimeError(f"Expected APP_VERSION=0.27.3, got {settings.APP_VERSION}")

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
sessions = sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)
Base.metadata.create_all(engine)

orig_engine = app_main.engine
try:
    app_main.engine = engine
    app_main._ensure_feedback_conversation_columns()
    app_main._ensure_performance_indexes()
finally:
    app_main.engine = orig_engine

fb_cols = {c["name"] for c in inspect(engine).get_columns("user_feedbacks")}
for required in ("image_paths", "user_unread_count", "admin_unread_count", "last_sender_role", "last_message_at"):
    if required not in fb_cols:
        raise RuntimeError(f"Missing column on user_feedbacks: {required}")

with sessions() as db:
    db.add(User(openid="smoke-user"))
    db.commit()

app = FastAPI()
app.include_router(feedback.router, prefix="/api/v1/feedback")
app.include_router(feedback.admin_router, prefix="/api/v1/admin")


def override_db():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = override_db

token = auth.create_token("smoke-user")
user_headers = {"Authorization": f"Bearer {token}"}
admin_headers = {"X-API-Key": settings.ADMIN_API_KEY}

png_buf = io.BytesIO()
Image.new("RGB", (64, 64), color=(18, 120, 200)).save(png_buf, format="PNG")
png_bytes = png_buf.getvalue()

orig_root = feedback._feedback_image_root
with tempfile.TemporaryDirectory() as tmpdir:
    feedback._feedback_image_root = lambda: Path(tmpdir).resolve() / "feedback"
    try:
        with TestClient(app) as client:
            up = client.post(
                "/api/v1/feedback/images",
                headers=user_headers,
                files={"file": ("shot.png", png_bytes, "image/png")},
            )
            if up.status_code != 201:
                raise RuntimeError(f"Image upload failed: {up.status_code} {up.text}")
            filename = up.json()["filename"]

            served = client.get(f"/api/v1/feedback/images/{filename}")
            if served.status_code != 200 or not served.content:
                raise RuntimeError(f"Image fetch failed: {served.status_code}")

            created = client.post(
                "/api/v1/feedback",
                headers=user_headers,
                json={"content": "手机端无声问题补充截图", "image_paths": [filename]},
            )
            if created.status_code != 201 or len(created.json()["image_urls"]) != 1:
                raise RuntimeError(f"Feedback create failed: {created.status_code} {created.text}")
            fid = created.json()["id"]

            replied = client.post(
                f"/api/v1/admin/feedback/{fid}/messages",
                headers=admin_headers,
                json={"content": "收到，请确认一下具体机型"},
            )
            if replied.status_code != 201 or replied.json()["user_unread_count"] != 1:
                raise RuntimeError(f"Admin reply failed: {replied.status_code} {replied.text}")

            unread = client.get("/api/v1/feedback/unread", headers=user_headers)
            if unread.status_code != 200 or unread.json()["unread_count"] != 1:
                raise RuntimeError(f"Unread check failed: {unread.status_code} {unread.text}")

            marked = client.post(f"/api/v1/feedback/{fid}/read", headers=user_headers)
            if marked.status_code != 200 or marked.json()["unread_count"] != 0:
                raise RuntimeError(f"Mark read failed: {marked.status_code} {marked.text}")

            followup = client.post(
                f"/api/v1/feedback/{fid}/messages",
                headers=user_headers,
                json={"content": "iPhone 15 iOS 17，静音开关开启关闭都没声音"},
            )
            if followup.status_code != 201 or len(followup.json()["messages"]) != 2:
                raise RuntimeError(f"User follow-up failed: {followup.status_code} {followup.text}")

            accepted = client.post(
                f"/api/v1/admin/feedback/{fid}/accept",
                headers=admin_headers,
                json={"note": "感谢定位，已赠送额度", "reward_minutes": 15},
            )
            if accepted.status_code != 200 or accepted.json()["added_seconds"] != 900:
                raise RuntimeError(f"Accept with custom quota failed: {accepted.status_code} {accepted.text}")
    finally:
        feedback._feedback_image_root = orig_root

if not hasattr(publication, "release_due_content"):
    raise RuntimeError("Missing publication.release_due_content")

print(json.dumps({"status": "ok", "version": settings.APP_VERSION}))
