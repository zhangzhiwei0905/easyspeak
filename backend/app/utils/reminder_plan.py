"""Native check-in reminder settings, 7-day theme preview plan, and delivery sync."""
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
import json
import re
from typing import Optional

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.models.quota import ConversationSession
from app.models.user import User, UserNotificationLog
from app.utils.activity import SHANGHAI_TZ
from app.utils.apns import is_apns_configured
from app.utils.checkin import checkin_status
from app.utils.difficulty import (
    DEFAULT_DIFFICULTY,
    normalize_difficulty,
)
from app.utils.publication import PUBLIC_STATUSES

DEFAULT_MORNING_TIME = "09:00"
DEFAULT_EVENING_TIME = "20:30"
MAX_RETAINED_DELIVERED_LOGS = 30
HHMM_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


def to_naive_utc(value: datetime) -> datetime:
    """Normalize aware or naive UTC timestamps into naive UTC for cross-DB comparison."""
    if value.tzinfo is None:
        return value
    return value.astimezone(timezone.utc).replace(tzinfo=None)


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
    raw_morning = getattr(user, "morning_reminder_enabled", True)
    raw_evening = getattr(user, "evening_nudge_enabled", True)
    raw_ai = getattr(user, "ai_practice_reminder_enabled", True)
    prompted_at = getattr(user, "reminder_prompted_at", None)
    enabled = bool(raw_enabled) if raw_enabled is not None else False
    return {
        "reminder_enabled": enabled,
        "morning_reminder_enabled": True if raw_morning is None else bool(raw_morning),
        "reminder_time": morning_time,
        "evening_nudge_enabled": True if raw_evening is None else bool(raw_evening),
        "evening_nudge_time": evening_time,
        "ai_practice_reminder_enabled": True if raw_ai is None else bool(raw_ai),
        "guide_completed": bool(prompted_at is not None or enabled),
    }


def _compact_intro(raw: Optional[str], max_len: int = 48) -> Optional[str]:
    """Normalize a daily theme introduction into a concise notification-friendly sentence."""
    cleaned = " ".join((raw or "").split()).strip()
    if not cleaned:
        return None
    for sep in ("。", "！", "？"):
        idx = cleaned.find(sep)
        if 0 < idx < max_len:
            return cleaned[: idx + 1]
    if len(cleaned) <= max_len:
        return cleaned
    return cleaned[: max_len - 1].rstrip("，、；：,.;: ") + "…"


def _pick_shared_day_entry(
    by_tier: dict[str, tuple[str, str, str]],
) -> tuple[Optional[str], Optional[str], Optional[str]]:
    """Pick canonical day theme shared across all users for the fixed 09:00 push."""
    if DEFAULT_DIFFICULTY in by_tier and by_tier[DEFAULT_DIFFICULTY][0]:
        return by_tier[DEFAULT_DIFFICULTY]
    for key in sorted(by_tier):
        if by_tier[key][0]:
            return by_tier[key]
    return None, None, None


def _compute_checkin_continuity(
    checked_dates: set[date],
    today_date: date,
    last_study_date: Optional[date],
) -> tuple[int, Optional[int]]:
    """Compute true cross-week consecutive check-in streak and days since last check-in."""
    if today_date in checked_dates:
        cursor: Optional[date] = today_date
    elif (today_date - timedelta(days=1)) in checked_dates:
        cursor = today_date - timedelta(days=1)
    else:
        cursor = None

    consecutive = 0
    while cursor is not None and cursor in checked_dates:
        consecutive += 1
        cursor -= timedelta(days=1)

    if today_date in checked_dates:
        return consecutive, 0

    past_dates = [d for d in checked_dates if d < today_date]
    if last_study_date is not None and last_study_date < today_date:
        past_dates.append(last_study_date)
    if not past_dates:
        return consecutive, None
    return consecutive, (today_date - max(past_dates)).days


def _has_practiced_ai_today(db: Session, openid: str, today_date: date) -> bool:
    """Check whether user has already had an AI conversation during today's 04:00+ business day."""
    biz_start_local = datetime.combine(today_date, time(4, 0), tzinfo=SHANGHAI_TZ)
    biz_start_utc = to_naive_utc(biz_start_local)
    session_ts = func.coalesce(ConversationSession.started_at, ConversationSession.token_issued_at)
    row = (
        db.query(ConversationSession.id)
        .filter(
            ConversationSession.openid == openid,
            session_ts >= biz_start_utc,
            ConversationSession.status.in_(("settled", "settled_unverified", "active")),
        )
        .first()
    )
    return row is not None


