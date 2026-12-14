"""Bark webhook notifications for administrator registration & check-in alerts."""
from dataclasses import dataclass
from datetime import datetime
import logging
import time
from typing import Literal, Optional
from urllib.parse import unquote, urlsplit, urlunsplit

from fastapi import BackgroundTasks
import httpx
from sqlalchemy import func
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.app_setting import AppSetting
from app.models.checkin import LearningCheckIn
from app.models.user import User
from app.utils.activity import SHANGHAI_TZ
from app.utils.provider import mask_secret, set_setting
from app.utils.user_identity import mask_email, mask_openid

logger = logging.getLogger("easyspeak.bark")

BARK_DEFAULT_GROUP = "EasySpeak"
BARK_ICON_URL = "https://easyspeak.amazingzz.xyz/icons/app-20261106-192.png"
BARK_ADMIN_URL = "https://easyspeak.amazingzz.xyz/admin"

BARK_SETTING_ENABLED = "bark.enabled"
BARK_SETTING_URL = "bark.url"
BARK_SETTING_NOTIFY_REGISTER = "bark.notify_register"
BARK_SETTING_NOTIFY_CHECKIN = "bark.notify_checkin"
BARK_SETTING_GROUP = "bark.group"

_BARK_SETTING_KEYS = (
    BARK_SETTING_ENABLED,
    BARK_SETTING_URL,
    BARK_SETTING_NOTIFY_REGISTER,
    BARK_SETTING_NOTIFY_CHECKIN,
    BARK_SETTING_GROUP,
)
_PLACEHOLDER_TAILS = frozenset({"这里改成你自己的推送内容", "推送内容"})
_METADATA_HOSTS = frozenset({"169.254.169.254", "metadata.google.internal"})
_PLATFORM_LABELS = {
    "ios": "iOS",
    "android": "Android",
    "web": "Web",
    "wechat": "小程序",
}


@dataclass(frozen=True)
class BarkConfig:
    enabled: bool
    url: str
    notify_register: bool
    notify_checkin: bool
    group: str
    source: Literal["database", "env", "default"]


def _parse_bool(raw: Optional[str], default: bool) -> bool:
    if raw is None:
        return default
    norm = raw.strip().lower()
    if norm in {"1", "true", "yes", "on"}:
        return True
    if norm in {"0", "false", "no", "off"}:
        return False
    return default


def validate_bark_url(raw: str) -> str:
    """Validate and normalize a Bark push endpoint URL containing a device key."""
    text = (raw or "").strip().rstrip("/")
    if not text:
        raise ValueError("Bark 推送地址不能为空")
    if any(ord(ch) < 32 or ord(ch) == 127 or ch.isspace() for ch in text):
        raise ValueError("Bark 推送地址格式无效，不能包含空格或控制字符")

    parsed = urlsplit(text)
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("请填写以 http:// 或 https:// 开头的有效 Bark 推送地址")
    if parsed.hostname.lower() in _METADATA_HOSTS:
        raise ValueError("不允许使用该 Bark 推送主机地址")

    segments = [seg for seg in parsed.path.split("/") if seg]
    while segments and (segments[-1] in _PLACEHOLDER_TAILS or unquote(segments[-1]) in _PLACEHOLDER_TAILS):
        segments.pop()

    if not segments:
        raise ValueError("请填写包含设备 Key 的完整 Bark 推送地址，例如 https://api.day.app/你的Key")

    clean_path = "/" + "/".join(segments)
    return urlunsplit((scheme, parsed.netloc, clean_path, "", ""))


def mask_bark_url(url: str) -> str:
    """Mask the trailing device key segment while keeping host and prefix intact."""
    clean = (url or "").strip().rstrip("/")
    if not clean:
        return ""
    parsed = urlsplit(clean)
    segments = [seg for seg in parsed.path.split("/") if seg]
    if not segments:
        return clean
    segments[-1] = mask_secret(segments[-1])
    return urlunsplit((parsed.scheme, parsed.netloc, "/" + "/".join(segments), "", ""))


