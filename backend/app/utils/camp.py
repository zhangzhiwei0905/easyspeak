"""Training camp business rules: visibility, windows, makeup, steps, rewards."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
import re
import secrets
from typing import Any, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.camp.registry import (
    CAMP_LIST,
    DEFAULT_CAMP_SLUG,
    all_camp_expressions,
    get_camp,
    get_camp_day,
    has_camp,
    resolve_context,
)
from app.models.camp import (
    CampAttempt,
    CampDayProgress,
    CampEnrollment,
    CampOrder,
    CampRedeemCode,
    CampRoleplaySession,
)
from app.models.quota import QuotaTransaction
from app.models.user import User
from app.utils.conversation_sessions import lock_quota
from app.utils.provider import get_setting, set_setting
from app.utils.publication import study_business_date
from app.utils.quota import ensure_quota

SETTING_ENABLED = "camp.travel.enabled"
SETTING_PUBLIC = "camp.travel.public"
SETTING_ALLOWLIST = "camp.travel.allowlist"
DEFAULT_ALLOWLIST = "8678"
DEFAULT_FREE_OPEN_DAYS = 3
VALID_FREE_OPEN_MODES = ("timed", "always_free", "redeem_only")
CAMP_SLUG = DEFAULT_CAMP_SLUG
COMPLETE_REWARD_SECONDS = 600
_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

STEPS_BY_DAY: dict[int, tuple[str, ...]] = {
    0: ("goal", "baseline_speak", "baseline_listen", "lifesavers"),
    **{d: ("review", "learn", "listen", "speak", "roleplay", "checkin") for d in range(1, 7)},
    7: ("weak_review", "final", "checkin"),
}


class CampRedeemError(ValueError):
    """Error surfaced directly to the user on camp code redemption."""


class CampActionError(Exception):
    def __init__(self, status_code: int, code: str, message: str, extra: Optional[dict[str, Any]] = None):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.extra = extra or {}


def utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def camp_today() -> date:
    return study_business_date(datetime.now(timezone.utc))


def _parse_bool(raw: Optional[str], default: bool) -> bool:
    if raw is None:
        return default
    val = raw.strip().lower()
    if val in ("1", "true", "yes", "on"):
        return True
    if val in ("0", "false", "no", "off"):
        return False
    return default


def _setting_key(slug: str, field: str) -> str:
    return f"camp.{slug}.{field}"


def _parse_int(raw: Optional[str], default: int) -> int:
    if raw is None:
        return default
    try:
        return max(0, int(raw.strip()))
    except (TypeError, ValueError):
        return default


def _parse_utc_iso(raw: Optional[str], *, strict: bool = False) -> Optional[datetime]:
    if raw is None:
        return None
    text = raw.strip()
    if not text:
        return None
    try:
        normalized = text[:-1] + "+00:00" if text.endswith(("Z", "z")) else text
        dt = datetime.fromisoformat(normalized)
    except ValueError as exc:
        if strict:
            raise CampActionError(400, "invalid_free_window", "开放时间格式无效") from exc
        return None
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _format_utc_iso(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def derive_release_status(enabled: bool, public: bool, coming_soon: bool) -> str:
    if not enabled:
        return "hidden"
    if public:
        return "public"
    if coming_soon:
        return "coming_soon"
    return "allowlist"


def get_camp_settings(db: Session, slug: str = CAMP_SLUG) -> dict[str, Any]:
    camp = get_camp(slug)
    default_status = str(camp.get("default_release_status") or ("allowlist" if slug == CAMP_SLUG else "coming_soon"))
    enabled = _parse_bool(get_setting(db, _setting_key(slug, "enabled")), default_status != "hidden")
    public = _parse_bool(get_setting(db, _setting_key(slug, "public")), default_status == "public")
    coming_soon = _parse_bool(get_setting(db, _setting_key(slug, "coming_soon")), default_status == "coming_soon")
    allowlist = get_setting(db, _setting_key(slug, "allowlist"))
    if allowlist is None:
        allowlist = DEFAULT_ALLOWLIST if slug == CAMP_SLUG else ""
    raw_price = get_setting(db, _setting_key(slug, "price_cents"))
    raw_orig = get_setting(db, _setting_key(slug, "original_price_cents"))
    price_cents = _parse_int(raw_price, int(camp.get("price_cents", 0)))
    original_price_cents = _parse_int(raw_orig, int(camp.get("original_price_cents", price_cents)))
    raw_configured = get_setting(db, _setting_key(slug, "price_configured"))
    price_configured = _parse_bool(raw_configured, (raw_price is not None) or (slug == CAMP_SLUG))
    raw_mode = (get_setting(db, _setting_key(slug, "free_open_mode")) or "").strip().lower()
    raw_start = get_setting(db, _setting_key(slug, "free_open_start_at"))
    raw_end = get_setting(db, _setting_key(slug, "free_open_end_at"))
    start_dt = _parse_utc_iso(raw_start)
    end_dt = _parse_utc_iso(raw_end)
    if raw_mode in VALID_FREE_OPEN_MODES:
        free_open_mode = raw_mode
    elif start_dt is not None or end_dt is not None:
        free_open_mode = "timed"
    elif price_cents == 0:
        free_open_mode = "always_free"
    else:
        free_open_mode = "redeem_only"

    now = utc_now()
    if free_open_mode == "always_free":
        free_window_state = "always_free"
        free_enroll_available = True
        is_scheduled_future = False
    elif free_open_mode == "redeem_only":
        free_window_state = "redeem_only"
        free_enroll_available = False
        is_scheduled_future = False
    else:
        if start_dt is not None and now < start_dt:
            free_window_state = "scheduled"
            free_enroll_available = False
            is_scheduled_future = True
        elif end_dt is not None and now >= end_dt:
            free_window_state = "ended"
            free_enroll_available = False
            is_scheduled_future = False
        elif start_dt is not None or end_dt is not None:
            free_window_state = "open"
            free_enroll_available = True
            is_scheduled_future = False
        else:
            free_window_state = "redeem_only"
            free_enroll_available = False
            is_scheduled_future = False

    release_status = derive_release_status(enabled, public, coming_soon)
    return {
        "slug": slug,
        "enabled": enabled,
        "public": public,
        "coming_soon": coming_soon,
        "release_status": release_status,
        "allowlist": allowlist,
        "price_cents": price_cents,
        "original_price_cents": original_price_cents,
        "price_configured": price_configured,
        "free_open_mode": free_open_mode,
        "free_open_start_at": _format_utc_iso(start_dt),
        "free_open_end_at": _format_utc_iso(end_dt),
        "free_window_state": free_window_state,
        "free_enroll_available": free_enroll_available,
        "is_scheduled_future": is_scheduled_future,
    }


def save_camp_settings(
    db: Session,
    *,
    slug: str = CAMP_SLUG,
    enabled: Optional[bool] = None,
    public: Optional[bool] = None,
    coming_soon: Optional[bool] = None,
    release_status: Optional[str] = None,
    allowlist: Optional[str] = None,
    price_cents: Optional[int] = None,
    original_price_cents: Optional[int] = None,
    price_configured: Optional[bool] = None,
    free_open_mode: Optional[str] = None,
    free_open_start_at: Optional[str] = None,
    free_open_end_at: Optional[str] = None,
) -> dict[str, Any]:
    cur = get_camp_settings(db, slug)
    if release_status is not None:
        if release_status == "hidden":
            next_enabled, next_public, next_coming_soon = False, False, False
        elif release_status == "coming_soon":
            next_enabled, next_public, next_coming_soon = True, False, True
        elif release_status == "public":
            next_enabled, next_public, next_coming_soon = True, True, False
        else:
            next_enabled, next_public, next_coming_soon = True, False, False
    else:
        next_enabled = cur["enabled"] if enabled is None else enabled
        next_public = cur["public"] if public is None else public
        next_coming_soon = (
            cur["coming_soon"]
            if coming_soon is None and enabled is None and public is None
            else bool(coming_soon) if coming_soon is not None else False
        )
    set_setting(db, _setting_key(slug, "enabled"), "true" if next_enabled else "false")
    set_setting(db, _setting_key(slug, "public"), "true" if next_public else "false")
    set_setting(db, _setting_key(slug, "coming_soon"), "true" if next_coming_soon else "false")
    if allowlist is not None:
        set_setting(db, _setting_key(slug, "allowlist"), allowlist.strip())
    if price_cents is not None or original_price_cents is not None:
        next_price = cur["price_cents"] if price_cents is None else int(price_cents)
        next_orig = cur["original_price_cents"] if original_price_cents is None else int(original_price_cents)
        if next_orig < next_price:
            raise CampActionError(400, "invalid_pricing", "原价不能低于当前售价")
        set_setting(db, _setting_key(slug, "price_cents"), str(next_price))
        set_setting(db, _setting_key(slug, "original_price_cents"), str(next_orig))
        set_setting(db, _setting_key(slug, "price_configured"), "true")
    elif price_configured is not None:
        set_setting(db, _setting_key(slug, "price_configured"), "true" if price_configured else "false")
    if free_open_mode is not None or free_open_start_at is not None or free_open_end_at is not None:
        target_mode = free_open_mode or ("timed" if (free_open_start_at or free_open_end_at) else cur["free_open_mode"])
        if target_mode not in VALID_FREE_OPEN_MODES:
            raise CampActionError(400, "invalid_free_window", "不支持的参与方式")
        if target_mode == "timed":
            raw_s = cur["free_open_start_at"] if free_open_start_at is None else free_open_start_at
            raw_e = cur["free_open_end_at"] if free_open_end_at is None else free_open_end_at
            start_dt = _parse_utc_iso(raw_s, strict=True)
            end_dt = _parse_utc_iso(raw_e, strict=True)
            if start_dt is not None and end_dt is None:
                end_dt = start_dt + timedelta(days=DEFAULT_FREE_OPEN_DAYS)
            if start_dt is None and end_dt is None:
                raise CampActionError(400, "invalid_free_window", "请设置限时免费开放的开始或结束时间")
            if start_dt is not None and end_dt is not None and end_dt <= start_dt:
                raise CampActionError(400, "invalid_free_window", "限时免费结束时间必须晚于开始时间")
            set_setting(db, _setting_key(slug, "free_open_mode"), "timed")
            set_setting(db, _setting_key(slug, "free_open_start_at"), _format_utc_iso(start_dt) or "")
            set_setting(db, _setting_key(slug, "free_open_end_at"), _format_utc_iso(end_dt) or "")
        else:
            set_setting(db, _setting_key(slug, "free_open_mode"), target_mode)
            set_setting(db, _setting_key(slug, "free_open_start_at"), "")
            set_setting(db, _setting_key(slug, "free_open_end_at"), "")
    db.commit()
    return get_camp_settings(db, slug)


def is_allowlisted(user: User, raw_allowlist: Optional[str]) -> bool:
    if not raw_allowlist:
        return False
    tokens = [t.strip() for t in re.split(r"[,;\s]+", raw_allowlist) if t.strip()]
    email_lower = (user.email or "").strip().lower()
    for entry in tokens:
        if entry == user.openid:
            return True
        if email_lower and entry.lower() == email_lower:
            return True
        if (
            entry.isdigit()
            and 4 <= len(entry) <= 11
            and user.openid.startswith("sms:")
            and user.openid.endswith(entry)
        ):
            return True
    return False


def get_enrollment(db: Session, openid: str, slug: str = CAMP_SLUG) -> Optional[CampEnrollment]:
    return (
        db.query(CampEnrollment)
        .filter(CampEnrollment.openid == openid, CampEnrollment.camp_slug == slug)
        .first()
    )


def camp_can_enroll(db: Session, user: User, slug: str = CAMP_SLUG) -> bool:
    if not has_camp(slug):
        return False
    cfg = get_camp_settings(db, slug)
    if not cfg["enabled"]:
        return False
    if get_enrollment(db, user.openid, slug) is not None:
        return True
    if cfg["public"]:
        if cfg["is_scheduled_future"]:
            return is_allowlisted(user, cfg["allowlist"])
        return True
    if cfg["release_status"] in ("allowlist", "coming_soon"):
        return is_allowlisted(user, cfg["allowlist"])
    return False


def camp_feature_visible(db: Session, user: User) -> bool:
    for camp in CAMP_LIST:
        slug = camp["slug"]
        if camp_can_enroll(db, user, slug):
            return True
        cfg = get_camp_settings(db, slug)
        if cfg["enabled"] and cfg["public"] and cfg["is_scheduled_future"]:
            return True
    return False


def camp_can_preview(db: Session, user: User, slug: str) -> bool:
    if not has_camp(slug):
        return False
    if camp_can_enroll(db, user, slug):
        return True
    cfg = get_camp_settings(db, slug)
    if cfg["enabled"] and cfg["public"] and cfg["is_scheduled_future"]:
        return True
    return cfg["release_status"] == "coming_soon" and camp_feature_visible(db, user)


def camp_visible(db: Session, user: User, slug: str = CAMP_SLUG) -> bool:
    return camp_can_enroll(db, user, slug)


def _load_json(raw: Optional[str], fallback: Any) -> Any:
    if not raw:
        return fallback
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, type(fallback)) else fallback
    except (TypeError, ValueError):
        return fallback


def progress_map_for(db: Session, enrollment_id: int) -> dict[int, CampDayProgress]:
    rows = (
        db.query(CampDayProgress)
        .filter(CampDayProgress.enrollment_id == enrollment_id)
        .all()
    )
    return {row.day: row for row in rows}


def refresh_enrollment_expiry(
    db: Session,
    enrollment: CampEnrollment,
    today: Optional[date] = None,
    progress_map: Optional[dict[int, CampDayProgress]] = None,
) -> None:
    today = today or camp_today()
    is_past_expiry = (
        enrollment.expires_on is not None and today > enrollment.expires_on
    )
    if enrollment.status in ("active", "expired") and (progress_map is not None or is_past_expiry):
        pmap = progress_map if progress_map is not None else progress_map_for(db, enrollment.id)
        all_done = all(
            pmap.get(d) is not None and pmap[d].completed_at is not None
            for d in range(1, 8)
        )
        if all_done:
            enrollment.status = "finished"
            enrollment.finished_at = enrollment.finished_at or max(
                pmap[d].completed_at for d in range(1, 8)
            )
            db.commit()
            return
        if enrollment.status == "active" and is_past_expiry:
            enrollment.status = "expired"
            db.commit()


def is_day_unlocked(enrollment: CampEnrollment, day: int, today: Optional[date] = None) -> bool:
    today = today or camp_today()
    if enrollment.status == "finished":
        return False
    if day == 0:
        return True
    if day < 1 or day > 7:
        return False
    if enrollment.status != "active":
        return False
    if enrollment.expires_on is None or today > enrollment.expires_on:
        return False
    if enrollment.unlock_all:
        return True
    if enrollment.start_date is None:
        return False
    return today >= enrollment.start_date + timedelta(days=day - 1)


def day_state(
    enrollment: CampEnrollment,
    day: int,
    progress_map: dict[int, CampDayProgress],
    today: Optional[date] = None,
) -> str:
    today = today or camp_today()
    prog = progress_map.get(day)
    if prog is not None and prog.completed_at is not None:
        return "done"
    if day == 0:
        return "today" if enrollment.status == "onboarding" else "available"
    if not is_day_unlocked(enrollment, day, today):
        return "locked"
    if enrollment.start_date is not None and today == enrollment.start_date + timedelta(days=day - 1):
        return "today"
    return "available"


def days_left_for(enrollment: CampEnrollment, today: Optional[date] = None) -> Optional[int]:
    if enrollment.expires_on is None:
        return None
    today = today or camp_today()
    return max(0, (enrollment.expires_on - today).days + 1)


def normalize_legacy_camp_window(db: Session) -> int:
    """Migrate unextended 10-day camp enrollments (+9d) to the 7-day window (+6d)."""
    target_offset = timedelta(days=int(get_camp(CAMP_SLUG)["window_days"]) - 1)
    legacy_offset = timedelta(days=9)
    rows = (
        db.query(CampEnrollment)
        .filter(
            CampEnrollment.camp_slug == CAMP_SLUG,
            CampEnrollment.makeup_used.is_(False),
            CampEnrollment.start_date.isnot(None),
            CampEnrollment.expires_on.isnot(None),
        )
        .all()
    )
    updated = 0
    for row in rows:
        if row.expires_on == row.start_date + legacy_offset:
            row.expires_on = row.start_date + target_offset
            updated += 1
    if updated:
        db.commit()
    return updated


def makeup_available_for(enrollment: CampEnrollment, today: Optional[date] = None) -> bool:
    if enrollment.makeup_used or enrollment.status in ("onboarding", "finished"):
        return False
    if enrollment.status == "expired":
        return True
    left = days_left_for(enrollment, today)
    return left is not None and left <= 2


def completed_days_count(progress_map: dict[int, CampDayProgress]) -> int:
    return sum(
        1
        for d in range(1, 8)
        if progress_map.get(d) is not None and progress_map[d].completed_at is not None
    )


def current_day_for(enrollment: CampEnrollment, progress_map: dict[int, CampDayProgress], today: Optional[date] = None) -> int:
    today = today or camp_today()
    if enrollment.status == "onboarding":
        return 0
    if enrollment.status == "finished":
        return 7
    if enrollment.start_date is not None and not enrollment.unlock_all:
        elapsed = max(1, (today - enrollment.start_date).days + 1)
        if elapsed <= 7:
            return elapsed
    for d in range(1, 8):
        prog = progress_map.get(d)
        if prog is None or prog.completed_at is None:
            return d
    return 7


def enrollment_summary(
    db: Session,
    enrollment: CampEnrollment,
    progress_map: Optional[dict[int, CampDayProgress]] = None,
    today: Optional[date] = None,
) -> dict[str, Any]:
    today = today or camp_today()
    pmap = progress_map if progress_map is not None else progress_map_for(db, enrollment.id)
    refresh_enrollment_expiry(db, enrollment, today, pmap)
    cur_day = current_day_for(enrollment, pmap, today)
    cur_prog = pmap.get(cur_day)
    cur_steps = _load_json(cur_prog.steps_json if cur_prog else None, {})
    final_data = _load_json(enrollment.final_json, {}) if enrollment.final_json else None
    baseline_data = _load_json(enrollment.baseline_json, {}) if enrollment.baseline_json else None
    return {
        "status": enrollment.status,
        "channel": enrollment.channel,
        "destination": enrollment.destination,
        "depart_window": enrollment.depart_window,
        "level": enrollment.level,
        "current_day": cur_day,
        "completed_days": completed_days_count(pmap),
        "start_date": enrollment.start_date.isoformat() if enrollment.start_date else None,
        "expires_on": enrollment.expires_on.isoformat() if enrollment.expires_on else None,
        "days_left": days_left_for(enrollment, today),
        "today_done": cur_prog is not None and cur_prog.completed_at is not None,
        "today_steps_done": [k for k, v in cur_steps.items() if isinstance(v, dict) and v.get("done_at")],
        "makeup_used": enrollment.makeup_used,
        "makeup_available": makeup_available_for(enrollment, today),
        "unlock_all": enrollment.unlock_all,
        "baseline": baseline_data,
        "final": final_data,
        "finished_at": enrollment.finished_at.isoformat() + "Z" if enrollment.finished_at else None,
    }


def generate_order_no() -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    rand = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(6))
    return f"CO{stamp}{rand}"


def generate_camp_codes(
    db: Session,
    *,
    count: int,
    slug: str = CAMP_SLUG,
    batch: Optional[str] = None,
    note: Optional[str] = None,
) -> list[CampRedeemCode]:
    existing = {row[0] for row in db.query(CampRedeemCode.code).all()}
    created: list[CampRedeemCode] = []
    seen: set[str] = set()
    while len(created) < count:
        body = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(10))
        code = f"CAMP-{body}"
        if code in existing or code in seen:
            continue
        seen.add(code)
        created.append(CampRedeemCode(code=code, camp_slug=slug, batch=batch, note=note))
    db.add_all(created)
    db.commit()
    return created


def enroll_free(
    db: Session,
    user: User,
    *,
    slug: str = CAMP_SLUG,
    client_platform: Optional[str] = None,
) -> tuple[CampEnrollment, bool]:
    existing = get_enrollment(db, user.openid, slug)
    if existing is not None:
        return existing, False
    cfg = get_camp_settings(db, slug)
    if not cfg["free_enroll_available"]:
        if cfg["free_window_state"] == "scheduled":
            raise CampActionError(403, "camp_scheduled", "该训练营尚未到开放时间，敬请期待")
        if cfg["free_window_state"] == "ended":
            raise CampActionError(403, "free_window_closed", "本期限时免费参与已结束，请使用兑换码加入")
        raise CampActionError(403, "redeem_required", "本期训练营需使用兑换码加入")
    order = CampOrder(
        order_no=generate_order_no(),
        openid=user.openid,
        camp_slug=slug,
        channel="free",
        amount_cents=0,
        original_cents=cfg["original_price_cents"],
        status="paid",
        client_platform=client_platform,
    )
    db.add(order)
    db.flush()
    enrollment = CampEnrollment(
        openid=user.openid,
        camp_slug=slug,
        status="onboarding",
        channel="free",
        order_id=order.id,
        last_active_at=utc_now(),
    )
    db.add(enrollment)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = get_enrollment(db, user.openid, slug)
        if existing is not None:
            return existing, False
        raise
    db.refresh(enrollment)
    return enrollment, True


def redeem_camp_code(
    db: Session,
    user: User,
    raw_code: str,
    *,
    slug: Optional[str] = CAMP_SLUG,
    client_platform: Optional[str] = None,
    allow_idempotent_enrolled: bool = False,
) -> tuple[CampEnrollment, bool]:
    code = (raw_code or "").strip().upper()
    if slug is not None:
        existing = get_enrollment(db, user.openid, slug)
        if existing is not None:
            if allow_idempotent_enrolled:
                return existing, False
            raise CampRedeemError("你已报名过该训练营，无需重复兑换")

    row = (
        db.query(CampRedeemCode)
        .filter(CampRedeemCode.code == code)
        .with_for_update()
        .first()
    )
    if row is None or row.used_by is not None or not has_camp(row.camp_slug):
        raise CampRedeemError("兑换码无效或已被使用")
    if slug is not None and row.camp_slug != slug:
        raise CampRedeemError("兑换码无效或已被使用")

    target_slug = row.camp_slug
    existing = get_enrollment(db, user.openid, target_slug)
    if existing is not None:
        if allow_idempotent_enrolled:
            return existing, False
        raise CampRedeemError("你已报名过该训练营，无需重复兑换")

    cfg = get_camp_settings(db, target_slug)
    if not cfg["enabled"]:
        raise CampRedeemError("该训练营暂未开放兑换")
    if (cfg["release_status"] == "coming_soon" or (cfg["public"] and cfg["is_scheduled_future"])) and not is_allowlisted(user, cfg["allowlist"]):
        raise CampRedeemError("该训练营尚未正式开放，敬请期待")

    now = utc_now()
    row.used_by = user.openid
    row.used_at = now
    order = CampOrder(
        order_no=generate_order_no(),
        openid=user.openid,
        camp_slug=target_slug,
        channel="redeem",
        amount_cents=0,
        original_cents=cfg["original_price_cents"],
        redeem_code=code,
        status="paid",
        client_platform=client_platform,
    )
    db.add(order)
    db.flush()
    enrollment = CampEnrollment(
        openid=user.openid,
        camp_slug=target_slug,
        status="onboarding",
        channel="redeem",
        order_id=order.id,
        last_active_at=now,
    )
    db.add(enrollment)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = get_enrollment(db, user.openid, target_slug)
        if existing is not None and allow_idempotent_enrolled:
            return existing, False
        raise CampRedeemError("兑换码无效或已被使用")
    db.refresh(enrollment)
    return enrollment, True


def get_or_create_day_progress(db: Session, enrollment_id: int, day: int) -> CampDayProgress:
    row = (
        db.query(CampDayProgress)
        .filter(CampDayProgress.enrollment_id == enrollment_id, CampDayProgress.day == day)
        .first()
    )
    if row is not None:
        return row
    row = CampDayProgress(
        enrollment_id=enrollment_id,
        day=day,
        steps_json="{}",
        started_at=utc_now(),
    )
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        row = (
            db.query(CampDayProgress)
            .filter(CampDayProgress.enrollment_id == enrollment_id, CampDayProgress.day == day)
            .one()
        )
    return row


def mark_step_done(
    db: Session,
    enrollment_id: int,
    day: int,
    step: str,
    *,
    score: Optional[int] = None,
    meta: Optional[dict[str, Any]] = None,
) -> CampDayProgress:
    prog = get_or_create_day_progress(db, enrollment_id, day)
    steps = _load_json(prog.steps_json, {})
    entry: dict[str, Any] = {"done_at": utc_now().isoformat() + "Z"}
    if score is not None:
        entry["score"] = int(score)
    if meta:
        entry["meta"] = meta
    steps[step] = entry
    prog.steps_json = json.dumps(steps, ensure_ascii=False)
    if prog.started_at is None:
        prog.started_at = utc_now()
    db.flush()
    return prog


def _strip_slots(text: str) -> str:
    return text.replace("[[", "").replace("]]", "")


def build_review_items(db: Session, enrollment: CampEnrollment, day: int) -> list[dict[str, Any]]:
    slug = enrollment.camp_slug or CAMP_SLUG
    camp = get_camp(slug)
    city, _ = resolve_context(camp, enrollment.destination)
    if day == 1:
        day0 = get_camp_day(slug, 0, city)
        return [
            {
                "id": ls["id"],
                "en": ls["en"],
                "zh": ls["zh"],
                "hint_zh": ls["when_zh"],
            }
            for ls in day0["lifesavers"]
        ]

    if 2 <= day <= 6:
        prev_day = get_camp_day(slug, day - 1, city)
        exprs = prev_day["expressions"]
        attempts = (
            db.query(CampAttempt)
            .filter(
                CampAttempt.enrollment_id == enrollment.id,
                CampAttempt.day == day - 1,
            )
            .order_by(CampAttempt.id.desc())
            .all()
        )
        weak_ids: list[str] = []
        for att in attempts:
            if att.correct is False or att.skipped or (att.score is not None and att.score < 75):
                # Map speaking/listening item index to that day's expression when possible.
                m = re.match(r"^d\d+[ls](\d+)$", att.item_id)
                if m:
                    idx = (int(m.group(1)) - 1) % len(exprs)
                    eid = exprs[idx]["id"]
                    if eid not in weak_ids:
                        weak_ids.append(eid)
                elif att.item_id.startswith(f"d{day - 1}e") and att.item_id not in weak_ids:
                    weak_ids.append(att.item_id)

        by_id = {e["id"]: e for e in exprs}
        chosen: list[dict[str, Any]] = []
        seen: set[str] = set()
        for eid in weak_ids:
            if eid in by_id and eid not in seen:
                seen.add(eid)
                chosen.append(by_id[eid])
        for e in exprs:
            if len(chosen) >= 6:
                break
            if e["id"] not in seen:
                seen.add(e["id"])
                chosen.append(e)
        return [
            {
                "id": e["id"],
                "en": _strip_slots(e["en"]),
                "zh": _strip_slots(e["zh"]),
                "hint_zh": e["function_zh"],
            }
            for e in chosen[:6]
        ]

    if day == 7:
        expr_list = all_camp_expressions(slug, city)
        expr_by_id = {e["id"]: e for e in expr_list}
        day_exprs: dict[int, list[dict[str, Any]]] = {}
        for e in expr_list:
            day_exprs.setdefault(e["day"], []).append(e)

        attempts = (
            db.query(CampAttempt)
            .filter(
                CampAttempt.enrollment_id == enrollment.id,
                CampAttempt.day.between(1, 6),
            )
            .order_by(CampAttempt.id.desc())
            .all()
        )
        chosen: list[dict[str, Any]] = []
        seen: set[str] = set()
        for att in attempts:
            if not (att.correct is False or att.skipped or (att.score is not None and att.score < 75)):
                continue
            target: Optional[dict[str, Any]] = None
            if att.item_id in expr_by_id:
                target = expr_by_id[att.item_id]
            else:
                m = re.match(r"^d(\d+)[ls](\d+)$", att.item_id)
                if m:
                    d_num = int(m.group(1))
                    idx = int(m.group(2)) - 1
                    pool = day_exprs.get(d_num) or []
                    if pool:
                        target = pool[idx % len(pool)]
            if target and target["id"] not in seen:
                seen.add(target["id"])
                chosen.append(target)
                if len(chosen) >= 6:
                    break

        for d_num in range(1, 7):
            if len(chosen) >= 6:
                break
            pool = day_exprs.get(d_num) or []
            if pool and pool[0]["id"] not in seen:
                seen.add(pool[0]["id"])
                chosen.append(pool[0])

        return [
            {
                "id": e["id"],
                "en": _strip_slots(e["en"]),
                "zh": _strip_slots(e["zh"]),
                "hint_zh": f"Day{e['day']} · {e['function_zh']}",
            }
            for e in chosen[:6]
        ]

    return []


def compute_baseline_summary(db: Session, enrollment: CampEnrollment) -> dict[str, Any]:
    slug = enrollment.camp_slug or CAMP_SLUG
    camp = get_camp(slug)
    city, _ = resolve_context(camp, enrollment.destination)
    day0 = get_camp_day(slug, 0, city)
    speak_ids = [item["id"] for item in day0["baseline_speaking"]]
    listen_ids = [item["id"] for item in day0["baseline_listening"]]

    attempts = (
        db.query(CampAttempt)
        .filter(CampAttempt.enrollment_id == enrollment.id, CampAttempt.day == 0)
        .order_by(CampAttempt.id.asc())
        .all()
    )
    latest_speak: dict[str, CampAttempt] = {}
    latest_listen: dict[str, CampAttempt] = {}
    for att in attempts:
        if att.step == "baseline_speak" and att.item_id in speak_ids:
            latest_speak[att.item_id] = att
        elif att.step == "baseline_listen" and att.item_id in listen_ids:
            latest_listen[att.item_id] = att

    speak_scores = [int(latest_speak[iid].score or 0) if iid in latest_speak else 0 for iid in speak_ids]
    speak_avg = round(sum(speak_scores) / max(1, len(speak_ids)))
    listen_correct = sum(1 for iid in listen_ids if iid in latest_listen and latest_listen[iid].correct)
    listen_pct = round(listen_correct / max(1, len(listen_ids)) * 100)
    score = round(0.6 * speak_avg + 0.4 * listen_pct)
    scenes_ready = sum(
        1 for iid in speak_ids if iid in latest_speak and not latest_speak[iid].skipped and (latest_speak[iid].score or 0) >= 75
    )
    return {
        "speak_avg": speak_avg,
        "listen_pct": listen_pct,
        "score": score,
        "scenes_ready": scenes_ready,
        "scenes_total": 7,
    }


def compute_final_summary(
    db: Session,
    enrollment: CampEnrollment,
    dims: dict[str, int],
) -> dict[str, Any]:
    task = max(0, min(100, int(dims.get("task", 0))))
    intel = max(0, min(100, int(dims.get("intel", 0))))
    resp = max(0, min(100, int(dims.get("resp", 0))))
    fluency = max(0, min(100, int(dims.get("fluency", 0))))
    total = round(0.4 * task + 0.25 * intel + 0.2 * resp + 0.15 * fluency)
    level = "excellent" if total >= 85 else ("pass" if total >= 70 else "retry")

    passed_days = {
        row.day
        for row in db.query(CampRoleplaySession)
        .filter(
            CampRoleplaySession.enrollment_id == enrollment.id,
            CampRoleplaySession.day.between(1, 6),
            CampRoleplaySession.passed.is_(True),
        )
        .all()
    }
    scenes_ready = len(passed_days) + (1 if level != "retry" else 0)

    slug = enrollment.camp_slug or CAMP_SLUG
    camp = get_camp(slug)
    city, _ = resolve_context(camp, enrollment.destination)
    exprs = all_camp_expressions(slug, city)
    expr_by_id = {e["id"]: e for e in exprs}
    day_exprs: dict[int, list[dict[str, Any]]] = {}
    for e in exprs:
        day_exprs.setdefault(e["day"], []).append(e)

    attempts = (
        db.query(CampAttempt)
        .filter(
            CampAttempt.enrollment_id == enrollment.id,
            CampAttempt.day.between(1, 6),
            CampAttempt.step.in_(["speak", "listen", "review"]),
        )
        .all()
    )
    scored_pool: list[tuple[int, dict[str, Any]]] = []
    seen_ids: set[str] = set()
    for att in sorted(attempts, key=lambda a: (int(a.score or 0), a.id)):
        target: Optional[dict[str, Any]] = None
        if att.item_id in expr_by_id:
            target = expr_by_id[att.item_id]
        else:
            m = re.match(r"^d(\d+)[ls](\d+)$", att.item_id)
            if m:
                pool = day_exprs.get(int(m.group(1))) or []
                if pool:
                    target = pool[(int(m.group(2)) - 1) % len(pool)]
        if target and target["id"] not in seen_ids:
            seen_ids.add(target["id"])
            scored_pool.append((int(att.score or 0), target))
            if len(scored_pool) >= 3:
                break

    for d_num in (4, 5, 6):
        if len(scored_pool) >= 3:
            break
        pool = day_exprs.get(d_num) or []
        fallback = pool[min(3, len(pool) - 1)] if pool else None
        if fallback and fallback["id"] not in seen_ids:
            seen_ids.add(fallback["id"])
            scored_pool.append((70, fallback))

    weak_items = [
        {"id": item["id"], "en": _strip_slots(item["en"]), "zh": _strip_slots(item["zh"]), "day": item["day"]}
        for _, item in scored_pool[:3]
    ]
    return {
        "task": task,
        "intel": intel,
        "resp": resp,
        "fluency": fluency,
        "total": total,
        "level": level,
        "scenes_ready": min(7, scenes_ready),
        "scenes_total": 7,
        "weak_items": weak_items,
    }


def grant_camp_completion_reward(db: Session, enrollment: CampEnrollment) -> int:
    """Grant 10 minutes AI conversation quota once on camp completion."""
    if enrollment.reward_granted_at is not None:
        return 0
    # Flush dirty enrollment fields (status='finished', finished_at) before lock_quota calls expire_all().
    db.flush()
    ensure_quota(db, enrollment.openid, commit=False)
    quota = lock_quota(db, enrollment.openid)
    db.refresh(enrollment)
    if enrollment.reward_granted_at is not None:
        return 0

    quota.balance_seconds += COMPLETE_REWARD_SECONDS
    quota.gifted_seconds += COMPLETE_REWARD_SECONDS
    db.add(
        QuotaTransaction(
            openid=enrollment.openid,
            kind="grant",
            amount_seconds=COMPLETE_REWARD_SECONDS,
            balance_after=quota.balance_seconds,
            note=f"camp:{enrollment.camp_slug or CAMP_SLUG}:complete",
        )
    )
    enrollment.reward_granted_at = utc_now()
    db.flush()
    return COMPLETE_REWARD_SECONDS


def parse_tasks_payload(raw: Optional[str]) -> tuple[dict[str, bool], dict[str, Any]]:
    data = _load_json(raw, {})
    if "tasks" in data and isinstance(data["tasks"], dict):
        tasks = {str(k): bool(v) for k, v in data["tasks"].items()}
        meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
        return tasks, meta
    tasks = {str(k): bool(v) for k, v in data.items()}
    return tasks, {}


def dump_tasks_payload(tasks: dict[str, bool], meta: Optional[dict[str, Any]] = None) -> str:
    return json.dumps({"tasks": tasks, "meta": meta or {}}, ensure_ascii=False)


def final_retake_allowed(enrollment: CampEnrollment, now: Optional[datetime] = None) -> bool:
    return False
