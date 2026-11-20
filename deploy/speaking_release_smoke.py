"""No-network smoke of the reviewed speaking category question bank."""

import json
import os
import socket
import time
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
from app.categories import CATEGORY_LABELS
from app.database import Base, get_db
from app.models.memory import MemoryState
from app.models.speaking import (
    SpeakingGenerationJob,
    SpeakingPrompt,
    SpeakingScene,
    SpeakingSession,
)
from app.models.user import User, UserProgress
from app.routers import admin_speaking, speaking
from app.routers.admin import verify_admin
from app.routers.auth import get_current_user
from app.schemas.speaking import (
    EvaluationPayload,
    SpeakingGenerationPayload,
)
from app.utils import speaking_gen_jobs
from app.utils.provider import set_setting
from app.utils.speaking_audio import TranscriptResult
from app.utils.speaking_evaluator import feedback_from_payload
from app.utils.speaking_seed import ensure_speaking_schema
from app.utils.speaking_text import REQUIRED_QUESTIONS, ROUND_SIZE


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

expected_tables = {
    "speaking_scenes",
    "speaking_prompts",
    "speaking_sessions",
    "speaking_attempts",
    "speaking_generation_jobs",
}
if not expected_tables.issubset(set(inspect(engine).get_table_names())):
    raise RuntimeError("Speaking schema is incomplete")

with sessions() as db:
    db.add_all([
        User(openid="speaking-owner"),
        User(openid="speaking-other"),
    ])
    set_setting(db, "ai.base_url", "https://text.example/v1")
    set_setting(db, "ai.api_key", "isolated-text-key")
    set_setting(db, "ai.model", "deepseek-smoke")
    life = db.query(SpeakingScene).filter(SpeakingScene.slug == "life").one()
    life_id = life.id
    for sequence in range(1, REQUIRED_QUESTIONS + 1):
        db.add(SpeakingPrompt(
            scene_id=life_id,
            sequence=sequence,
            chinese_text=f"生活场景日常练习第 {sequence} 句",
            communicative_intent="用自然英文完成日常表达",
            reference_answers_json=[
                f"Here is a natural everyday expression number {sequence}.",
            ],
            key_language_json=["everyday expression"],
            status="published",
            source="ai",
            difficulty=("basic", "intermediate", "advanced")[(sequence - 1) % 3],
            subscene_tags_json=[f"子场景{sequence % 4}"],
            register="neutral",
            normalized_chinese=f"生活场景日常练习第{sequence}句",
            version=1,
        ))
    db.commit()

app = FastAPI()
app.include_router(speaking.router, prefix="/api/v1/speaking")
app.include_router(admin_speaking.router, prefix="/api/v1/admin")


def database():
    with sessions() as db:
        yield db


app.dependency_overrides[get_db] = database
app.dependency_overrides[get_current_user] = lambda: User(openid="speaking-owner")
app.dependency_overrides[verify_admin] = lambda: "smoke-admin"

payload = EvaluationPayload.model_validate({
    "dimension_scores": {
        "semantic_accuracy": 27,
        "grammar": 22,
        "expression_flow": 18,
        "naturalness": 13,
        "context_fit": 9,
    },
    "corrected_translation": "Does three tomorrow afternoon work for you?",
    "most_natural_version": "Would three tomorrow afternoon work for you?",
    "alternative_versions": ["Are you free at three tomorrow afternoon?"],
    "diagnoses": [{
        "original": "Could three tomorrow afternoon work for you?",
        "issue_type": "modal_verb",
        "problem_zh": "这里用 would 询问意愿更自然，could 更偏向能力或可能性。",
        "contrast": {
            "correct_option": "would",
            "user_option": "could",
            "difference_zh": "would 适合礼貌询问意愿；could 常用于能力或可能性。",
            "correct_example": "Would three tomorrow afternoon work for you?",
            "user_example": "Could you work tomorrow afternoon?",
        },
    }],
    "overall_comment_zh": "语义正确，换成 would 会更像自然口语。",
    "retry_focus": "对比 would 和 could 在礼貌询问中的用法。",
})
transcript = TranscriptResult(
    text="Could three tomorrow afternoon work for you?",
    language_code="en",
    language_probability=0.99,
    audio_duration_seconds=1.2,
)

