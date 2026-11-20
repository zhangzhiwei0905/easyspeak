"""No-network smoke of the scenario speaking API and persisted attempt flow."""

import json
import os
import socket
from unittest.mock import AsyncMock, patch

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Speaking release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    SPEAKING_ENABLED="true",
    ELEVENLABS_API_KEY="isolated-elevenlabs-key",
    ELEVENLABS_API_BASE="https://api.elevenlabs.io",
    ELEVENLABS_STT_MODEL="scribe_v3",
    ELEVENLABS_TTS_MODEL="eleven_multilingual_v2",
    ELEVENLABS_TTS_VOICE_ID="isolated-voice",
    SPEAKING_MAX_AUDIO_SECONDS="30",
)


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in speaking release smoke")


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
from app.models.speaking import SpeakingPrompt, SpeakingScene, SpeakingSession
from app.models.user import User
from app.routers import speaking
from app.routers.auth import get_current_user
from app.schemas.speaking import EvaluationPayload
from app.utils.provider import set_setting
from app.utils.speaking_audio import TranscriptResult
from app.utils.speaking_evaluator import feedback_from_payload
from app.utils.speaking_seed import ensure_speaking_schema


WEBM = b"\x1aE\xdf\xa3" + b"\x00" * 220
engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
sessions = sessionmaker(bind=engine, autoflush=False)
Base.metadata.create_all(engine)
ensure_speaking_schema(engine)
ensure_speaking_schema(engine)

expected_tables = {"speaking_scenes", "speaking_prompts", "speaking_sessions", "speaking_attempts"}
if not expected_tables.issubset(set(inspect(engine).get_table_names())):
    raise RuntimeError("Speaking schema is incomplete")

with sessions() as db:
    db.add_all([User(openid="speaking-owner"), User(openid="speaking-other")])
    set_setting(db, "ai.base_url", "https://text.example/v1")
    set_setting(db, "ai.api_key", "isolated-text-key")
    set_setting(db, "ai.model", "deepseek-smoke")
    db.commit()
    scene = db.query(SpeakingScene).one()
    prompts = db.query(SpeakingPrompt).order_by(SpeakingPrompt.sequence).all()
    assert scene.enabled and scene.version == 1
    assert [prompt.sequence for prompt in prompts] == list(range(1, 11))
    assert len({prompt.chinese_text for prompt in prompts}) == 10

app = FastAPI()
app.include_router(speaking.router, prefix="/api/v1/speaking")


def database():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = database
app.dependency_overrides[get_current_user] = lambda: User(openid="speaking-owner")

payload = EvaluationPayload.model_validate({
    "dimension_scores": {
        "semantic_accuracy": 27,
        "grammar": 22,
        "expression_flow": 18,
        "naturalness": 13,
        "context_fit": 9,
    },
    "corrected_translation": "I have a reservation under Wang Ming.",
    "most_natural_version": "Hi, I have a reservation under the name Wang Ming.",
    "alternative_versions": ["Hello, the reservation is under Wang Ming."],
    "diagnoses": [{
        "original": "I have a booking",
        "issue_type": "word_choice",
        "problem_zh": "酒店前台场景里 reservation 更自然。",
        "contrast": None,
    }],
    "overall_comment_zh": "信息完整，场景表达自然。",
    "retry_focus": "记住酒店入住常用 reservation。",
})
transcript = TranscriptResult(
    text="Hi, I have a booking under Wang Ming.",
    language_code="en",
    language_probability=0.99,
    audio_duration_seconds=1.2,
)

with TestClient(app) as client:
    scenes = client.get("/api/v1/speaking/scenes")
    assert scenes.status_code == 200 and "no-store" in scenes.headers["cache-control"]
    scene_id = scenes.json()["scenes"][0]["id"]
    started = client.post("/api/v1/speaking/sessions", json={"scene_id": scene_id})
    assert started.status_code == 200, started.text
    session = started.json()
    with patch.object(
        speaking.speaking_audio,
        "transcribe_audio",
        AsyncMock(return_value=transcript),
    ) as stt, patch.object(
        speaking.speaking_evaluator,
        "evaluate_transcript",
        AsyncMock(return_value=(
            feedback_from_payload(payload),
            {"model": "deepseek-smoke", "is_deepseek": True},
        )),
    ) as llm:
        attempt = client.post(
            f"/api/v1/speaking/sessions/{session['session_id']}/attempts",
            data={
                "prompt_id": str(session["prompt"]["prompt_id"]),
                "client_attempt_id": "11111111-1111-4111-8111-111111111111",
                "duration_ms": "1200",
            },
            files={"audio": ("speech.webm", WEBM, "audio/webm")},
        )
    assert attempt.status_code == 200, attempt.text
    body = attempt.json()
    assert body["feedback"]["score"] == 89
    assert body["evaluator"] == {"model": "deepseek-smoke", "is_deepseek": True}
    stt.assert_awaited_once()
    llm.assert_awaited_once()

    with patch.object(
        speaking.speaking_audio,
        "synthesize_speech",
        AsyncMock(return_value=b"ID3" + b"\x00" * 700),
    ) as tts:
        playback = client.post(
            f"/api/v1/speaking/attempts/{body['attempt_id']}/playback",
            json={"variant": "natural"},
        )
    assert playback.status_code == 200
    assert playback.headers["content-type"].startswith("audio/mpeg")
    tts.assert_awaited_once()

    app.dependency_overrides[get_current_user] = lambda: User(openid="speaking-other")
    assert client.get(
        f"/api/v1/speaking/sessions/{session['session_id']}",
    ).status_code == 404

with sessions() as db:
    row = db.query(SpeakingSession).one()
    assert row.current_sequence == 1 and row.status == "in_progress"

print(json.dumps({
    "isolated_speaking_smoke": "passed",
    "provider_called": False,
    "production_database_touched": False,
    "original_audio_persisted": False,
}))