def resolve_bark_config(db: Optional[Session]) -> BarkConfig:
    """Resolve effective Bark configuration (DB AppSetting > .env > defaults)."""
    stored: dict[str, str] = {}
    if db is not None:
        try:
            rows = db.query(AppSetting).filter(AppSetting.key.in_(_BARK_SETTING_KEYS)).all()
            stored = {row.key: (row.value or "").strip() for row in rows}
        except SQLAlchemyError:
            stored = {}

    settings = get_settings()
    env_url = (settings.BARK_URL or "").strip().rstrip("/")
    url = (stored[BARK_SETTING_URL] if BARK_SETTING_URL in stored else env_url).strip().rstrip("/")

    enabled = _parse_bool(stored.get(BARK_SETTING_ENABLED), bool(settings.BARK_ENABLED))
    notify_register = _parse_bool(
        stored.get(BARK_SETTING_NOTIFY_REGISTER), bool(settings.BARK_NOTIFY_REGISTER)
    )
    notify_checkin = _parse_bool(
        stored.get(BARK_SETTING_NOTIFY_CHECKIN), bool(settings.BARK_NOTIFY_CHECKIN)
    )
    raw_group = stored[BARK_SETTING_GROUP] if BARK_SETTING_GROUP in stored else (settings.BARK_GROUP or "")
    group = raw_group.strip() or BARK_DEFAULT_GROUP

    if stored:
        source: Literal["database", "env", "default"] = "database"
    elif env_url:
        source = "env"
    else:
        source = "default"

    return BarkConfig(
        enabled=enabled,
        url=url,
        notify_register=notify_register,
        notify_checkin=notify_checkin,
        group=group,
        source=source,
    )


def save_bark_config(
    db: Session,
    *,
    enabled: Optional[bool] = None,
    url: Optional[str] = None,
    notify_register: Optional[bool] = None,
    notify_checkin: Optional[bool] = None,
    group: Optional[str] = None,
) -> BarkConfig:
    """Persist Bark settings into AppSetting and validate post-update invariants."""
    if url is not None:
        trimmed = url.strip()
        if trimmed == "":
            set_setting(db, BARK_SETTING_URL, None)
        else:
            set_setting(db, BARK_SETTING_URL, validate_bark_url(trimmed))

    if group is not None:
        trimmed_group = group.strip()
        if len(trimmed_group) > 64:
            raise ValueError("Bark 通知分组长度不能超过 64 个字符")
        set_setting(db, BARK_SETTING_GROUP, trimmed_group or None)

    if enabled is not None:
        set_setting(db, BARK_SETTING_ENABLED, "true" if enabled else "false")
    if notify_register is not None:
        set_setting(db, BARK_SETTING_NOTIFY_REGISTER, "true" if notify_register else "false")
    if notify_checkin is not None:
        set_setting(db, BARK_SETTING_NOTIFY_CHECKIN, "true" if notify_checkin else "false")

    db.flush()
    effective = resolve_bark_config(db)
    if effective.enabled and not effective.url:
        raise ValueError("请先填写有效的 Bark 推送地址再开启通知")
    return effective


def serialize_bark_config(cfg: BarkConfig) -> dict:
    """Serialize resolved Bark configuration without exposing raw device keys."""
    return {
        "enabled": cfg.enabled,
        "url_set": bool(cfg.url),
        "url_preview": mask_bark_url(cfg.url),
        "notify_register": cfg.notify_register,
        "notify_checkin": cfg.notify_checkin,
        "group": cfg.group,
        "source": cfg.source,
    }


def is_review_test_openid(openid: Optional[str]) -> bool:
    """Return True if openid belongs to the configured App Store review test phone."""
    if not openid:
        return False
    settings = get_settings()
    phone = (settings.REVIEW_TEST_PHONE or "").strip()
    code = (settings.REVIEW_TEST_CODE or "").strip()
    return bool(phone and code and openid == f"sms:{phone}")


def format_masked_account(openid: str, email: Optional[str] = None) -> tuple[str, str]:
    """Return (masked_account, channel_label) for admin Bark notification body."""
    if openid.startswith("sms:"):
        return mask_openid(openid).removeprefix("sms:"), "手机号"
    if openid.startswith("email:"):
        return (mask_email(email) or mask_openid(openid)), "邮箱"
    if openid.startswith("web_"):
        return openid, "访问码"
    display = mask_secret(openid) if len(openid) > 12 else openid
    return display, "微信"


def format_platform_label(platform: Optional[str]) -> str:
    """Map normalized client platform key to a concise human-readable label."""
    if not platform:
        return "未知端"
    return _PLATFORM_LABELS.get(platform.strip().lower(), "未知端")


