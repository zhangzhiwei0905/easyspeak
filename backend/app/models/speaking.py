"""Scenario translation practice tables; no raw audio is persisted."""
import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean, Column, DateTime, Float, ForeignKey, Integer, JSON, String, Text,
    UniqueConstraint,
)

from app.database import Base


def utcnow():
    return datetime.now(timezone.utc)


class SpeakingScene(Base):
    __tablename__ = "speaking_scenes"

    id = Column(Integer, primary_key=True, autoincrement=True)
    slug = Column(String(80), nullable=False, unique=True, index=True)
    title = Column(String(120), nullable=False)
    description = Column(Text, nullable=False)
    setting = Column(String(160), nullable=False)
    user_role = Column(String(120), nullable=False)
    counterpart_role = Column(String(120), nullable=False)
    register = Column(String(80), nullable=False)
    difficulty = Column(String(24), nullable=False, default="basic")
    communicative_goal = Column(Text, nullable=False)
    objectives_json = Column(JSON, nullable=False, default=list)
    version = Column(Integer, nullable=False, default=1)
    enabled = Column(Boolean, nullable=False, default=True, index=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow)


class SpeakingPrompt(Base):
    __tablename__ = "speaking_prompts"

    id = Column(Integer, primary_key=True, autoincrement=True)
    scene_id = Column(Integer, ForeignKey("speaking_scenes.id"), nullable=False, index=True)
    sequence = Column(Integer, nullable=False)
    chinese_text = Column(Text, nullable=False)
    communicative_intent = Column(Text, nullable=False)
    reference_answers_json = Column(JSON, nullable=False, default=list)
    key_language_json = Column(JSON, nullable=False, default=list)
    status = Column(String(24), nullable=False, default="legacy", index=True)
    source = Column(String(24), nullable=False, default="ai")
    source_job_id = Column(String(32), nullable=True, index=True)
    difficulty = Column(String(24), nullable=False, default="basic")
    subscene_tags_json = Column(JSON, nullable=False, default=list)
    register = Column(String(24), nullable=False, default="neutral")
    normalized_chinese = Column(String(320), nullable=True)
    version = Column(Integer, nullable=False, default=1)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    published_at = Column(DateTime(timezone=True), nullable=True)
    rejection_reason = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow)
    __table_args__ = (
        UniqueConstraint("scene_id", "sequence", name="uq_speaking_prompt_sequence"),
    )


class SpeakingSession(Base):
    __tablename__ = "speaking_sessions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    session_id = Column(String(36), nullable=False, unique=True, index=True,
                        default=lambda: str(uuid.uuid4()))
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    scene_id = Column(Integer, ForeignKey("speaking_scenes.id"), nullable=False)
    scene_version = Column(Integer, nullable=False)
    scene_snapshot_json = Column(JSON, nullable=False)
    current_sequence = Column(Integer, nullable=False, default=1)
    status = Column(String(24), nullable=False, default="in_progress", index=True)
    started_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    summary_json = Column(JSON, nullable=True)
    summary_model = Column(String(160), nullable=True)
    summary_status = Column(String(24), nullable=True)
    best_attempt_ids_json = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)


class SpeakingAttempt(Base):
    __tablename__ = "speaking_attempts"

    id = Column(Integer, primary_key=True, autoincrement=True)
    attempt_id = Column(String(36), nullable=False, unique=True, index=True,
                        default=lambda: str(uuid.uuid4()))
    client_attempt_id = Column(String(36), nullable=False)
    status = Column(String(24), nullable=False, default="ready",
                    server_default="ready", index=True)
    session_id = Column(String(36), ForeignKey("speaking_sessions.session_id"),
                        nullable=False, index=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    prompt_id = Column(Integer, ForeignKey("speaking_prompts.id"), nullable=False)
    sequence = Column(Integer, nullable=False, index=True)
    attempt_number = Column(Integer, nullable=False)
    transcript = Column(Text, nullable=False)
    stt_provider = Column(String(32), nullable=False, default="elevenlabs")
    stt_model = Column(String(120), nullable=False)
    stt_language = Column(String(16), nullable=True)
    stt_language_probability = Column(Float, nullable=True)
    audio_duration_seconds = Column(Float, nullable=False)
    evaluator_provider = Column(String(64), nullable=False)
    evaluator_model = Column(String(160), nullable=False)
    evaluator_is_deepseek = Column(Boolean, nullable=False, default=False)
    feedback_json = Column(JSON, nullable=False)
    score = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    __table_args__ = (
        UniqueConstraint("session_id", "client_attempt_id",
                         name="uq_speaking_attempt_idempotency"),
    )


class SpeakingGenerationJob(Base):
    __tablename__ = "speaking_generation_jobs"

    id = Column(String(32), primary_key=True)
    category_id = Column(Integer, ForeignKey("speaking_scenes.id"), nullable=False, index=True)
    focus = Column(Text, nullable=True)
    requested_count = Column(Integer, nullable=False, default=20)
    status = Column(String(24), nullable=False, default="running", index=True)
    model = Column(String(160), nullable=True)
    started_at = Column(DateTime(timezone=True), nullable=False, default=utcnow, index=True)
    finished_at = Column(DateTime(timezone=True), nullable=True)
    duration_ms = Column(Integer, nullable=True)
    snapshot_json = Column(Text, nullable=False)
