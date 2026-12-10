"""User model and learning progress."""
from sqlalchemy import Column, Integer, String, Text, Date, Boolean, DateTime, ForeignKey, Index
from sqlalchemy.orm import relationship
from datetime import datetime, timezone
from app.database import Base


class User(Base):
    __tablename__ = "users"

    openid = Column(String(64), primary_key=True)
    email = Column(String(255), unique=True, nullable=True, index=True)
    nickname = Column(String(100))
    avatar_url = Column(Text)
    difficulty_preference = Column(String(20), nullable=True)
    previous_difficulty_preference = Column(String(20), nullable=True)
    difficulty_effective_date = Column(Date, nullable=True)
    onboarding_completed_at = Column(DateTime(timezone=True), nullable=True)
    learning_scenarios = Column(Text, nullable=True)
    survey_version = Column(String(16), nullable=True)
    survey_completed_at = Column(DateTime(timezone=True), nullable=True)
    survey_skipped = Column(Boolean, nullable=True)
    study_streak = Column(Integer, default=0)
    total_study_days = Column(Integer, default=0)
    last_study_date = Column(Date)
    register_platform = Column(String(16), nullable=True)
    last_study_platform = Column(String(16), nullable=True)
    study_platforms = Column(Text, nullable=True)
    reminder_enabled = Column(Boolean, nullable=False, default=False, server_default="false")
    morning_reminder_enabled = Column(Boolean, nullable=False, default=True, server_default="true")
    reminder_time = Column(String(5), nullable=False, default="09:00", server_default="09:00")
    evening_nudge_enabled = Column(Boolean, nullable=False, default=True, server_default="true")
    evening_nudge_time = Column(String(5), nullable=False, default="20:30", server_default="20:30")
    ai_practice_reminder_enabled = Column(Boolean, nullable=False, default=True, server_default="true")
    reminder_prompted_at = Column(DateTime(timezone=True), nullable=True)
    reminder_permission = Column(String(16), nullable=True)
    last_client_platform = Column(String(16), nullable=True)
    client_native_platform = Column(String(16), nullable=True)
    client_native_version = Column(String(32), nullable=True)
    client_native_build = Column(Integer, nullable=True)
    client_ota_version = Column(String(32), nullable=True)
    client_web_version = Column(String(32), nullable=True)
    client_version_updated_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    progress_records = relationship("UserProgress", back_populates="user")
    quiz_records = relationship("QuizRecord", back_populates="user")
    learn_sessions = relationship("LearnSession", back_populates="user")

    def __repr__(self):
        return f"<User {self.openid}>"


class UserProgress(Base):
    __tablename__ = "user_progress"

    id = Column(Integer, primary_key=True, autoincrement=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    word_id = Column(Integer, ForeignKey("words.id"), nullable=True, index=True)
    phrase_id = Column(Integer, ForeignKey("phrases.id"), nullable=True, index=True)
    mastery = Column(Integer, default=0)  # 0-5
    review_excluded = Column(Boolean, nullable=False, default=False, server_default="false")
    review_count = Column(Integer, default=0)
    last_review = Column(DateTime)
    next_review = Column(DateTime)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    user = relationship("User", back_populates="progress_records")

    def __repr__(self):
        item = self.word_id or self.phrase_id
        return f"<UserProgress {self.openid} item={item} mastery={self.mastery}>"


class UserAchievement(Base):
    __tablename__ = "user_achievements"

    id = Column(Integer, primary_key=True, autoincrement=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    achievement_id = Column(String(50), nullable=False)
    unlocked_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class UserNotificationLog(Base):
    """Device-scheduled and delivered local reminder records for admin inspection."""
    __tablename__ = "user_notification_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    slot_id = Column(Integer, nullable=True)
    kind = Column(String(32), nullable=False)
    title = Column(String(200), nullable=False)
    body = Column(Text, nullable=False)
    scheduled_at = Column(DateTime, nullable=False, index=True)
    status = Column(String(16), nullable=False, default="scheduled", server_default="scheduled")
    platform = Column(String(16), nullable=True)
    delivery_channel = Column(String(16), nullable=True)
    dispatch_key = Column(String(96), nullable=True, unique=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow)

    __table_args__ = (
        Index("ix_user_notif_openid_status_sched", "openid", "status", "scheduled_at"),
    )


class UserPushToken(Base):
    """Registered native push device tokens (currently iOS APNs)."""
    __tablename__ = "user_push_tokens"

    id = Column(Integer, primary_key=True, autoincrement=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    platform = Column(String(16), nullable=False, default="ios", server_default="ios")
    token = Column(String(256), nullable=False, unique=True)
    apns_env = Column(String(16), nullable=False, default="production", server_default="production")
    app_version = Column(String(32), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    last_error = Column(String(120), nullable=True)
    last_sent_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow)

    __table_args__ = (
        Index("ix_user_push_tokens_openid_platform_active", "openid", "platform", "is_active"),
    )
