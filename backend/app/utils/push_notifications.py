"""Server-side APNs dispatch for daily reminders and admin feedback replies."""
import asyncio
from datetime import datetime, time, timedelta, timezone
import logging
from typing import Any, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models.user import User, UserNotificationLog, UserPushToken
from app.utils.activity import SHANGHAI_TZ
from app.utils.apns import is_apns_configured, send_apns_notification
from app.utils.reminder_plan import build_reminder_plan, get_user_reminder_settings, to_naive_utc

logger = logging.getLogger("easyspeak.push")

DISPATCH_WINDOW_MINUTES = 10
STARTUP_DELAY = 15
CHECK_INTERVAL = 30

MORNING_FALLBACK_LINES = (
    "新的一天从开口说英语开始！今日实用主题已就绪，快来轻松聊两句吧～",
    "早安呀，今日生活口语新场景已经解锁，花几分钟把顺口表达装进口袋吧～",
    "今天的新主题已准时上线，带上咖啡挑几句顺口的表达练起来！",
    "早上好！今日英语新场景轻松又实用，碎片时间就能开启今天的练习～",
    "早安！新一天的好心情和地道英语都在路上了，快来打个卡吧～",
    "今日日常口语新主题已开启，只需 3 分钟就能轻松保持开口语感～",
    "早安～今天的新内容已经备好，一起来学几句马上能用得上的地道表达吧！",
)


def _date_fallback_index(date_str: str) -> int:
    parts = (date_str or "").split("-")
    y = int(parts[0]) if len(parts) > 0 and parts[0].isdigit() else 2026
    m = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 1
    d = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else 1
    return abs(y * 372 + m * 31 + d) % len(MORNING_FALLBACK_LINES)


def build_morning_push_copy(day: dict) -> tuple[str, str]:
    """Build 09:00 daily theme notification title & body matching client reminders.ts."""
    theme_zh = (day.get("theme_zh") or "").strip()
    if theme_zh:
        raw_intro = (day.get("introduction") or "").strip()
        if raw_intro:
            compact = (
                f"{raw_intro[:51].rstrip('，、；：,.;: ')}…"
                if len(raw_intro) > 52
                else raw_intro
            )
            ended = compact if compact.endswith(("。", "！", "？", "!", "?", "~", "～", "…")) else f"{compact}。"
            return f"今日新主题：{theme_zh}", f"{ended}快来轻松开口练一练吧～"
        category_zh = (day.get("category_zh") or "").strip()
        if category_zh:
            return (
                f"今日新主题：{theme_zh}",
                f"今天带你走进{category_zh}的「{theme_zh}」场景，一起来解锁地道又顺口的日常表达吧～",
            )
        return (
            f"今日新主题：{theme_zh}",
            f"今天一起来聊聊「{theme_zh}」，顺口又实用的地道表达已经准备好啦，快来打卡吧～",
        )
    idx = _date_fallback_index(str(day.get("date") or ""))
    return "早安！EasySpeak 今日新主题已解锁", MORNING_FALLBACK_LINES[idx]


def build_personal_push_copy(plan: dict) -> Optional[dict]:
    """Compute real-time notification copy at send time from live check-in & AI state."""
    cfg = plan.get("settings") or {}
    days = plan.get("days") or []
    today_day = days[0] if days else {}
    theme_zh = (today_day.get("theme_zh") or "").strip()
    theme_tag = f"「{theme_zh}」" if theme_zh else ""

    if plan.get("checked_in_today"):
        if not cfg.get("ai_practice_reminder_enabled", True) or plan.get("practiced_ai_today"):
            return None
        body = (
            f"趁热用刚学的「{theme_zh}」地道表达和 AI 开口聊 2 分钟，把输入真正变成口语。"
            if theme_zh
            else "刚学完的表达趁热开口说一遍印象最深，去场景实战轻松聊一局吧。"
        )
        return {
            "kind": "ai_practice",
            "route": "/conversation",
            "title": "今日打卡已完成，来场 AI 场景实战？",
            "body": body,
        }

    if not cfg.get("evening_nudge_enabled", True):
        return None

    consecutive = plan.get("consecutive_checkin_days") or 0
    days_since = plan.get("days_since_last_checkin")

    if days_since is not None and days_since >= 2:
        if days_since == 2:
            return {
                "kind": "streak_broken",
                "route": "/",
                "title": "昨天错过了打卡，今天重新找回节奏吧",
                "body": f"今天的新主题{theme_tag}只要 3 分钟，随时回来开启新一轮连胜。",
            }
        # Avoid daily nudges for long-inactive users beyond day 7, keeping gentle 14/21/30d checkpoints.
        if days_since > 7 and days_since not in (14, 21, 30):
            return None
        missed_days = days_since - 1
        title = (
            "好久没开口练英语啦，今天花 3 分钟热热身吧"
            if missed_days >= 6
            else f"已经 {missed_days} 天没来打卡啦，随时欢迎回来"
        )
        return {
            "kind": "inactive_nudge",
            "route": "/",
            "title": title,
            "body": f"不用有压力，花 3 分钟学完今日{theme_tag or '实用表达'}，轻松找回开口语感。",
        }

    if consecutive >= 1:
        if consecutive == 1:
            return {
                "kind": "streak_guard",
                "route": "/",
                "title": "昨天开了个好头，今天续上第 2 天吧",
                "body": f"花 3 分钟完成{theme_tag or '今日学习'}，点亮连续 2 天打卡记录。",
            }
        return {
            "kind": "streak_guard",
            "route": "/",
            "title": f"已连续打卡 {consecutive} 天，今晚别断签哦",
            "body": f"只需 3 分钟学完{theme_tag or '今日新内容'}，就能达成连续 {consecutive + 1} 天记录！",
        }

    return {
        "kind": "daily_checkin",
        "route": "/",
        "title": "到你设定的英语打卡时间啦",
        "body": f"花 3 分钟体验{f'今日主题「{theme_zh}」' if theme_zh else '今日新鲜口语主题'}，顺手领走对话时长奖励。",
    }


