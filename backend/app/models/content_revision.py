"""Durable generation history and independently reviewed lesson revisions."""
from datetime import datetime, timezone

from sqlalchemy import Column, Date, DateTime, Integer, String, Text, UniqueConstraint
from app.database import Base


class ContentRevision(Base):
    __tablename__ = "content_revisions"

    id = Column(String(32), primary_key=True)
    target_date = Column(Date, nullable=False, index=True)
    difficulty = Column(String(20), nullable=False, default="intermediate", server_default="intermediate", index=True)
    cefr_level = Column(String(16), nullable=False, default="B1-B2", server_default="B1-B2")
    payload_json = Column(Text, nullable=False)
    base_hash = Column(String(64), nullable=False)
    status = Column(String(20), nullable=False, default="pending", index=True)
    scheduled_date = Column(Date, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    reviewed_at = Column(DateTime(timezone=True))
    released_at = Column(DateTime(timezone=True))
    rejection_reason = Column(Text)
    content_id = Column(Integer)
    image_path = Column(String(255), nullable=True)

    __table_args__ = (
        UniqueConstraint("scheduled_date", "difficulty", name="uq_revision_scheduled_date_difficulty"),
    )


class GenerationJob(Base):
    __tablename__ = "generation_jobs"

    id = Column(String(32), primary_key=True)
    revision_id = Column(String(32), nullable=True, index=True)
    started_at = Column(DateTime(timezone=True), nullable=False, index=True)
    snapshot_json = Column(Text, nullable=False)


class ContentRevisionAudit(Base):
    """Cross-model blind audit report and optional pre-replacement snapshot."""
    __tablename__ = "content_revision_audits"

    id = Column(String(32), primary_key=True)
    revision_id = Column(String(32), nullable=False, index=True)
    auditor_model = Column(String(120), nullable=False)
    generator_model = Column(String(120), nullable=True)
    verdict = Column(String(20), nullable=False, index=True)  # pass | revised | flag | reverted
    overall_score = Column(Integer, nullable=False)
    post_revision_score = Column(Integer, nullable=True)
    dimension_scores_json = Column(Text, nullable=False)
    summary = Column(Text, nullable=False)
    cross_tier_note = Column(Text, nullable=True)
    replaced_phrase_count = Column(Integer, nullable=False, default=0)
    replaced_word_count = Column(Integer, nullable=False, default=0)
    report_json = Column(Text, nullable=False)
    payload_before_json = Column(Text, nullable=True)
    payload_hash_before = Column(String(64), nullable=False)
    payload_hash_after = Column(String(64), nullable=False)
    run_id = Column(String(64), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), index=True)
