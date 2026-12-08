"""Additive unified-memory authority; legacy activity/history tables remain intact."""
from sqlalchemy import (
    Boolean, CheckConstraint, Column, Date, DateTime, ForeignKey, Integer,
    JSON, String, UniqueConstraint,
)
from app.database import Base


class MemoryState(Base):
    __tablename__ = "memory_states"
    id = Column(Integer, primary_key=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    item_type = Column(String(8), nullable=False)
    item_id = Column(Integer, nullable=False)
    # Matching FKs enforce polymorphic identity even outside the service.
    word_id = Column(Integer, ForeignKey("words.id"))
    phrase_id = Column(Integer, ForeignKey("phrases.id"))
    step = Column(Integer, nullable=False)
    due_on = Column(Date, nullable=False, index=True)
    review_excluded = Column(Boolean, nullable=False, default=False, server_default="false")
    pending_error = Column(Boolean, nullable=False, default=False)
    legacy_pending = Column(Boolean, nullable=False, default=False)
    acquired_on = Column(Date, nullable=False)
    acquired_at = Column(DateTime(timezone=True), nullable=False)
    last_failure_on = Column(Date)
    last_failure_version = Column(Integer, nullable=False, default=0)
    last_promotion_on = Column(Date)
    checked_on = Column(Date)
    passed_on = Column(Date)
    checked_at = Column(DateTime(timezone=True))
    version = Column(Integer, nullable=False, default=1)
    policy_version = Column(String(32), nullable=False, default="ladder-v1")
    origin = Column(String(32), nullable=False, default="activity")
    migration_version = Column(String(32))
    legacy_audit = Column(JSON)
    __table_args__ = (
        UniqueConstraint("openid", "item_type", "item_id", name="uq_memory_identity"),
        CheckConstraint("step BETWEEN 0 AND 4", name="ck_memory_step"),
        CheckConstraint("version >= 1", name="ck_memory_version"),
        CheckConstraint(
            "(item_type = 'word' AND word_id IS NOT NULL AND word_id = item_id AND phrase_id IS NULL) OR "
            "(item_type = 'phrase' AND phrase_id IS NOT NULL AND phrase_id = item_id AND word_id IS NULL)",
            name="ck_memory_typed_reference",
        ),
    )


class MemoryAssessment(Base):
    """One immutable server-issued item context per stable activity."""
    __tablename__ = "memory_assessments"
    id = Column(Integer, primary_key=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False)
    activity_id = Column(String(128), nullable=False)
    item_type = Column(String(8), nullable=False)
    item_id = Column(Integer, nullable=False)
    source = Column(String(8), nullable=False)
    required_checks = Column(JSON, nullable=False)
    opened_at = Column(DateTime(timezone=True), nullable=False)
    opened_on = Column(Date, nullable=False)
    base_version = Column(Integer, nullable=False)
    base_due_on = Column(Date)
    __table_args__ = (
        UniqueConstraint("openid", "activity_id", "item_type", "item_id", name="uq_memory_assessment"),
        CheckConstraint("item_type IN ('word', 'phrase') AND item_id > 0", name="ck_assessment_item"),
        CheckConstraint("source IN ('learn', 'quiz', 'review')", name="ck_assessment_source"),
    )


class MemoryEvent(Base):
    """A sealed immutable per-item outcome receipt, not a mutable answer log."""
    __tablename__ = "memory_events"
    id = Column(Integer, primary_key=True)
    assessment_id = Column(Integer, ForeignKey("memory_assessments.id"), nullable=False, unique=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False)
    activity_id = Column(String(128), nullable=False)
    item_type = Column(String(8), nullable=False)
    item_id = Column(Integer, nullable=False)
    source = Column(String(8), nullable=False)
    fingerprint = Column(String(64), nullable=False)
    evidence = Column(JSON, nullable=False)
    accepted_at = Column(DateTime(timezone=True), nullable=False)
    accepted_on = Column(Date, nullable=False)
    result = Column(JSON, nullable=False)
    __table_args__ = (UniqueConstraint("openid", "activity_id", "item_type", "item_id", name="uq_memory_receipt"),)


class MemoryActivityReceipt(Base):
    """Deduplicates attached final history writes, independently of early failures."""
    __tablename__ = "memory_activity_receipts"
    id = Column(Integer, primary_key=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False)
    activity_id = Column(String(128), nullable=False)
    source = Column(String(8), nullable=False)
    part = Column(String(32), nullable=False)
    fingerprint = Column(String(64), nullable=False)
    accepted_at = Column(DateTime(timezone=True), nullable=False)
    __table_args__ = (UniqueConstraint("openid", "activity_id", "source", "part", name="uq_memory_activity_receipt"),)


class MemoryMigration(Base):
    __tablename__ = "memory_migrations"
    version = Column(String(32), primary_key=True)
    checkpoint_on = Column(Date, nullable=False)
    completed = Column(Boolean, nullable=False, default=False)
    report = Column(JSON)


class MemoryPolicy(Base):
    __tablename__ = "memory_policy"
    id = Column(Integer, primary_key=True)
    mode = Column(String(8), nullable=False, default="disabled")
    __table_args__ = (
        CheckConstraint("id = 1", name="ck_memory_policy_singleton"),
        CheckConstraint("mode IN ('disabled', 'active', 'frozen')", name="ck_memory_policy_mode"),
    )