def build_reminder_plan(db: Session, user: User) -> dict:
    """Build 7-day notification schedule context with safe theme-title previews only."""
    status = checkin_status(db, user.openid)
    today_date = date.fromisoformat(status["today"])
    target_dates = [today_date + timedelta(days=offset) for offset in range(7)]
    start_date, end_date = target_dates[0], target_dates[-1]

    published_by_date: dict[date, dict[str, tuple[str, str, str]]] = {}
    pub_rows = (
        db.query(
            DailyContent.date,
            DailyContent.difficulty,
            DailyContent.theme_zh,
            DailyContent.category_zh,
            DailyContent.introduction,
        )
        .filter(
            DailyContent.date >= start_date,
            DailyContent.date <= end_date,
            DailyContent.status.in_(PUBLIC_STATUSES),
        )
        .all()
    )
    for row_date, row_diff, theme_zh, category_zh, introduction in pub_rows:
        tier = normalize_difficulty(row_diff) or DEFAULT_DIFFICULTY
        published_by_date.setdefault(row_date, {})[tier] = (
            (theme_zh or "").strip(),
            (category_zh or "").strip(),
            (introduction or "").strip(),
        )

    approved_by_date: dict[date, dict[str, tuple[str, str, str]]] = {}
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
        intro_text = str(payload.get("introduction") or "").strip()
        if theme_zh:
            bucket[tier] = (theme_zh, category_zh, intro_text)

    days: list[dict] = []
    for offset, day in enumerate(target_dates):
        theme_zh, category_zh, introduction = _pick_shared_day_entry(published_by_date.get(day, {}))
        if not theme_zh:
            theme_zh, category_zh, introduction = _pick_shared_day_entry(approved_by_date.get(day, {}))
        days.append({
            "date": day.isoformat(),
            "theme_zh": theme_zh or None,
            "category_zh": category_zh or None,
            "introduction": _compact_intro(introduction),
            "is_today": offset == 0,
        })

    checked_dates: set[date] = set()
    for entry in status.get("checked_in_days", []):
        raw_date = entry.get("date")
        if raw_date:
            try:
                checked_dates.add(date.fromisoformat(raw_date))
            except ValueError:
                continue

    consecutive_days, days_since_last = _compute_checkin_continuity(
        checked_dates,
        today_date,
        getattr(user, "last_study_date", None),
    )
    practiced_ai = _has_practiced_ai_today(db, user.openid, today_date)

    return {
        "settings": get_user_reminder_settings(user),
        "today": status["today"],
        "checked_in_today": status["checked_in"],
        "streak_day": status["streak_day"],
        "consecutive_checkin_days": consecutive_days,
        "days_since_last_checkin": days_since_last,
        "practiced_ai_today": practiced_ai,
        "apns_enabled": is_apns_configured(),
        "reward_seconds": status["reward_seconds"],
        "next_reward_seconds": status["next_reward_seconds"],
        "days": days,
    }


def cancel_future_user_notifications(
    db: Session,
    openid: str,
    *,
    now: Optional[datetime] = None,
    platform: Optional[str] = None,
) -> None:
    """Promote already-elapsed scheduled items to delivered and purge un-fired future items."""
    now_naive = to_naive_utc(now or datetime.now(timezone.utc))
    (
        db.query(UserNotificationLog)
        .filter(
            UserNotificationLog.openid == openid,
            UserNotificationLog.status == "scheduled",
            UserNotificationLog.scheduled_at <= now_naive,
        )
        .update(
            {"status": "delivered", "updated_at": now_naive},
            synchronize_session=False,
        )
    )
    delete_query = db.query(UserNotificationLog).filter(
        UserNotificationLog.openid == openid,
        UserNotificationLog.status == "scheduled",
        UserNotificationLog.scheduled_at > now_naive,
    )
    if platform is not None:
        delete_query = delete_query.filter(
            or_(
                UserNotificationLog.platform == platform,
                UserNotificationLog.platform.is_(None),
            )
        )
    delete_query.delete(synchronize_session=False)