def send_bark_notification(
    *,
    url: str,
    title: str,
    body: str,
    group: str = BARK_DEFAULT_GROUP,
    icon: str = BARK_ICON_URL,
    jump_url: Optional[str] = BARK_ADMIN_URL,
    timeout: float = 8.0,
) -> dict:
    """Deliver a Bark notification synchronously; never raises uncaught exceptions."""
    target = (url or "").strip().rstrip("/")
    if not target:
        return {"ok": False, "message": "Bark 推送地址未配置", "latency_ms": 0}

    payload: dict[str, str] = {
        "title": title,
        "body": body,
        "group": (group or "").strip() or BARK_DEFAULT_GROUP,
        "icon": icon,
    }
    if jump_url:
        payload["url"] = jump_url

    proxy = (get_settings().BARK_PROXY or "").strip() or None
    started = time.monotonic()
    masked = mask_bark_url(target)
    try:
        with httpx.Client(timeout=timeout, proxy=proxy) as client:
            resp = client.post(target, json=payload)
        latency_ms = max(0, int(round((time.monotonic() - started) * 1000)))
        if 200 <= resp.status_code < 300:
            try:
                data = resp.json()
            except ValueError:
                data = None
            if isinstance(data, dict) and "code" in data and data.get("code") != 200:
                msg = str(data.get("message") or f"Bark 返回异常状态 code={data.get('code')}")
                logger.warning("Bark delivery rejected target=%s msg=%s", masked, msg)
                return {"ok": False, "message": msg, "latency_ms": latency_ms}
            return {"ok": True, "message": "发送成功", "latency_ms": latency_ms}

        logger.warning("Bark delivery failed target=%s status=%s", masked, resp.status_code)
        return {"ok": False, "message": f"Bark 接口返回 HTTP {resp.status_code}", "latency_ms": latency_ms}
    except Exception as exc:
        latency_ms = max(0, int(round((time.monotonic() - started) * 1000)))
        logger.warning("Bark delivery error target=%s err=%s", masked, type(exc).__name__)
        return {"ok": False, "message": f"推送请求失败：{type(exc).__name__}", "latency_ms": latency_ms}


def schedule_bark_registration_notification(
    db: Session,
    background_tasks: BackgroundTasks,
    user: User,
) -> bool:
    """Schedule a Bark push after a new user commits; never raises."""
    try:
        if is_review_test_openid(user.openid):
            return False
        cfg = resolve_bark_config(db)
        if not (cfg.enabled and cfg.notify_register and cfg.url):
            return False

        total_users = db.query(func.count(User.openid)).scalar() or 1
        account, channel = format_masked_account(user.openid, email=user.email)
        platform_label = format_platform_label(user.register_platform)
        time_str = datetime.now(SHANGHAI_TZ).strftime("%H:%M")

        title = "EasySpeak 新用户注册"
        body = (
            f"账号：{account}（{channel}）\n"
            f"终端：{platform_label}\n"
            f"累计用户：第 {total_users} 位 · {time_str}"
        )
        background_tasks.add_task(
            send_bark_notification,
            url=cfg.url,
            title=title,
            body=body,
            group=cfg.group,
        )
        return True
    except Exception as exc:
        logger.warning("Failed scheduling Bark registration alert err=%s", type(exc).__name__)
        return False


def schedule_bark_checkin_notification(
    db: Session,
    background_tasks: BackgroundTasks,
    user: User,
    checkin: LearningCheckIn,
    *,
    theme_zh: Optional[str] = None,
    learn_type: Optional[str] = None,
) -> bool:
    """Schedule a Bark push after a new daily LearningCheckIn row commits; never raises."""
    try:
        if is_review_test_openid(user.openid):
            return False
        cfg = resolve_bark_config(db)
        if not (cfg.enabled and cfg.notify_checkin and cfg.url):
            return False

        today_checkins = (
            db.query(func.count(LearningCheckIn.id))
            .filter(LearningCheckIn.local_date == checkin.local_date)
            .scalar()
            or 1
        )
        account, _ = format_masked_account(user.openid, email=user.email)
        platform_label = format_platform_label(user.last_study_platform or user.register_platform)
        time_str = datetime.now(SHANGHAI_TZ).strftime("%H:%M")
        reward_minutes = max(1, round((checkin.reward_seconds or 0) / 60))
        lesson_suffix = "短语课" if learn_type == "phrase" else "单词课" if learn_type == "word" else ""
        clean_theme = (theme_zh or "").strip()
        theme_line = (
            f"主题：{clean_theme}{f'（{lesson_suffix}）' if lesson_suffix else ''}\n"
            if clean_theme
            else ""
        )

        title = "EasySpeak 完成今日打卡"
        body = (
            f"账号：{account}（{platform_label}）\n"
            f"{theme_line}"
            f"连续打卡：本周第 {checkin.streak_day} 天 · 奖励 +{reward_minutes} 分钟\n"
            f"今日第 {today_checkins} 位打卡 · {time_str}"
        )
        background_tasks.add_task(
            send_bark_notification,
            url=cfg.url,
            title=title,
            body=body,
            group=cfg.group,
        )
        return True
    except Exception as exc:
        logger.warning("Failed scheduling Bark check-in alert err=%s", type(exc).__name__)
        return False
