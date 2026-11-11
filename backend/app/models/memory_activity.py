"""Issued activity content; immutable question manifests belong to the adapter, not the reducer."""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, JSON, String, UniqueConstraint
from app.database import Base


class MemoryActivity(Base):
    __tablename__ = "memory_activities"
    id = Column(Integer, primary_key=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False)
    activity_id = Column(String(128), nullable=False)
    source = Column(String(8), nullable=False)
    manifest = Column(JSON, nullable=False)
    response = Column(JSON, nullable=False)
    opened_at = Column(DateTime(timezone=True), nullable=False)
    __table_args__ = (UniqueConstraint("openid", "activity_id", name="uq_memory_activity_manifest"),)


class MemoryActivityAnswer(Base):
    """First observed raw answer, separate from the immutable issuance manifest."""
    __tablename__ = "memory_activity_answers"
    id = Column(Integer, primary_key=True)
    activity_pk = Column(Integer, ForeignKey("memory_activities.id"), nullable=False)
    check_id = Column(String(160), nullable=False)
    payload = Column(JSON, nullable=False)
    __table_args__ = (UniqueConstraint("activity_pk", "check_id", name="uq_memory_first_answer"),)
