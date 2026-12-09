"""Learning funnel analytics events for admin visibility."""
from datetime import datetime

from sqlalchemy import Column, Date, DateTime, ForeignKey, Index, Integer, String, Text

from app.database import Base


class LearningFunnelEvent(Base):
    __tablename__ = "learning_funnel_events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    event_id = Column(String(64), unique=True, nullable=False)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    event = Column(String(32), nullable=False, index=True)
    business_date = Column(Date, nullable=False, index=True)
    occurred_at = Column(DateTime, nullable=False)
    received_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    attempt_key = Column(String(64), nullable=True)
    content_id = Column(Integer, nullable=True)
    learn_type = Column(String(10), nullable=True)
    phase = Column(String(16), nullable=True)
    item_index = Column(Integer, nullable=True)
    item_total = Column(Integer, nullable=True)
    metadata_json = Column(Text, nullable=True)

    __table_args__ = (
        Index("ix_learning_funnel_events_openid_occurred", "openid", "occurred_at"),
    )
