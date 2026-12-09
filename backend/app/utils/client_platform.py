"""Client platform detection (iOS / Android / Web / WeChat) & study platform tracking."""
from datetime import datetime, timedelta, timezone
import json
import re
from typing import Optional

from fastapi import Request
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models.user import User

VALID_PLATFORMS = ("ios", "android", "web", "wechat")
_VALID_PLATFORM_SET = frozenset(VALID_PLATFORMS)
_VERSION_RE = re.compile(r"^[0-9A-Za-z._-]{1,32}$")

STUDY_POST_PATH_PREFIXES = (
    "/api/v1/learn/session",
    "/api/v1/learn/progress",
    "/api/v1/learn/report",
    "/api/v1/review/complete",
    "/api/v1/quiz/generate",
    "/api/v1/quiz/submit",
    "/api/v1/memory/checkpoint",
    "/api/v1/speaking/sessions",
    "/api/v1/conversation/sessions",
    "/api/v1/conversation/token",
    "/api/v1/conversation/session-end",
)
STUDY_EXCLUDED_PATHS = frozenset({"/api/v1/conversation/sessions/terminate"})


def normalize_platform(value: Optional[str]) -> Optional[str]:
    """Normalize a client platform identifier into a canonical lowercase key."""
    if not isinstance(value, str):
        return None
    normalized = value.strip().lower()
    if normalized in _VALID_PLATFORM_SET:
        return normalized
    return None


def detect_client_platform(
    request: Request,
    *,
    default: Optional[str] = None,
) -> Optional[str]:
    """Detect whether an HTTP request originated from iOS, Android, Web, or WeChat."""
    explicit = normalize_platform(request.headers.get("x-client-platform"))
    if explicit is not None:
        return explicit

    origin = (request.headers.get("origin") or "").strip().lower()
    referer = (request.headers.get("referer") or "").strip().lower()
    ua = (request.headers.get("user-agent") or "").lower()

    if origin == "capacitor://localhost":
        return "ios"
    if origin in {"https://localhost", "http://localhost"}:
        if "android" in ua:
            return "android"
        if any(token in ua for token in ("iphone", "ipad", "ipod")):
            return "ios"
        if "; wv" in ua:
            return "android"
    if "micromessenger" in ua and "miniprogram" in ua:
        return "wechat"
    if (
        origin.startswith(("https://easyspeak.amazingzz.xyz", "http://localhost:", "http://127.0.0.1:", "https://"))
        or referer.startswith("https://easyspeak.amazingzz.xyz")
    ):
        return "web"
    if any(token in ua for token in ("mozilla/", "safari/", "chrome/", "firefox/", "edg/")):
        return "web"
    return default


def parse_study_platforms(
    raw: Optional[str],
    *,
    last_platform: Optional[str] = None,
) -> list[str]:
    """Parse stored study platforms JSON into a deduplicated canonical list."""
    seen: list[str] = []
    if raw:
        try:
            loaded = json.loads(raw)
        except (TypeError, ValueError):
            loaded = None
        if isinstance(loaded, list):
            for item in loaded:
                normalized = normalize_platform(item)
                if normalized and normalized not in seen:
                    seen.append(normalized)
    canonical_last = normalize_platform(last_platform)
    if canonical_last and canonical_last not in seen:
        seen.insert(0, canonical_last)
    return seen


def serialize_study_platforms(platforms: list[str]) -> str:
    """Serialize deduplicated canonical platform keys as JSON."""
    return json.dumps(platforms, ensure_ascii=False)


def is_study_request(request: Request) -> bool:
    """Return True when the incoming request represents a learning/practice action."""
    if request.method.upper() != "POST":
        return False
    path = request.url.path
    if path in STUDY_EXCLUDED_PATHS:
        return False
    return any(path.startswith(prefix) for prefix in STUDY_POST_PATH_PREFIXES)


