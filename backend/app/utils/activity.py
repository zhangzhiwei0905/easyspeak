"""Shared activity dates for profile summaries and achievement qualification."""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from app.models.learn_session import LearnSession
from app.models.quiz import QuizRecord
from app.models.review_log import ReviewLog
from app.models.user import User
from app.schemas.user import TodayActivity

SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")


def _as_utc_datetime(value: datetime) -> datetime:
    """Naive database timestamps represent UTC."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _shanghai_date(value: datetime) -> date:
    return _as_utc_datetime(value).astimezone(SHANGHAI_TZ).date()

def shanghai_today() -> date:
    return _shanghai_date(datetime.now(timezone.utc))


def utc_iso(value: Optional[datetime]) -> Optional[str]:
    return _as_utc_datetime(value).isoformat() if value else None


def _shanghai_day_range(day: date) -> tuple[datetime, datetime]:
    start = datetime.combine(day, time.min, tzinfo=SHANGHAI_TZ)
    return start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc)


def _calculate_active_streak_days(active_dates: set[date], now: datetime) -> int:
    today = _shanghai_date(now)
    yesterday = today - timedelta(days=1)
    if today in active_dates:
        cursor = today
    elif yesterday in active_dates:
        cursor = yesterday
    else:
        return 0
    streak = 0
    while cursor in active_dates:
        streak += 1
        cursor -= timedelta(days=1)
    return streak


def _longest_active_streak_days(active_dates: set[date]) -> int:
    longest = run = 0
    previous = None
    for day in sorted(active_dates):
        run = run + 1 if previous is not None and day == previous + timedelta(days=1) else 1
        longest = max(longest, run)
        previous = day
    return longest


def _latest_activity_sources(
    latest_date: Optional[date], source_dates: dict[str, set[date]],
) -> list[str]:
    if not latest_date:
        return []
    return [source for source in ("learn", "review", "quiz") if latest_date in source_dates[source]]


@dataclass
class ActivitySnapshot:
    today: date
    source_days: dict[str, list[date]]

    @property
    def source_dates(self) -> dict[str, set[date]]:
        return {source: set(days) for source, days in self.source_days.items()}

    @property
    def active_dates(self) -> set[date]:
        return set().union(*self.source_dates.values())

    @property
    def current_streak(self) -> int:
        start, _ = _shanghai_day_range(self.today)
        return _calculate_active_streak_days(self.active_dates, start)

    @property
    def longest_streak(self) -> int:
        return _longest_active_streak_days(self.active_dates)

    def summary(self) -> tuple[int, Optional[date], TodayActivity, list[str]]:
        dates = self.active_dates
        latest = max(dates) if dates else None
        return (
            self.current_streak,
            latest,
            TodayActivity(
                learn_sessions=self.source_days["learn"].count(self.today),
                review_items=self.source_days["review"].count(self.today),
                quiz_answers=self.source_days["quiz"].count(self.today),
            ),
            _latest_activity_sources(latest, self.source_dates),
        )


def activity_snapshot(openid: str, db: Session, now: datetime) -> ActivitySnapshot:
    today = _shanghai_date(now)
    _, end = _shanghai_day_range(today)
    source_days = {}
    for source, model, timestamp in (
        ("learn", LearnSession, LearnSession.created_at),
        ("review", ReviewLog, ReviewLog.reviewed_at),
        ("quiz", QuizRecord, QuizRecord.answered_at),
    ):
        rows = db.query(timestamp).filter(
            model.openid == openid, timestamp.isnot(None), timestamp < end,
        ).all()
        source_days[source] = [_shanghai_date(row[0]) for row in rows]
    return ActivitySnapshot(today=today, source_days=source_days)


def _activity_summary(
    openid: str, db: Session, now: datetime,
) -> tuple[int, Optional[date], TodayActivity, list[str]]:
    return activity_snapshot(openid, db, now).summary()


def update_legacy_study_day(user: User, now: datetime) -> None:
    today = _shanghai_date(now)
    if user.last_study_date != today:
        user.study_streak = (
            (user.study_streak or 0) + 1
            if user.last_study_date == today - timedelta(days=1) else 1
        )
        user.total_study_days = (user.total_study_days or 0) + 1
        user.last_study_date = today
