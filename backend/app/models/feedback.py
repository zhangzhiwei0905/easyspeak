"""User feedback submissions and admin review state."""
from datetime import datetime

from sqlalchemy import Column, DateTime, Index, Integer, String, Text

from app.database import Base


class UserFeedback(Base):
    __tablename__ = "user_feedbacks"

    id = Column(Integer, primary_key=True, autoincrement=True)
    # Deliberately no FK on users so feedback history retains its account snapshot.
    openid = Column(String(64), nullable=False, index=True)
    account_type = Column(String(16), nullable=False, default="other")
    account_label = Column(String(100), nullable=False, default="")
    phone = Column(String(20), nullable=True)

    content = Column(Text, nullable=False)
    status = Column(String(16), nullable=False, default="pending", index=True)
    reward_seconds = Column(Integer, nullable=False, default=0)
    admin_note = Column(String(240), nullable=True)

    created_at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)
    reviewed_at = Column(DateTime, nullable=True)

    __table_args__ = (
        Index("ix_user_feedback_status_created", "status", "created_at"),
        Index("ix_user_feedback_openid_created", "openid", "created_at"),
    )
