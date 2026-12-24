"""Shared activity dates for profile summaries and achievement qualification."""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session

from app.models.camp import (
    CampAttempt,
    CampDayProgress,
    CampEnrollment,
    CampRoleplaySession,
)
from app.models.checkin import LearningCheckIn
from app.models.learn_session import LearnSession
from app.models.quiz import QuizRecord
from app.models.quota import ConversationSession
from app.models.review_log import ReviewLog
from app.models.speaking import SpeakingAttempt
from app.models.user import User
from app.schemas.user import TodayActivity

SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")
LATE_NIGHT_CUTOFF_HOUR = 4
ACTIVITY_SOURCES = (
    "learn",
    "review",
    "quiz",
    "camp",
    "speaking",
    "conversation",
    "checkin",
)


def camp_progress_active_filter():
    return or_(
        CampDayProgress.completed_at.isnot(None),
        and_(CampDayProgress.steps_json.isnot(None), CampDayProgress.steps_json != "{}"),
    )


def camp_roleplay_active_filter():
    return or_(
        CampRoleplaySession.user_turns > 0,
        CampRoleplaySession.status == "completed",
    )


def conversation_active_filter():
    return and_(
        ConversationSession.status.in_(("settled", "settled_unverified")),
        or_(
            ConversationSession.voice_connected_at.isnot(None),
            func.coalesce(ConversationSession.accounted_seconds, 0) > 0,
            func.coalesce(ConversationSession.relay_active_seconds, 0) > 0,
            func.coalesce(ConversationSession.server_duration_seconds, 0) > 0,
            func.coalesce(ConversationSession.client_duration_seconds, 0) > 0,
        ),
    )


def conversation_activity_ts_col():
    return func.coalesce(
        ConversationSession.voice_connected_at,
        ConversationSession.started_at,
        ConversationSession.ended_at,
        ConversationSession.settled_at,
        ConversationSession.token_issued_at,
    )


def is_active_conversation_session(session: ConversationSession) -> bool:
    if session.status not in ("settled", "settled_unverified"):
        return False
    return bool(
        session.voice_connected_at is not None
        or (session.accounted_seconds or 0) > 0
        or (session.relay_active_seconds or 0) > 0
        or (session.server_duration_seconds or 0) > 0
        or (session.client_duration_seconds or 0) > 0
    )