def sync_user_notification_schedule(
    db: Session,
    user: User,
    *,
    permission_state: str,
    platform: Optional[str] = None,
    scheduled: Optional[list[dict]] = None,
    delivered_slot_ids: Optional[list[int]] = None,
    delivered_items: Optional[list[dict]] = None,
    preserve_schedule: bool = False,
    now: Optional[datetime] = None,
) -> int:
    """Record the device's active local notification queue while retaining delivered history."""
    now_naive = to_naive_utc(now or datetime.now(timezone.utc))
    if platform == "web" and not scheduled and not delivered_items:
        if getattr(user, "reminder_permission", None) != "granted":
            user.reminder_permission = permission_state
        return 0

    if platform in ("ios", "android") or getattr(user, "reminder_permission", None) != "granted":
        user.reminder_permission = permission_state

    delivered_slots = {int(s) for s in (delivered_slot_ids or []) if s is not None}
    if delivered_slots:
        (
            db.query(UserNotificationLog)
            .filter(
                UserNotificationLog.openid == user.openid,
                UserNotificationLog.status == "scheduled",
                UserNotificationLog.slot_id.in_(delivered_slots),
                UserNotificationLog.scheduled_at <= now_naive + timedelta(minutes=2),
            )
            .update(
                {"status": "delivered", "updated_at": now_naive},
                synchronize_session=False,
            )
        )

    inserted = 0
    for d_item in delivered_items or []:
        title = str(d_item.get("title") or "").strip()[:200]
        body = str(d_item.get("body") or "").strip()
        if not title or not body:
            continue
        kind = str(d_item.get("kind") or "daily_checkin").strip()[:32] or "daily_checkin"
        slot_id = d_item.get("slot_id")
        raw_sent = d_item.get("sent_at")
        if raw_sent is not None:
            sent_naive = to_naive_utc(raw_sent)
            if sent_naive > now_naive:
                sent_naive = now_naive
            window_start = sent_naive - timedelta(hours=12)
            window_end = min(sent_naive + timedelta(hours=2), now_naive + timedelta(minutes=2))
            slot_window_sec = 7200
            fallback_scheduled_at = sent_naive
            candidates = (
                db.query(UserNotificationLog)
                .filter(
                    UserNotificationLog.openid == user.openid,
                    UserNotificationLog.scheduled_at >= window_start,
                    UserNotificationLog.scheduled_at <= window_end,
                )
                .order_by(UserNotificationLog.scheduled_at.asc(), UserNotificationLog.id.asc())
                .all()
            )
            matched = next(
                (
                    row for row in candidates
                    if row.title == title or (
                        slot_id is not None
                        and row.slot_id == slot_id
                        and row.kind == kind
                        and abs((to_naive_utc(row.scheduled_at) - sent_naive).total_seconds()) <= slot_window_sec
                    )
                ),
                None,
            )
        else:
            # Undated reports (e.g. Android status-bar notifications without extra payload,
            # or legacy delayed taps): match existing notification within the active tray window
            # so reopening the app never inserts duplicate delivered rows.
            window_start = now_naive - timedelta(hours=18)
            window_end = now_naive + timedelta(minutes=2)
            fallback_scheduled_at = now_naive
            candidates = (
                db.query(UserNotificationLog)
                .filter(
                    UserNotificationLog.openid == user.openid,
                    UserNotificationLog.scheduled_at >= window_start,
                    UserNotificationLog.scheduled_at <= window_end,
                )
                .order_by(UserNotificationLog.scheduled_at.asc(), UserNotificationLog.id.asc())
                .all()
            )
            matched = next(
                (
                    row for row in candidates
                    if row.title == title or (
                        slot_id is not None
                        and row.slot_id == slot_id
                        and row.kind == kind
                        and (now_naive - to_naive_utc(row.scheduled_at)).total_seconds() <= 12 * 3600
                    )
                ),
                None,
            )
        if matched is not None:
            matched.status = "delivered"
            matched.updated_at = now_naive
            matched.title = title
            matched.body = body
            if platform and not matched.platform:
                matched.platform = platform
        else:
            db.add(UserNotificationLog(
                openid=user.openid,
                slot_id=slot_id,
                kind=kind,
                title=title,
                body=body,
                scheduled_at=fallback_scheduled_at,
                status="delivered",
                platform=platform,
                created_at=now_naive,
                updated_at=now_naive,
            ))
            inserted += 1

    if delivered_items:
        db.flush()

    if not preserve_schedule:
        cancel_future_user_notifications(db, user.openid, now=now_naive, platform=platform)

        if bool(getattr(user, "reminder_enabled", False)) and permission_state == "granted":
            recent_delivered = (
                db.query(
                    UserNotificationLog.scheduled_at,
                    UserNotificationLog.kind,
                    UserNotificationLog.title,
                )
                .filter(
                    UserNotificationLog.openid == user.openid,
                    UserNotificationLog.status == "delivered",
                )
                .order_by(UserNotificationLog.scheduled_at.desc())
                .limit(MAX_RETAINED_DELIVERED_LOGS)
                .all()
            )
            seen_keys: set[tuple[datetime, str]] = {
                (row.scheduled_at, row.kind) for row in recent_delivered
            }
            for item in scheduled or []:
                sched_naive = to_naive_utc(item["scheduled_at"])
                kind = str(item["kind"]).strip()
                title = str(item["title"]).strip()[:200]
                dedupe_key = (sched_naive, kind)
                if dedupe_key in seen_keys:
                    continue
                if any(
                    d_row.title == title and abs((d_row.scheduled_at - sched_naive).total_seconds()) <= 900
                    for d_row in recent_delivered
                ):
                    continue
                seen_keys.add(dedupe_key)
                status_val = "delivered" if sched_naive <= now_naive else "scheduled"
                db.add(UserNotificationLog(
                    openid=user.openid,
                    slot_id=item.get("slot_id"),
                    kind=kind,
                    title=title,
                    body=str(item["body"]).strip(),
                    scheduled_at=sched_naive,
                    status=status_val,
                    platform=platform,
                    created_at=now_naive,
                    updated_at=now_naive,
                ))
                inserted += 1

    db.flush()
    keep_ids = [
        row_id
        for (row_id,) in (
            db.query(UserNotificationLog.id)
            .filter(
                UserNotificationLog.openid == user.openid,
                UserNotificationLog.status == "delivered",
            )
            .order_by(UserNotificationLog.scheduled_at.desc(), UserNotificationLog.id.desc())
            .offset(MAX_RETAINED_DELIVERED_LOGS)
            .all()
        )
    ]
    if keep_ids:
        (
            db.query(UserNotificationLog)
            .filter(UserNotificationLog.id.in_(keep_ids))
            .delete(synchronize_session=False)
        )
    return inserted


