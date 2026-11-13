"""No-network Fish schema, configuration and transcript release smoke."""

import json
import os
import socket
from types import SimpleNamespace


if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Fish Audio smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in Fish Audio smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from sqlalchemy import create_engine, inspect, text

import app.models  # noqa: F401
from app.database import Base
from app.utils.conversation_provider import fish_audio_ready
from app.utils.conversation_schema import ensure_conversation_schema
from app.utils.fish_audio import _validate_token, normalized_transcript


engine = create_engine("sqlite://")
Base.metadata.create_all(engine)
ensure_conversation_schema(engine)
ensure_conversation_schema(engine)
columns = {column["name"] for column in inspect(engine).get_columns("conversation_sessions")}
assert {
    "transcript_status", "transcript_json", "transcript_synced_at", "transcript_deleted_at",
} <= columns
with engine.begin() as connection:
    indexes = {
        row[1] for row in connection.execute(text("PRAGMA index_list('conversation_sessions')"))
    }
assert "ix_conversation_sessions_owner_history" in indexes

settings = SimpleNamespace(
    FISH_API_KEY="fixture-key",
    FISH_AGENT_ID="fixture-agent",
    FISH_AGENT_API_BASE="https://api.fish.audio",
    FISH_AGENT_ENGINE="live3",
)
assert fish_audio_ready(settings) == "https://api.fish.audio"
settings.FISH_AGENT_ENGINE = "cascade"
try:
    fish_audio_ready(settings)
except ValueError:
    pass
else:
    raise AssertionError("Unsupported Fish engine must fail closed")

token = _validate_token({
    "session_id": "fixture-session",
    "expires_at": "2099-01-01T00:00:00Z",
    "max_duration_seconds": 600,
    "transport": "livekit",
    "livekit_url": "wss://livekit.example.invalid",
    "token": "fixture-short-lived-token",
})
assert token["max_duration_seconds"] == 600
snapshot = normalized_transcript({"items": [
    {"type": "system", "role": "system", "text": "excluded prompt"},
    {"type": "message", "role": "user", "content": " Hello. "},
    {"type": "message", "role": "assistant", "content": "Hi! How are you?"},
    {"type": "tool_call", "role": "assistant", "text": "excluded tool"},
]})
assert [message["role"] for message in snapshot["messages"]] == ["user", "agent"]
assert [message["text"] for message in snapshot["messages"]] == ["Hello.", "Hi! How are you?"]
assert "excluded" not in json.dumps(snapshot)

print(json.dumps({
    "isolated_fish_audio_smoke": "passed",
    "repeatable_schema": True,
    "configuration_fail_closed": True,
    "transcript_filter": True,
    "production_database_touched": False,
    "provider_called": False,
}))