def _as_utc_datetime(value: datetime) -> datetime:
    """Naive database timestamps represent UTC."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _shanghai_date(value: datetime) -> date:
    return _as_utc_datetime(value).astimezone(SHANGHAI_TZ).date()


def shanghai_today() -> date:
    return _shanghai_date(datetime.now(timezone.utc))


def study_business_date(now: Optional[datetime] = None) -> date:
    """Return the study business date using the 04:00 Asia/Shanghai cutoff."""
    local = _as_utc_datetime(now or datetime.now(timezone.utc)).astimezone(SHANGHAI_TZ)
    return local.date() if local.hour >= LATE_NIGHT_CUTOFF_HOUR else local.date() - timedelta(days=1)


def utc_iso(value: Optional[datetime]) -> Optional[str]:
    return _as_utc_datetime(value).isoformat() if value else None


def _shanghai_day_range(day: date) -> tuple[datetime, datetime]:
    start = datetime.combine(day, time.min, tzinfo=SHANGHAI_TZ)
    return start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc)


def _study_business_day_range(day: date) -> tuple[datetime, datetime]:
    """Return [day 04:00 Shanghai, (day + 1) 04:00 Shanghai) in UTC."""
    start = datetime.combine(day, time(LATE_NIGHT_CUTOFF_HOUR), tzinfo=SHANGHAI_TZ)
    return start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc)


def _calculate_active_streak_days_for_date(active_dates: set[date], today: date) -> int:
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


def _calculate_active_streak_days(active_dates: set[date], now: datetime) -> int:
    return _calculate_active_streak_days_for_date(active_dates, study_business_date(now))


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
    return [source for source in ACTIVITY_SOURCES if latest_date in source_dates.get(source, set())]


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
        return _calculate_active_streak_days_for_date(self.active_dates, self.today)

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
                learn_sessions=self.source_days.get("learn", []).count(self.today),
                review_items=self.source_days.get("review", []).count(self.today),
                quiz_answers=self.source_days.get("quiz", []).count(self.today),
                camp_activities=self.source_days.get("camp", []).count(self.today),
                speaking_attempts=self.source_days.get("speaking", []).count(self.today),
                conversation_sessions=self.source_days.get("conversation", []).count(self.today),
                checkins=self.source_days.get("checkin", []).count(self.today),
            ),
            _latest_activity_sources(latest, self.source_dates),
        )


def activity_snapshot(openid: str, db: Session, now: datetime) -> ActivitySnapshot:
    today = study_business_date(now)
    _, end = _study_business_day_range(today)
    end_naive = end.replace(tzinfo=None)
    source_days: dict[str, list[date]] = {source: [] for source in ACTIVITY_SOURCES}

    for source, model, timestamp in (
        ("learn", LearnSession, LearnSession.created_at),
        ("review", ReviewLog, ReviewLog.reviewed_at),
        ("quiz", QuizRecord, QuizRecord.answered_at),
        ("checkin", LearningCheckIn, LearningCheckIn.created_at),
    ):
        rows = db.query(timestamp).filter(
            model.openid == openid, timestamp.isnot(None), timestamp < end_naive,
        ).all()
        source_days[source] = [
            study_business_date(row[0])
            for row in rows
            if row[0] is not None and _as_utc_datetime(row[0]) < end
        ]

    camp_days: list[date] = []
    for (created_at,) in (
        db.query(CampAttempt.created_at)
        .join(CampEnrollment, CampAttempt.enrollment_id == CampEnrollment.id)
        .filter(
            CampEnrollment.openid == openid,
            CampAttempt.created_at.isnot(None),
            CampAttempt.created_at < end_naive,
        )
        .all()
    ):
        if created_at is not None and _as_utc_datetime(created_at) < end:
            camp_days.append(study_business_date(created_at))

    for started_at, completed_at in (
        db.query(CampDayProgress.started_at, CampDayProgress.completed_at)
        .join(CampEnrollment, CampDayProgress.enrollment_id == CampEnrollment.id)
        .filter(CampEnrollment.openid == openid, camp_progress_active_filter())
        .all()
    ):
        completed_day = None
        if completed_at is not None and _as_utc_datetime(completed_at) < end:
            completed_day = study_business_date(completed_at)
            camp_days.append(completed_day)
        if started_at is not None and _as_utc_datetime(started_at) < end:
            started_day = study_business_date(started_at)
            if completed_day is None or started_day != completed_day:
                camp_days.append(started_day)

    for created_at, ended_at in (
        db.query(CampRoleplaySession.created_at, CampRoleplaySession.ended_at)
        .join(CampEnrollment, CampRoleplaySession.enrollment_id == CampEnrollment.id)
        .filter(CampEnrollment.openid == openid, camp_roleplay_active_filter())
        .all()
    ):
        ended_day = None
        if ended_at is not None and _as_utc_datetime(ended_at) < end:
            ended_day = study_business_date(ended_at)
            camp_days.append(ended_day)
        if created_at is not None and _as_utc_datetime(created_at) < end:
            created_day = study_business_date(created_at)
            if ended_day is None or created_day != ended_day:
                camp_days.append(created_day)
    source_days["camp"] = camp_days

    speaking_rows = (
        db.query(SpeakingAttempt.created_at)
        .filter(
            SpeakingAttempt.openid == openid,
            SpeakingAttempt.status == "ready",
            SpeakingAttempt.created_at.isnot(None),
            SpeakingAttempt.created_at < end,
        )
        .all()
    )
    source_days["speaking"] = [
        study_business_date(row[0])
        for row in speaking_rows
        if row[0] is not None and _as_utc_datetime(row[0]) < end
    ]

    conv_ts = conversation_activity_ts_col()
    conv_rows = (
        db.query(conv_ts)
        .filter(
            ConversationSession.openid == openid,
            conversation_active_filter(),
            conv_ts.isnot(None),
            conv_ts < end_naive,
        )
        .all()
    )
    source_days["conversation"] = [
        study_business_date(row[0])
        for row in conv_rows
        if row[0] is not None and _as_utc_datetime(row[0]) < end
    ]

    return ActivitySnapshot(today=today, source_days=source_days)


def _activity_summary(
    openid: str, db: Session, now: datetime,
) -> tuple[int, Optional[date], TodayActivity, list[str]]:
    return activity_snapshot(openid, db, now).summary()


def sync_user_activity_fields(user: User, snapshot: ActivitySnapshot) -> bool:
    """Recompute legacy User streak/day columns from a unified ActivitySnapshot."""
    active_dates = snapshot.active_dates
    new_streak = snapshot.current_streak
    new_total = max(user.total_study_days or 0, len(active_dates))
    latest = max(active_dates) if active_dates else None
    new_last = (
        latest
        if (latest is not None and (user.last_study_date is None or latest > user.last_study_date))
        else user.last_study_date
    )
    changed = (
        (user.study_streak or 0) != new_streak
        or (user.total_study_days or 0) != new_total
        or user.last_study_date != new_last
    )
    if changed:
        user.study_streak = new_streak
        user.total_study_days = new_total
        user.last_study_date = new_last
    return changed


def update_legacy_study_day(user: User, now: datetime) -> None:
    today = study_business_date(now)
    if user.last_study_date is not None and today <= user.last_study_date:
        return
    user.study_streak = (
        (user.study_streak or 0) + 1
        if user.last_study_date == today - timedelta(days=1) else 1
    )
    user.total_study_days = (user.total_study_days or 0) + 1
    user.last_study_date = today