def record_study_platform(db: Session, user: User, request: Request) -> Optional[str]:
    """Record the platform used for a study action on User with a no-op fast path."""
    if not is_study_request(request):
        return None
    platform = detect_client_platform(request)
    if platform is None:
        return None

    existing_list = parse_study_platforms(user.study_platforms)
    updated = [platform] + [item for item in existing_list if item != platform]
    if normalize_platform(user.last_study_platform) == platform and existing_list == updated:
        return platform

    serialized = serialize_study_platforms(updated)
    try:
        db.query(User).filter(User.openid == user.openid).update(
            {
                "last_study_platform": platform,
                "study_platforms": serialized,
            },
            synchronize_session=False,
        )
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        return platform

    user.last_study_platform = platform
    user.study_platforms = serialized
    return platform


def _clean_version(value: Optional[str]) -> Optional[str]:
    if not isinstance(value, str):
        return None
    cleaned = value.strip()
    if not cleaned or not _VERSION_RE.fullmatch(cleaned):
        return None
    return cleaned


def _clean_build(value: Optional[object]) -> Optional[int]:
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = int(str(value).strip())
    except (TypeError, ValueError):
        return None
    if parsed < 0 or parsed > 1_000_000_000:
        return None
    return parsed


def record_client_version(
    db: Session,
    user: User,
    request: Request,
    *,
    platform_override: Optional[str] = None,
    native_version: Optional[str] = None,
    native_build: Optional[int] = None,
    ota_version: Optional[str] = None,
    web_version: Optional[str] = None,
    now: Optional[datetime] = None,
) -> None:
    """Persist reported client base/OTA/Web version with platform isolation."""
    platform = normalize_platform(platform_override) or detect_client_platform(request)
    header_app_ver = _clean_version(request.headers.get("x-client-app-version"))
    clean_native_ver = _clean_version(native_version) or _clean_version(request.headers.get("x-client-native-version"))
    clean_native_build = (
        native_build
        if native_build is not None and not isinstance(native_build, bool) and native_build >= 0
        else _clean_build(request.headers.get("x-client-native-build"))
    )
    clean_ota_ver = _clean_version(ota_version) or _clean_version(request.headers.get("x-client-ota-version"))
    clean_web_ver = _clean_version(web_version)

    has_any_signal = bool(
        platform
        or clean_native_ver
        or clean_native_build is not None
        or clean_ota_ver
        or header_app_ver
        or clean_web_ver
    )
    if not has_any_signal:
        return

    updates: dict[str, object] = {}
    if platform and getattr(user, "last_client_platform", None) != platform:
        updates["last_client_platform"] = platform

    if platform in ("ios", "android"):
        if getattr(user, "client_native_platform", None) != platform:
            updates["client_native_platform"] = platform
        if clean_native_ver and getattr(user, "client_native_version", None) != clean_native_ver:
            updates["client_native_version"] = clean_native_ver
        if clean_native_build is not None and getattr(user, "client_native_build", None) != clean_native_build:
            updates["client_native_build"] = clean_native_build
        effective_ota = clean_ota_ver or header_app_ver
        if effective_ota and getattr(user, "client_ota_version", None) != effective_ota:
            updates["client_ota_version"] = effective_ota
    elif platform == "web":
        effective_web = clean_web_ver or header_app_ver
        if effective_web and getattr(user, "client_web_version", None) != effective_web:
            updates["client_web_version"] = effective_web

    now_utc = now or datetime.now(timezone.utc)
    if now_utc.tzinfo is None:
        now_utc = now_utc.replace(tzinfo=timezone.utc)

    existing_ts = getattr(user, "client_version_updated_at", None)
    if existing_ts is not None and existing_ts.tzinfo is None:
        existing_ts = existing_ts.replace(tzinfo=timezone.utc)
    stale_or_missing_ts = existing_ts is None or (now_utc - existing_ts) >= timedelta(minutes=30)

    if not updates and not stale_or_missing_ts:
        return

    updates["client_version_updated_at"] = now_utc
    try:
        db.query(User).filter(User.openid == user.openid).update(
            updates,
            synchronize_session=False,
        )
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        return

    for field_name, field_value in updates.items():
        setattr(user, field_name, field_value)
