"""User feedback submissions and admin review state."""
from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Index, Integer, String, Text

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
    image_paths = Column(Text, nullable=True)
    status = Column(String(16), nullable=False, default="pending", index=True)
    reward_seconds = Column(Integer, nullable=False, default=0)
    admin_note = Column(String(240), nullable=True)
    user_unread_count = Column(Integer, nullable=False, default=0)
    admin_unread_count = Column(Integer, nullable=False, default=1)
    last_sender_role = Column(String(16), nullable=False, default="user")
    last_message_at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)

    created_at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)
    reviewed_at = Column(DateTime, nullable=True)

    __table_args__ = (
        Index("ix_user_feedback_status_created", "status", "created_at"),
        Index("ix_user_feedback_openid_created", "openid", "created_at"),
        Index("ix_user_feedback_openid_unread", "openid", "user_unread_count"),
    )


class UserFeedbackMessage(Base):
    __tablename__ = "user_feedback_messages"

    id = Column(Integer, primary_key=True, autoincrement=True)
    feedback_id = Column(
        Integer,
        ForeignKey("user_feedbacks.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    sender_role = Column(String(16), nullable=False)  # 'user' | 'admin'
    content = Column(Text, nullable=False, default="")
    image_paths = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)

    __table_args__ = (
        Index("ix_user_feedback_msg_fid_created", "feedback_id", "created_at"),
    )
