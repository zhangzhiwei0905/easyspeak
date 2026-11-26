"""Daily learning check-in records and the quota reward attached to each day."""
from datetime import date, datetime, timezone

from sqlalchemy import Column, Date, DateTime, ForeignKey, Integer, String, UniqueConstraint

from app.database import Base


class LearningCheckIn(Base):
    """One durable reward per user per Shanghai calendar day."""
    __tablename__ = "learning_check_ins"
    __table_args__ = (UniqueConstraint("openid", "local_date", name="uq_learning_checkin_day"),)

    id = Column(Integer, primary_key=True, autoincrement=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    local_date = Column(Date, nullable=False, index=True)
    streak_day = Column(Integer, nullable=False)
    reward_seconds = Column(Integer, nullable=False)
    quota_transaction_id = Column(
        Integer, ForeignKey("quota_transactions.id"), nullable=True, unique=True,
    )
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc),
                        nullable=False, index=True)

    def __repr__(self):
        return f"<LearningCheckIn {self.openid} {self.local_date} +{self.reward_seconds}s>"
