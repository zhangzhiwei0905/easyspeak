"""No-network smoke of provider policy, both new transcript writers and history."""

import json
import os
import socket
from datetime import timedelta
from uuid import uuid4

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Conversation release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="conversation-smoke-admin",
    ELEVENLABS_API_KEY="isolated-key",
    ELEVENLABS_AGENT_ID="isolated-agent",
    QWEN_REALTIME_API_KEY="isolated-key",
    FISH_API_KEY="isolated-key",
    FISH_AGENT_ID="isolated-agent",
)


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in conversation release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.quota import ConversationSession
from app.models.user import User
from app.routers import admin, conversation
from app.utils.conversation_provider import QWEN_MODEL
from app.utils.conversation_schema import ensure_conversation_schema
from app.utils.conversation_sessions import now
from app.utils.conversation_transcripts import (
    QwenTranscript, _save_qwen_snapshot, apply_elevenlabs_snapshot,
)


engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
sessions = sessionmaker(bind=engine, autoflush=False)
Base.metadata.create_all(engine)
ensure_conversation_schema(engine)
ensure_conversation_schema(engine)
assert "ix_conversation_transcript_due" in {
    idx["name"] for idx in inspect(engine).get_indexes("conversation_sessions")
}

app = FastAPI()
app.include_router(conversation.router, prefix="/api/v1/conversation")
app.include_router(admin.router, prefix="/api/v1/admin")


def database():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = database
with TestClient(app) as client:
    base = "/api/v1/conversation"
    invalid_token = {"Authorization": "Bearer invalid"}
    assert client.get(f"{base}/providers", headers=invalid_token).status_code == 401
    assert client.get(f"{base}/history?view=unified", headers=invalid_token).status_code == 401
    app.dependency_overrides[conversation.get_current_user] = lambda: User(openid="owner")
    admin_path = "/api/v1/admin/conversation/config"
    admin_headers = {"X-API-Key": "conversation-smoke-admin"}
    assert client.put(admin_path, headers=admin_headers, json={"provider": "fish_audio"}).status_code == 200
    discovery = client.get(f"{base}/providers")
    assert discovery.json() == {"default_provider": "fish_audio", "providers": ["fish_audio"], "history_view": "unified"}
    assert "no-store" in discovery.headers["cache-control"]
    denied = client.post(f"{base}/sessions", json={"provider": "qwen"})
    assert denied.status_code == 409 and denied.json()["detail"] == "provider_unavailable"
    policy = {"provider": "fish_audio", "enabled_providers": ["fish_audio", "elevenlabs", "qwen"]}
    assert client.put(admin_path, headers=admin_headers, json=policy).status_code == 200
    assert set(client.get(f"{base}/providers").json()["providers"]) == set(policy["enabled_providers"])

    qwen_id, labs_id = str(uuid4()), str(uuid4())
    ended = now()
    with sessions() as db:
        assert db.query(ConversationSession).count() == 0
        db.add_all([User(openid="owner"), User(openid="other")])
        db.flush()
        db.add_all([
            ConversationSession(openid="owner", provider="qwen", session_id=qwen_id,
                                provider_model=QWEN_MODEL, transcript_status="pending",
                                started_at=ended - timedelta(seconds=15), ended_at=ended,
                                duration_source="relay_clock", relay_active_seconds=15),
            ConversationSession(openid="owner", provider="elevenlabs", session_id=labs_id,
                                conversation_id="isolated-call", provider_session_id="isolated-call",
                                provider_model="isolated-agent", transcript_status="pending"),
        ])
        db.commit()
    qwen = QwenTranscript()
    assert qwen.add_final("user", "turn-a", "Good morning.", None)
    assert qwen.add_final("agent", "turn-b", "How are you?", "response-a")
    _save_qwen_snapshot(sessions, qwen_id, "owner", qwen.snapshot(set(), False), True)
    detail = {"conversation_id": "isolated-call", "agent_id": "isolated-agent", "status": "done",
              "metadata": {"call_duration_secs": 12}, "transcript": [
                  {"role": "user", "message": "Good morning."},
                  {"role": "agent", "message": "How are you?", "producing_llm": "fixture-llm"},
              ]}
    apply_elevenlabs_snapshot(sessions, labs_id, "owner", "isolated-call", "isolated-agent", detail)

    assert client.get(f"{base}/history").json()["total"] == 0  # Legacy Fish-only view.
    entries = client.get(f"{base}/history?view=unified").json()["items"]
    assert {entry["provider"]: entry["model_ids"] for entry in entries} == {
        "qwen": [QWEN_MODEL], "elevenlabs": ["fixture-llm"],
    }
    for sid in (qwen_id, labs_id):
        response = client.get(f"{base}/history/{sid}?view=unified")
        assert response.status_code == 200 and "no-store" in response.headers["cache-control"]
        assert [(row["role"], row["text"]) for row in response.json()["messages"]] == [
            ("user", "Good morning."), ("agent", "How are you?"),
        ]
    labs_path = f"{base}/history/{labs_id}?view=unified"
    app.dependency_overrides[conversation.get_current_user] = lambda: User(openid="other")
    assert client.get(labs_path).status_code == client.delete(labs_path).status_code == 404
    app.dependency_overrides[conversation.get_current_user] = lambda: User(openid="owner")
    assert client.delete(labs_path).json() == {"deleted": True}
    apply_elevenlabs_snapshot(sessions, labs_id, "owner", "isolated-call", "isolated-agent", detail)
    assert client.get(labs_path).status_code == 404
    with sessions() as db:
        row = db.query(ConversationSession).filter_by(session_id=labs_id).one()
        assert row.transcript_status == "deleted" and row.transcript_json is None

print(json.dumps({"isolated_conversation_provider_choice_smoke": "passed", "provider_called": False,
                  "production_database_touched": False}))
