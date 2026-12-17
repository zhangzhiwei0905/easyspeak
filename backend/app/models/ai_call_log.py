"""Persistent log of LLM and image-generation provider calls for admin observability."""
from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, Index, Integer, String, Text

from app.database import Base


class AICallLog(Base):
    __tablename__ = "ai_call_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)
    scene = Column(String(64), nullable=False, default="unknown", index=True)
    provider_id = Column(String(32), nullable=True)
    provider_name = Column(String(80), nullable=False, default="")
    protocol = Column(String(32), nullable=False, default="openai_compatible")
    model = Column(String(120), nullable=False, default="", index=True)
    stream = Column(Boolean, nullable=False, default=False)
    status = Column(String(16), nullable=False, index=True)
    duration_ms = Column(Integer, nullable=False, default=0)
    prompt_text = Column(Text, nullable=False, default="")
    # Strictly None when status == "success"; populated only on failures.
    error_log = Column(Text, nullable=True)

    __table_args__ = (
        Index("ix_ai_call_logs_status_time", "status", "created_at"),
        Index("ix_ai_call_logs_model_time", "model", "created_at"),
        Index("ix_ai_call_logs_scene_time", "scene", "created_at"),
    )
