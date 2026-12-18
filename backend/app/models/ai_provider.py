"""Database model for admin-configured multi-protocol AI model providers."""
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, Float, String, Text

from app.database import Base


class AIProvider(Base):
    __tablename__ = "ai_providers"

    id = Column(String(36), primary_key=True)
    name = Column(String(80), nullable=False)
    protocol = Column(String(32), nullable=False, default="openai_compatible")
    base_url = Column(String(500), nullable=False)
    api_key = Column(Text, nullable=False, default="")
    models_json = Column(Text, nullable=False, default="[]")
    default_model = Column(String(120), nullable=False, default="")
    temperature = Column(Float, nullable=False, default=0.8)
    thinking_enabled = Column(Boolean, nullable=False, default=True, server_default="true")
    enabled = Column(Boolean, nullable=False, default=True)
    is_default = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )
