"""Account deletion audit and anonymized/masked churn analytics records."""
from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, Index, Integer, String, Text

from app.database import Base


class AccountDeletionRecord(Base):
    __tablename__ = "account_deletions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    # Deliberately no FK on users.openid so deletion history survives user purge.
    account_hash = Column(String(64), nullable=False, index=True)
    account_type = Column(String(16), nullable=False, default="other")
    account_label = Column(String(100), nullable=False, default="")
    source = Column(String(16), nullable=False, default="self", server_default="self")

    reasons_json = Column(Text, nullable=False, default="[]")
    comment = Column(Text, nullable=True)
    has_feedback = Column(Boolean, nullable=False, default=False, server_default="false")

    register_platform = Column(String(16), nullable=True)
    delete_platform = Column(String(16), nullable=True)
    last_study_platform = Column(String(16), nullable=True)
    difficulty_preference = Column(String(20), nullable=True)
    client_native_version = Column(String(32), nullable=True)
    client_ota_version = Column(String(32), nullable=True)

    user_created_at = Column(DateTime, nullable=True)
    last_active_at = Column(DateTime, nullable=True)
    lifetime_days = Column(Integer, nullable=False, default=0)
    total_study_days = Column(Integer, nullable=False, default=0)
    active_streak_days = Column(Integer, nullable=False, default=0)
    checkin_days = Column(Integer, nullable=False, default=0)
    learned_items = Column(Integer, nullable=False, default=0)
    learn_sessions = Column(Integer, nullable=False, default=0)
    learn_seconds = Column(Integer, nullable=False, default=0)
    quiz_answers = Column(Integer, nullable=False, default=0)
    review_count = Column(Integer, nullable=False, default=0)
    speaking_attempts = Column(Integer, nullable=False, default=0)
    conversation_sessions = Column(Integer, nullable=False, default=0)
    conversation_seconds = Column(Integer, nullable=False, default=0)
    remaining_quota_seconds = Column(Integer, nullable=False, default=0)
    camp_enrolled = Column(Boolean, nullable=False, default=False)

    deleted_at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)

    __table_args__ = (
        Index("ix_account_deletions_has_feedback_deleted", "has_feedback", "deleted_at"),
        Index("ix_account_deletions_platform_deleted", "register_platform", "deleted_at"),
    )