def _compact_push_text(raw: Optional[str], max_len: int = 60) -> str:
    cleaned = " ".join((raw or "").split()).strip()
    if len(cleaned) <= max_len:
        return cleaned
    return cleaned[: max_len - 1].rstrip("，、；：,.;: ") + "…"


def dispatch_push_to_user(
    db: Session,
    openid: str,
    *,
    kind: str,
    title: str,
    body: str,
    route: str = "/",
    dispatch_key: Optional[str] = None,
    collapse_id: Optional[str] = None,
    log_notification: bool = True,
    extra: Optional[dict[str, Any]] = None,
    now: Optional[datetime] = None,
) -> dict:
    """Deliver an iOS APNs notification to all active device tokens of `openid`."""
    if not is_apns_configured():
        return {"sent": 0, "skipped": "apns_not_configured"}

    tokens = (
        db.query(UserPushToken)
        .filter(
            UserPushToken.openid == openid,
            UserPushToken.platform == "ios",
            UserPushToken.is_active.is_(True),
        )
        .order_by(UserPushToken.updated_at.desc(), UserPushToken.id.desc())
        .all()
    )
    if not tokens:
        return {"sent": 0, "skipped": "no_active_tokens"}

    now_naive = to_naive_utc(now or datetime.now(timezone.utc))
    claimed_log: Optional[UserNotificationLog] = None

    if dispatch_key:
        claimed_log = UserNotificationLog(
            openid=openid,
            kind=kind[:32],
            title=title[:200],
            body=body,
            scheduled_at=now_naive,
            status="sending",
            platform="ios",
            delivery_channel="apns",
            dispatch_key=dispatch_key[:96],
            created_at=now_naive,
            updated_at=now_naive,
        )
        db.add(claimed_log)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            return {"sent": 0, "skipped": "already_dispatched"}

    sent = 0
    invalidated = 0
    last_reason: Optional[str] = None
    for token_row in tokens:
        result = send_apns_notification(
            token_row.token,
            title=title,
            body=body,
            route=route,
            kind=kind,
            apns_env=token_row.apns_env,
            collapse_id=collapse_id,
            extra=extra,
        )
        token_row.updated_at = now_naive
        if result.ok:
            sent += 1
            token_row.last_sent_at = now_naive
            token_row.last_error = None
        else:
            last_reason = result.reason
            token_row.last_error = (result.reason or f"http_{result.status_code}")[:120]
            if result.invalid_token:
                invalidated += 1
                token_row.is_active = False

    if claimed_log is not None:
        if sent > 0:
            claimed_log.status = "delivered"
            claimed_log.updated_at = now_naive
        elif invalidated == len(tokens):
            claimed_log.status = "failed"
            claimed_log.updated_at = now_naive
        else:
            # All failures were transient; release dispatch_key so next tick can retry.
            db.delete(claimed_log)
    elif sent > 0 and log_notification:
        db.add(UserNotificationLog(
            openid=openid,
            kind=kind[:32],
            title=title[:200],
            body=body,
            scheduled_at=now_naive,
            status="delivered",
            platform="ios",
            delivery_channel="apns",
            created_at=now_naive,
            updated_at=now_naive,
        ))

    db.commit()
    return {
        "sent": sent,
        "invalidated": invalidated,
        "last_reason": last_reason,
    }


