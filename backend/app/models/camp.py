"""Training camp models: orders, enrollments, redeem codes, progress, attempts, roleplay."""
from datetime import datetime, timezone
import uuid

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)

from app.database import Base


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class CampOrder(Base):
    __tablename__ = "camp_orders"

    id = Column(Integer, primary_key=True, autoincrement=True)
    order_no = Column(String(32), unique=True, nullable=False)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    camp_slug = Column(String(32), nullable=False, default="travel")
    channel = Column(String(16), nullable=False)  # free | redeem | admin
    amount_cents = Column(Integer, nullable=False, default=0)
    original_cents = Column(Integer, nullable=False, default=990)
    redeem_code = Column(String(32), nullable=True)
    status = Column(String(16), nullable=False, default="paid")
    client_platform = Column(String(16), nullable=True)
    created_at = Column(DateTime, nullable=False, default=_utc_now)


class CampEnrollment(Base):
    __tablename__ = "camp_enrollments"
    __table_args__ = (
        UniqueConstraint("openid", "camp_slug", name="uq_camp_enrollment_user_slug"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    camp_slug = Column(String(32), nullable=False, default="travel")
    status = Column(String(16), nullable=False, default="onboarding")  # onboarding|active|finished|expired
    channel = Column(String(16), nullable=False, default="free")
    order_id = Column(Integer, ForeignKey("camp_orders.id"), nullable=True)
    destination = Column(String(32), nullable=True)
    depart_window = Column(String(16), nullable=True)
    level = Column(String(8), nullable=False, default="basic")  # basic | advanced
    start_date = Column(Date, nullable=True)
    expires_on = Column(Date, nullable=True)
    makeup_used = Column(Boolean, nullable=False, default=False)
    unlock_all = Column(Boolean, nullable=False, default=False)
    baseline_json = Column(Text, nullable=True)
    final_json = Column(Text, nullable=True)
    finished_at = Column(DateTime, nullable=True)
    reward_granted_at = Column(DateTime, nullable=True)
    last_active_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, default=_utc_now)
    updated_at = Column(DateTime, nullable=False, default=_utc_now, onupdate=_utc_now)


class CampRedeemCode(Base):
    __tablename__ = "camp_redeem_codes"

    code = Column(String(32), primary_key=True)  # CAMP-XXXXXXXXXX
    camp_slug = Column(String(32), nullable=False, default="travel")
    batch = Column(String(64), nullable=True)
    note = Column(Text, nullable=True)
    used_by = Column(String(64), ForeignKey("users.openid"), nullable=True)
    used_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, default=_utc_now, index=True)


class CampDayProgress(Base):
    __tablename__ = "camp_day_progress"
    __table_args__ = (
        UniqueConstraint("enrollment_id", "day", name="uq_camp_day_progress_enroll_day"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    enrollment_id = Column(Integer, ForeignKey("camp_enrollments.id"), nullable=False, index=True)
    day = Column(Integer, nullable=False)  # 0..7
    steps_json = Column(Text, nullable=False, default="{}")
    started_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    score = Column(Integer, nullable=True)


class CampAttempt(Base):
    __tablename__ = "camp_attempts"
    __table_args__ = (
        UniqueConstraint("enrollment_id", "client_attempt_id", name="uq_camp_attempt_client_id"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    enrollment_id = Column(Integer, ForeignKey("camp_enrollments.id"), nullable=False, index=True)
    day = Column(Integer, nullable=False)
    step = Column(String(16), nullable=False)
    item_id = Column(String(32), nullable=False)
    correct = Column(Boolean, nullable=True)
    score = Column(Integer, nullable=True)
    hint_level = Column(Integer, nullable=False, default=0)
    skipped = Column(Boolean, nullable=False, default=False)
    transcript = Column(Text, nullable=True)
    feedback_json = Column(Text, nullable=True)
    input_mode = Column(String(8), nullable=True)  # voice | text
    duration_ms = Column(Integer, nullable=True)
    client_attempt_id = Column(String(64), nullable=True)
    created_at = Column(DateTime, nullable=False, default=_utc_now)


class CampRoleplaySession(Base):
    __tablename__ = "camp_roleplay_sessions"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    enrollment_id = Column(Integer, ForeignKey("camp_enrollments.id"), nullable=False, index=True)
    day = Column(Integer, nullable=False)
    status = Column(String(16), nullable=False, default="active")  # active | completed | abandoned
    turns_json = Column(Text, nullable=False, default="[]")
    tasks_json = Column(Text, nullable=False, default="{}")
    complication_fired = Column(Boolean, nullable=False, default=False)
    lifesaver_used = Column(Boolean, nullable=False, default=False)
    user_turns = Column(Integer, nullable=False, default=0)
    result_json = Column(Text, nullable=True)
    passed = Column(Boolean, nullable=True)
    created_at = Column(DateTime, nullable=False, default=_utc_now)
    ended_at = Column(DateTime, nullable=True)
