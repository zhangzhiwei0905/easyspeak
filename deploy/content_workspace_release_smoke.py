"""Network-free behavioral smoke for the active content-review filter."""

from datetime import date
import json
import os
import socket

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool


if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Content workspace smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in content workspace smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

import app.models  # noqa: E402,F401
from app.database import Base, get_db  # noqa: E402
from app.models.content_revision import ContentRevision  # noqa: E402
from app.routers import admin  # noqa: E402


engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
sessions = sessionmaker(bind=engine, autoflush=False)
Base.metadata.create_all(engine)
payload = json.dumps({
    "theme_zh": "隔离验收", "theme_en": "Isolated Smoke", "category": "life",
    "category_zh": "生活", "phrases": [], "words": [],
})
with sessions() as db:
    db.add_all([
        ContentRevision(
            id=f"workspace-{status}", target_date=date(2099, 1, day),
            payload_json=payload, base_hash="isolated", status=status,
        )
        for day, status in enumerate(("pending", "approved", "rejected", "released"), start=1)
    ])
    db.commit()

app = FastAPI()
app.include_router(admin.router, prefix="/api/v1/admin")


def database():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = database
client = TestClient(app)
headers = {"X-API-Key": "change-me-in-production"}
active = client.get("/api/v1/admin/content/revisions?status=active", headers=headers)
assert active.status_code == 200, active.text
assert active.json()["total"] == 2
assert [row["status"] for row in active.json()["items"]] == ["pending", "approved"]
approved = client.get("/api/v1/admin/content/revisions?status=approved", headers=headers)
assert approved.status_code == 200 and approved.json()["total"] == 1
assert approved.json()["items"][0]["status"] == "approved"
assert client.get("/api/v1/admin/content/revisions?status=invalid", headers=headers).status_code == 422

print(json.dumps({
    "isolated_content_workspace_smoke": "passed",
    "active_filter": ["pending", "approved"],
    "exact_filter_preserved": True,
    "invalid_filter_rejected": True,
    "provider_or_production_database_touched": False,
}))
