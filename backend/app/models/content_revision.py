"""Durable generation history and independently reviewed lesson revisions."""
from datetime import datetime, timezone

from sqlalchemy import Column, Date, DateTime, Integer, String, Text
from app.database import Base


class ContentRevision(Base):
    __tablename__ = "content_revisions"

    id = Column(String(32), primary_key=True)
    target_date = Column(Date, nullable=False, index=True)
    payload_json = Column(Text, nullable=False)
    base_hash = Column(String(64), nullable=False)
    status = Column(String(20), nullable=False, default="pending", index=True)
    scheduled_date = Column(Date, nullable=True, unique=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    reviewed_at = Column(DateTime(timezone=True))
    released_at = Column(DateTime(timezone=True))
    rejection_reason = Column(Text)
    content_id = Column(Integer)
    image_path = Column(String(255), nullable=True)


class GenerationJob(Base):
    __tablename__ = "generation_jobs"

    id = Column(String(32), primary_key=True)
    revision_id = Column(String(32), nullable=True, index=True)
    started_at = Column(DateTime(timezone=True), nullable=False, index=True)
    snapshot_json = Column(Text, nullable=False)