def load_recent_received_notifications(
    db: Session,
    openids: list[str],
    *,
    now: Optional[datetime] = None,
    limit_per_user: int = 2,
) -> dict[str, list[UserNotificationLog]]:
    """Load the most recent fired/delivered notifications per user in a single query."""
    if not openids:
        return {}
    now_naive = to_naive_utc(now or datetime.now(timezone.utc))
    rows = (
        db.query(UserNotificationLog)
        .filter(
            UserNotificationLog.openid.in_(openids),
            UserNotificationLog.status.in_(("scheduled", "delivered")),
            UserNotificationLog.scheduled_at <= now_naive,
        )
        .order_by(
            UserNotificationLog.scheduled_at.desc(),
            UserNotificationLog.id.desc(),
        )
        .all()
    )
    per_user_raw: dict[str, list[UserNotificationLog]] = defaultdict(list)
    for row in rows:
        per_user_raw[row.openid].append(row)

    grouped: dict[str, list[UserNotificationLog]] = defaultdict(list)
    for openid_key, user_rows in per_user_raw.items():
        # rows arrive newest-first; overwriting per (shanghai_day, title) preserves
        # the earliest canonical fire timestamp while hiding legacy duplicate backfills.
        canonical_by_day_title: dict[tuple[date, str], UserNotificationLog] = {}
        for row in user_rows:
            sched_sh = (
                to_naive_utc(row.scheduled_at)
                .replace(tzinfo=timezone.utc)
                .astimezone(SHANGHAI_TZ)
                .date()
            )
            canonical_by_day_title[(sched_sh, row.title)] = row
        deduped = sorted(
            canonical_by_day_title.values(),
            key=lambda item: (to_naive_utc(item.scheduled_at), item.id),
            reverse=True,
        )
        grouped[openid_key] = deduped[:limit_per_user]
    return grouped