def dispatch_due_apns_reminders(
    db: Session,
    *,
    now: Optional[datetime] = None,
) -> dict:
    """Scan enabled iOS APNs users and dispatch due 09:00 or personal reminders."""
    if not is_apns_configured():
        return {"checked": 0, "sent": 0, "skipped": "apns_not_configured"}

    now_utc = now or datetime.now(timezone.utc)
    if now_utc.tzinfo is None:
        now_utc = now_utc.replace(tzinfo=timezone.utc)
    now_sh = now_utc.astimezone(SHANGHAI_TZ)
    today_date = now_sh.date()
    today_str = today_date.isoformat()

    users = (
        db.query(User)
        .join(UserPushToken, UserPushToken.openid == User.openid)
        .filter(
            User.reminder_enabled.is_(True),
            UserPushToken.platform == "ios",
            UserPushToken.is_active.is_(True),
        )
        .distinct()
        .all()
    )

    stats = {"checked": len(users), "morning_sent": 0, "evening_sent": 0}
    for user in users:
        cfg = get_user_reminder_settings(user)
        try:
            hh, mm = (int(p) for p in cfg["reminder_time"].split(":"))
            morning_dt = datetime.combine(today_date, time(hh, mm), tzinfo=SHANGHAI_TZ)
        except Exception:
            morning_dt = datetime.combine(today_date, time(9, 0), tzinfo=SHANGHAI_TZ)
        morning_due = cfg["morning_reminder_enabled"] and (
            morning_dt <= now_sh < morning_dt + timedelta(minutes=DISPATCH_WINDOW_MINUTES)
        )

        try:
            eh, em = (int(p) for p in cfg["evening_nudge_time"].split(":"))
            evening_dt = datetime.combine(today_date, time(eh, em), tzinfo=SHANGHAI_TZ)
        except Exception:
            evening_dt = datetime.combine(today_date, time(20, 30), tzinfo=SHANGHAI_TZ)
        evening_due = (
            evening_dt <= now_sh < evening_dt + timedelta(minutes=DISPATCH_WINDOW_MINUTES)
        )

        if not (morning_due or evening_due):
            continue

        plan = build_reminder_plan(db, user)
        days = plan.get("days") or []
        today_day = days[0] if days else {"date": today_str}
        days_since = plan.get("days_since_last_checkin")

        if morning_due and not plan.get("checked_in_today"):
            if days_since is None or days_since <= 14:
                m_title, m_body = build_morning_push_copy(today_day)
                res = dispatch_push_to_user(
                    db,
                    user.openid,
                    kind="morning_theme",
                    title=m_title,
                    body=m_body,
                    route="/",
                    dispatch_key=f"apns:morning:{user.openid}:{today_str}",
                    collapse_id=f"morning-{today_str}",
                    now=now_utc,
                )
                stats["morning_sent"] += res.get("sent", 0)

        if evening_due:
            personal = build_personal_push_copy(plan)
            if personal is not None:
                res = dispatch_push_to_user(
                    db,
                    user.openid,
                    kind=personal["kind"],
                    title=personal["title"],
                    body=personal["body"],
                    route=personal["route"],
                    dispatch_key=f"apns:evening:{user.openid}:{today_str}",
                    collapse_id=f"evening-{today_str}",
                    now=now_utc,
                )
                stats["evening_sent"] += res.get("sent", 0)

    return stats


async def apns_reminder_loop() -> None:
    """Background loop evaluating due APNs reminders from live DB state."""
    await asyncio.sleep(STARTUP_DELAY)
    while True:
        try:
            if is_apns_configured():
                def _run_once():
                    with SessionLocal() as db:
                        return dispatch_due_apns_reminders(db)

                await asyncio.to_thread(_run_once)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception("APNs reminder loop tick failed: %s", exc)
        await asyncio.sleep(CHECK_INTERVAL)


def notify_user_feedback_reply(
    openid: str,
    *,
    feedback_id: int,
    event_type: str,
    text: Optional[str] = None,
    has_images: bool = False,
    reward_minutes: Optional[int] = None,
    message_id: Optional[int] = None,
) -> None:
    """Background task pushing an admin feedback reply/decision immediately to iOS."""
    if not is_apns_configured():
        return
    compact = _compact_push_text(text)
    if event_type == "accepted":
        mins = max(1, int(reward_minutes or 10))
        title = f"反馈已采纳 · 获赠 {mins} 分钟对话额度"
        body = compact or f"感谢你的宝贵建议，已为你发放 {mins} 分钟 AI 对话额度，点击查看详情。"
    elif event_type == "rejected":
        title = "管理员处理了你的意见反馈"
        body = compact or "你的反馈已有最新处理结果，点击查看详情。"
    else:
        title = "管理员回复了你的意见反馈"
        body = compact or ("管理员发送了图片回复，点击查看详情。" if has_images else "你的反馈有新回复，点击查看详情。")

    dispatch_key = (
        f"apns:feedback:{feedback_id}:msg:{message_id}"
        if message_id is not None
        else f"apns:feedback:{feedback_id}:{event_type}"
    )
    try:
        with SessionLocal() as db:
            dispatch_push_to_user(
                db,
                openid,
                kind="feedback_reply",
                title=title,
                body=body,
                route=f"/settings?feedback={feedback_id}",
                dispatch_key=dispatch_key,
                collapse_id=f"feedback-{feedback_id}",
                extra={"feedback_id": feedback_id},
            )
    except Exception as exc:
        logger.warning("Failed sending feedback APNs push feedback_id=%s err=%s", feedback_id, exc)
