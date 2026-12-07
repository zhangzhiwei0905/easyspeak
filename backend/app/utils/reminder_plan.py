"""Native check-in reminder settings and 7-day safe theme preview plan."""
from datetime import date, timedelta
import json
import re
from typing import Optional

from sqlalchemy.orm import Session

from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.models.user import User
from app.utils.checkin import checkin_status
from app.utils.difficulty import (
    DEFAULT_DIFFICULTY,
    effective_difficulty_for_date,
    normalize_difficulty,
)
from app.utils.publication import PUBLIC_STATUSES

DEFAULT_MORNING_TIME = "09:00"
DEFAULT_EVENING_TIME = "20:30"
HHMM_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


def normalize_hhmm(value: Optional[str], *, fallback: Optional[str] = None) -> str:
    """Validate and normalize 24-hour HH:MM time strings."""
    cleaned = (value or "").strip()
    if not cleaned and fallback is not None:
        return fallback
    match = HHMM_RE.fullmatch(cleaned)
    if not match:
        raise ValueError("提醒时间格式需为 HH:MM（例如 09:00）")
    return f"{match.group(1)}:{match.group(2)}"


def get_user_reminder_settings(user: User) -> dict:
    """Return normalized reminder preferences for a user."""
    try:
        morning_time = normalize_hhmm(getattr(user, "reminder_time", None), fallback=DEFAULT_MORNING_TIME)
    except ValueError:
        morning_time = DEFAULT_MORNING_TIME
    try:
        evening_time = normalize_hhmm(getattr(user, "evening_nudge_time", None), fallback=DEFAULT_EVENING_TIME)
    except ValueError:
        evening_time = DEFAULT_EVENING_TIME
    raw_enabled = getattr(user, "reminder_enabled", False)
    raw_evening = getattr(user, "evening_nudge_enabled", True)
    return {
        "reminder_enabled": bool(raw_enabled) if raw_enabled is not None else False,
        "reminder_time": morning_time,
        "evening_nudge_enabled": True if raw_evening is None else bool(raw_evening),
        "evening_nudge_time": evening_time,
    }


def _pick_tier_entry(by_tier: dict[str, tuple[str, str]], preferred: str) -> tuple[Optional[str], Optional[str]]:
    if preferred in by_tier:
        return by_tier[preferred]
    if DEFAULT_DIFFICULTY in by_tier:
        return by_tier[DEFAULT_DIFFICULTY]
    if by_tier:
        first_key = next(iter(sorted(by_tier)))
        return by_tier[first_key]
    return None, None


def build_reminder_plan(db: Session, user: User) -> dict:
    """Build 7-day notification schedule context with safe theme-title previews only."""
    status = checkin_status(db, user.openid)
    today_date = date.fromisoformat(status["today"])
    target_dates = [today_date + timedelta(days=offset) for offset in range(7)]
    start_date, end_date = target_dates[0], target_dates[-1]

    published_by_date: dict[date, dict[str, tuple[str, str]]] = {}
    pub_rows = (
        db.query(
            DailyContent.date,
            DailyContent.difficulty,
            DailyContent.theme_zh,
            DailyContent.category_zh,
        )
        .filter(
            DailyContent.date >= start_date,
            DailyContent.date <= end_date,
            DailyContent.status.in_(PUBLIC_STATUSES),
        )
        .all()
    )
    for row_date, row_diff, theme_zh, category_zh in pub_rows:
        tier = normalize_difficulty(row_diff) or DEFAULT_DIFFICULTY
        published_by_date.setdefault(row_date, {})[tier] = (
            (theme_zh or "").strip(),
            (category_zh or "").strip(),
        )

    approved_by_date: dict[date, dict[str, tuple[str, str]]] = {}
    rev_rows = (
        db.query(ContentRevision)
        .filter(
            ContentRevision.target_date >= start_date,
            ContentRevision.target_date <= end_date,
            ContentRevision.status == "approved",
        )
        .order_by(ContentRevision.created_at.desc(), ContentRevision.id.desc())
        .all()
    )
    for rev in rev_rows:
        tier = normalize_difficulty(getattr(rev, "difficulty", None)) or DEFAULT_DIFFICULTY
        bucket = approved_by_date.setdefault(rev.target_date, {})
        if tier in bucket:
            continue
        try:
            payload = json.loads(rev.payload_json or "{}")
        except (TypeError, ValueError):
            payload = {}
        theme_zh = str(payload.get("theme_zh") or "").strip()
        category_zh = str(payload.get("category_zh") or "").strip()
        if theme_zh:
            bucket[tier] = (theme_zh, category_zh)

    days: list[dict] = []
    for offset, day in enumerate(target_dates):
        try:
            preferred = effective_difficulty_for_date(user, day)
        except ValueError:
            preferred = DEFAULT_DIFFICULTY
        theme_zh, category_zh = _pick_tier_entry(published_by_date.get(day, {}), preferred)
        if not theme_zh:
            theme_zh, category_zh = _pick_tier_entry(approved_by_date.get(day, {}), preferred)
        days.append({
            "date": day.isoformat(),
            "theme_zh": theme_zh or None,
            "category_zh": category_zh or None,
            "is_today": offset == 0,
        })

    return {
        "settings": get_user_reminder_settings(user),
        "today": status["today"],
        "checked_in_today": status["checked_in"],
        "streak_day": status["streak_day"],
        "reward_seconds": status["reward_seconds"],
        "next_reward_seconds": status["next_reward_seconds"],
        "days": days,
    }
