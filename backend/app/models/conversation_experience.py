"""Conversation preferences, translations, and recap persistence."""
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint

from app.database import Base


def _utcnow():
    return datetime.now(timezone.utc)


class UserConversationPreference(Base):
    __tablename__ = "user_conversation_preferences"

    openid = Column(String(64), ForeignKey("users.openid"), primary_key=True)
    correction_mode = Column(String(16), nullable=False, default="immersive")
    show_translation_toggle = Column(Boolean, nullable=False, default=True)
    translation_enabled = Column(Boolean, nullable=False, default=False)
    updated_at = Column(DateTime, default=_utcnow, onupdate=_utcnow, nullable=False)


class ConversationTranslation(Base):
    __tablename__ = "conversation_translations"
    __table_args__ = (
        UniqueConstraint("session_id", "source_hash", "target_lang", name="uq_conversation_translation_source"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    session_id = Column(String(36), ForeignKey("conversation_sessions.session_id"), nullable=False, index=True)
    message_id = Column(String(128), nullable=True)
    source_hash = Column(String(64), nullable=False)
    target_lang = Column(String(16), nullable=False, default="zh-CN")
    translated_text = Column(Text, nullable=False)
    model = Column(String(128), nullable=True)
    created_at = Column(DateTime, default=_utcnow, nullable=False)


class ConversationRecap(Base):
    __tablename__ = "conversation_recaps"

    session_id = Column(String(36), ForeignKey("conversation_sessions.session_id"), primary_key=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    status = Column(String(16), nullable=False, default="pending", index=True)
    variant = Column(String(16), nullable=True)
    tier = Column(String(16), nullable=True)
    payload_json = Column(Text, nullable=True)
    payload_version = Column(Integer, nullable=False, default=1)
    prompt_version = Column(String(64), nullable=True)
    transcript_revision = Column(Integer, nullable=False, default=0)
    model = Column(String(128), nullable=True)
    attempts = Column(Integer, nullable=False, default=0)
    next_attempt_at = Column(DateTime, nullable=True, index=True)
    error_code = Column(String(64), nullable=True)
    created_at = Column(DateTime, default=_utcnow, nullable=False)
    updated_at = Column(DateTime, default=_utcnow, onupdate=_utcnow, nullable=False)
    generated_at = Column(DateTime, nullable=True)
