"""Client platform detection (iOS / Android / Web / WeChat) & study platform tracking."""
import json
from typing import Optional

from fastapi import Request
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models.user import User

VALID_PLATFORMS = ("ios", "android", "web", "wechat")
_VALID_PLATFORM_SET = frozenset(VALID_PLATFORMS)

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