generated = SpeakingGenerationPayload.model_validate({
    "questions": [
        {
            "chinese_text": f"职场会议沟通第 {sequence} 句",
            "communicative_intent": "用自然英文完成职场日常沟通",
            "reference_answers": [
                f"Could you share the meeting note number {sequence}?",
            ],
            "key_language": ["meeting note"],
            "difficulty": ("basic", "intermediate", "advanced")[(sequence - 1) % 3],
            "subscene_tags": [f"会议{sequence % 4}"],
            "register": "polite",
        }
        for sequence in range(1, 21)
    ],
})

with TestClient(app) as client:
    def generate_and_wait(category_key: str, focus: str) -> dict:
        with patch.object(speaking_gen_jobs, "SessionLocal", sessions), patch.object(
            speaking_gen_jobs,
            "_generate_questions",
            AsyncMock(return_value=(generated, "deepseek-smoke")),
        ):
            generation = client.post(
                f"/api/v1/admin/speaking/categories/{category_key}/generate",
                json={"focus": focus},
            )
            assert generation.status_code == 200, generation.text
            started_job = generation.json()["job"]
            assert 8 <= started_job["progress"] <= 20, started_job
            job_id = started_job["id"]
            current_job = None
            for _ in range(100):
                status = client.get(f"/api/v1/admin/speaking/generate/jobs/{job_id}")
                assert status.status_code == 200, status.text
                current_job = status.json()
                if current_job["status"] != "running":
                    break
                time.sleep(0.05)
        assert current_job is not None and current_job["status"] == "done", current_job
        assert current_job["progress"] == 100, current_job
        assert current_job["result"]["candidate_count"] == 20
        return current_job

    categories = client.get("/api/v1/speaking/categories")
    assert categories.status_code == 200, categories.text
    assert "no-store" in categories.headers["cache-control"]
    category_items = categories.json()["categories"]
    assert len(category_items) == 10
    assert {item["key"] for item in category_items} == set(CATEGORY_LABELS)
    by_key = {item["key"]: item for item in category_items}
    assert by_key["life"]["status"] == "available"
    assert by_key["work"]["status"] == "preparing"

    started = client.post(
        "/api/v1/speaking/sessions",
        json={"category_key": "life"},
    )
    assert started.status_code == 200, started.text
    session = started.json()
    assert session["category"]["key"] == "life"
    assert session["total_sequences"] == ROUND_SIZE

    selected_prompt_id = session["prompt"]["prompt_id"]
    selected_text = session["prompt"]["chinese_text"]
    with sessions() as db:
        selected = db.get(SpeakingPrompt, selected_prompt_id)
        selected.chinese_text = "管理员修改后的新题面"
        selected.status = "disabled"
        db.commit()
    frozen = client.get(f"/api/v1/speaking/sessions/{session['session_id']}")
    assert frozen.status_code == 200, frozen.text
    assert frozen.json()["prompt"]["chinese_text"] == selected_text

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
    attempt_body = attempt.json()
    assert attempt_body["feedback"]["score"] == 89
    assert attempt_body["evaluator"] == {
        "model": "deepseek-smoke",
        "is_deepseek": True,
    }
    stt.assert_awaited_once()
    llm.assert_awaited_once()

    with patch.object(
        speaking.speaking_audio,
        "synthesize_speech",
        AsyncMock(return_value=b"ID3" + b"\x00" * 700),
    ) as tts:
        playback = client.post(
            f"/api/v1/speaking/attempts/{attempt_body['attempt_id']}/playback",
            json={"variant": "natural"},
        )
    assert playback.status_code == 200
    assert playback.headers["content-type"].startswith("audio/mpeg")
    tts.assert_awaited_once()

    admin_categories = client.get("/api/v1/admin/speaking/categories")
    assert admin_categories.status_code == 200, admin_categories.text
    assert len(admin_categories.json()["categories"]) == 10

    generate_and_wait("work", "会议沟通")

    pending = client.get(
        "/api/v1/admin/speaking/questions",
        params={"category": "work", "status": "pending", "size": 50},
    )
    assert pending.status_code == 200, pending.text
    pending_items = pending.json()["items"]
    assert len(pending_items) == 20
    still_preparing = client.get("/api/v1/speaking/categories")
    still_preparing_by_key = {
        item["key"]: item for item in still_preparing.json()["categories"]
    }
    assert still_preparing_by_key["work"]["status"] == "preparing"

    with sessions() as db:
        published_life_id = db.query(SpeakingPrompt.id).filter(
            SpeakingPrompt.scene_id == life_id,
            SpeakingPrompt.status == "published",
        ).limit(1).scalar()
    mixed_batch = client.post(
        "/api/v1/admin/speaking/questions/batch-review",
        json={
            "ids": [pending_items[0]["id"], published_life_id],
            "action": "publish",
        },
    )
    assert mixed_batch.status_code == 409, mixed_batch.text
    with sessions() as db:
        assert db.get(SpeakingPrompt, pending_items[0]["id"]).status == "pending"

    batch_published = client.post(
        "/api/v1/admin/speaking/questions/batch-review",
        json={
            "ids": [item["id"] for item in pending_items],
            "action": "publish",
        },
    )
    assert batch_published.status_code == 200, batch_published.text
    assert batch_published.json()["updated_count"] == 20

    ready = client.get("/api/v1/speaking/categories")
    ready_by_key = {item["key"]: item for item in ready.json()["categories"]}
    assert ready_by_key["work"]["status"] == "available"
    work_session = client.post(
        "/api/v1/speaking/sessions",
        json={"category_key": "work"},
    )
    assert work_session.status_code == 200, work_session.text
    assert work_session.json()["category"]["key"] == "work"

    generate_and_wait("entertainment", "周末娱乐")
    entertainment_pending = client.get(
        "/api/v1/admin/speaking/questions",
        params={"category": "entertainment", "status": "pending", "size": 50},
    )
    assert entertainment_pending.status_code == 200, entertainment_pending.text
    entertainment_items = entertainment_pending.json()["items"]
    assert len(entertainment_items) == 20
    batch_rejected = client.post(
        "/api/v1/admin/speaking/questions/batch-review",
        json={
            "ids": [item["id"] for item in entertainment_items],
            "action": "reject",
            "reason": "这批表达不够贴近日常口语，请统一重写。",
        },
    )
    assert batch_rejected.status_code == 200, batch_rejected.text
    assert batch_rejected.json()["updated_count"] == 20
    with sessions() as db:
        rejected = db.query(SpeakingPrompt).filter(
            SpeakingPrompt.id.in_([item["id"] for item in entertainment_items]),
        ).all()
        assert all(item.status == "rejected" for item in rejected)
        assert all(
            item.rejection_reason == "这批表达不够贴近日常口语，请统一重写。"
            for item in rejected
        )

    app.dependency_overrides[get_current_user] = lambda: User(openid="speaking-other")
    assert client.get(
        f"/api/v1/speaking/sessions/{session['session_id']}",
    ).status_code == 404

with sessions() as db:
    assert db.query(SpeakingScene).count() == 10
    assert db.query(SpeakingScene).filter(
        SpeakingScene.slug == "hotel-check-in",
    ).count() == 0
    assert db.query(SpeakingSession).count() == 2
    assert db.query(SpeakingGenerationJob).count() == 2
    assert db.query(MemoryState).count() == 0
    assert db.query(UserProgress).count() == 0
    audio_columns = {
        column["name"]
        for column in inspect(engine).get_columns("speaking_attempts")
        if "audio" in column["name"]
    }
    assert audio_columns == {"audio_duration_seconds"}

print(json.dumps({
    "isolated_speaking_category_smoke": "passed",
    "canonical_categories": 10,
    "generated_pending_candidates": 20,
    "batch_review_passed": True,
    "generation_progress_passed": True,
    "provider_called": False,
    "production_database_touched": False,
    "original_audio_persisted": False,
    "unified_memory_written": False,
}))
