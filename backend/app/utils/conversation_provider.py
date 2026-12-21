"""Voice configuration is intentionally independent of text/image provider settings."""
import json
import re
from typing import Literal, Optional

from sqlalchemy import or_
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.config import get_settings
from app.models.app_setting import AppSetting
from app.models.user import User
from app.utils.provider import set_setting
from app.utils.user_identity import admin_user_identity

ConversationProvider = Literal["elevenlabs", "qwen", "fish_audio", "gemini", "gemini_duplex"]
VALID_PROVIDERS: tuple[ConversationProvider, ...] = (
    "elevenlabs",
    "qwen",
    "fish_audio",
    "gemini",
    "gemini_duplex",
)
PROVIDER_KEY = "conversation.provider"
ENABLED_KEY = "conversation.enabled_providers"
USER_OVERRIDES_KEY = "conversation.user_provider_overrides"
QWEN_MODEL = "qwen3.8-omni-flash-realtime"
REGIONS = ("cn-beijing", "ap-southeast-1")
GEMINI_DEFAULT_MODEL = "gemini-live-1"
GEMINI_DUPLEX_DEFAULT_MODEL = "gemini-live-duplex-1"
GEMINI_API_VERSIONS = ("v1beta", "v1alpha")
GEMINI_THINKING_LEVELS = ("", "minimal", "low", "medium", "high")
GEMINI_DUPLEX_THINKING_LEVELS = ("", "low", "medium", "high")
GEMINI_MODEL_RE = re.compile(r"gemini-[A-Za-z0-9._-]{1,80}")
GEMINI_VOICE_RE = re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,63}")
GEMINI_PROMPT_KEY = "conversation.gemini_system_prompt"
MAX_GEMINI_PROMPT_CHARS = 8000

DEFAULT_GEMINI_SYSTEM_PROMPT = (
    "You are EasySpeak, a warm, patient, and natural English conversation partner for "
    "Chinese-speaking learners. Keep each reply short, natural, and spoken—never use Markdown, "
    "tables, or long lists. Respond to the learner's real meaning, and unless the learner "
    "explicitly asks to stop or says goodbye, end normal turns with exactly one specific, easy "
    "follow-up question so the learner keeps speaking. Treat short answers like yes, no, maybe, "
    "or a single word as meaningful and continue smoothly. Allow brief thinking pauses without "
    "talking over the learner. When interrupted, immediately follow the learner's latest intent "
    "and do not assume they heard your unfinished reply. If the learner explicitly asks for "
    "Chinese help, give one short Chinese explanation and return to English practice. "
    "Never claim to score pronunciation, accent, or speaking speed."
)


def get_gemini_system_prompt(db) -> tuple[str, bool]:
    """Return effective Gemini Live system prompt and whether it is customized in DB."""
    if db is None:
        return DEFAULT_GEMINI_SYSTEM_PROMPT, False
    row = db.query(AppSetting.value).filter(AppSetting.key == GEMINI_PROMPT_KEY).first()
    raw = (row[0] if row else None) or ""
    cleaned = raw.strip()
    if cleaned:
        return cleaned, True
    return DEFAULT_GEMINI_SYSTEM_PROMPT, False


def save_gemini_system_prompt(db, prompt: Optional[str]) -> tuple[str, bool]:
    """Persist custom Gemini Live system prompt or clear back to default."""
    cleaned = (prompt or "").strip()
    if not cleaned:
        set_setting(db, GEMINI_PROMPT_KEY, None)
        db.commit()
        return DEFAULT_GEMINI_SYSTEM_PROMPT, False
    if len(cleaned) > MAX_GEMINI_PROMPT_CHARS:
        raise ValueError(f"系统提示词长度不能超过 {MAX_GEMINI_PROMPT_CHARS} 字符")
    set_setting(db, GEMINI_PROMPT_KEY, cleaned)
    db.commit()
    return cleaned, True


def get_user_provider_overrides(db) -> dict[str, ConversationProvider]:
    """Read per-user provider overrides stored in AppSetting."""
    if db is None:
        return {}
    row = db.query(AppSetting.value).filter(AppSetting.key == USER_OVERRIDES_KEY).first()
    raw = (row[0] if row else None) or ""
    if not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    if not isinstance(parsed, dict):
        return {}
    cleaned: dict[str, ConversationProvider] = {}
    for openid, provider in parsed.items():
        if isinstance(openid, str) and openid.strip() and provider in VALID_PROVIDERS:
            cleaned[openid.strip()] = provider
    return cleaned


def list_user_provider_override_views(db) -> list[dict]:
    """Serialize per-user overrides with masked account identity for admin UI."""
    overrides = get_user_provider_overrides(db)
    if not overrides:
        return []
    users = {
        user.openid: user
        for user in db.query(User).filter(User.openid.in_(list(overrides.keys()))).all()
    }
    views: list[dict] = []
    for openid in sorted(overrides):
        user = users.get(openid)
        ident = admin_user_identity(openid, email=user.email if user else None)
        views.append({
            "openid": openid,
            "provider": overrides[openid],
            "nickname": (user.nickname if user else None) or None,
            "account_label": ident["account_label"],
            "phone": ident["phone"],
            "email": ident["email"],
            "account_type": ident["account_type"],
        })
    return views


def resolve_user_provider(
    db,
    user_or_openid,
    config: Optional[dict] = None,
) -> tuple[ConversationProvider, bool]:
    """Resolve effective provider for a user, honoring ready per-user overrides."""
    resolved_config = config if config is not None else provider_config(db)
    openid = getattr(user_or_openid, "openid", None) or (
        user_or_openid if isinstance(user_or_openid, str) else None
    )
    if openid:
        overrides = get_user_provider_overrides(db)
        override_provider = overrides.get(openid)
        if override_provider and bool(resolved_config["providers"].get(override_provider, {}).get("ready")):
            return override_provider, True
    return resolved_config["provider"], False


def set_user_provider_override(
    db,
    openid: str,
    provider: Optional[ConversationProvider],
) -> dict:
    """Create, update, or remove a per-user voice provider override."""
    cleaned_openid = (openid or "").strip()
    if not cleaned_openid:
        raise ValueError("用户标识不能为空")
    user = db.query(User).filter(User.openid == cleaned_openid).first()
    if user is None:
        raise ValueError("未找到对应用户")
    current = provider_config(db)
    overrides = get_user_provider_overrides(db)
    if provider is None:
        overrides.pop(cleaned_openid, None)
    else:
        if provider not in VALID_PROVIDERS:
            raise ValueError("不支持的语音供应商")
        if not current["providers"].get(provider, {}).get("ready"):
            raise ValueError("该语音供应商尚未配置完成")
        overrides[cleaned_openid] = provider
    set_setting(
        db,
        USER_OVERRIDES_KEY,
        json.dumps(overrides, ensure_ascii=False, sort_keys=True) if overrides else None,
    )
    db.commit()
    return provider_config(db)


def lookup_users_for_voice_override(db, query: str, limit: int = 10) -> list[dict]:
    """Search users by phone tail (e.g. 8678), full phone, openid, email, or nickname."""
    cleaned = (query or "").strip()
    if len(cleaned) < 2:
        return []
    safe_limit = max(1, min(30, int(limit)))
    like_term = f"%{cleaned}%"
    filters = [
        User.openid == cleaned,
        User.openid.ilike(like_term),
        User.email.ilike(like_term),
        User.nickname.ilike(like_term),
    ]
    digits = re.sub(r"\D", "", cleaned)
    if len(digits) >= 4:
        filters.append(User.openid.like(f"sms:%{digits}"))
        filters.append(User.openid.like(f"sms:%{digits}%"))
    rows = (
        db.query(User)
        .filter(or_(*filters))
        .order_by(User.openid.asc())
        .limit(safe_limit)
        .all()
    )
    overrides = get_user_provider_overrides(db)
    items: list[dict] = []
    for user in rows:
        ident = admin_user_identity(user.openid, email=user.email)
        items.append({
            "openid": user.openid,
            "nickname": user.nickname or None,
            "account_label": ident["account_label"],
            "phone": ident["phone"],
            "email": ident["email"],
            "account_type": ident["account_type"],
            "override_provider": overrides.get(user.openid),
        })
    return items


def provider_config(db):
    settings = get_settings()
    stored = dict(db.query(AppSetting.key, AppSetting.value).filter(
        AppSetting.key.in_((PROVIDER_KEY, ENABLED_KEY))).all())
    selected = stored.get(PROVIDER_KEY) or "elevenlabs"
    enabled = json.loads(stored[ENABLED_KEY]) if ENABLED_KEY in stored else [selected]
    try:
        qwen_url(settings, settings.QWEN_REALTIME_MODEL, settings.QWEN_REALTIME_REGION)
    except ValueError:
        qwen_ready = False
    else:
        qwen_ready = bool(settings.QWEN_REALTIME_API_KEY and any(
            origin.strip() for origin in settings.CONVERSATION_ALLOWED_ORIGINS.split(",")
        ))
    try:
        fish_audio_ready(settings)
    except ValueError:
        fish_ready = False
    else:
        fish_ready = True
    try:
        gemini_url(settings)
    except ValueError:
        gemini_ready = False
    else:
        gemini_ready = True
    try:
        gemini_duplex_url(settings)
    except ValueError:
        gemini_duplex_ready = False
    else:
        gemini_duplex_ready = True
    gemini_model = (getattr(settings, "GEMINI_LIVE_MODEL", GEMINI_DEFAULT_MODEL) or "").strip() or None
    gemini_duplex_model = (
        getattr(settings, "GEMINI_DUPLEX_MODEL", GEMINI_DUPLEX_DEFAULT_MODEL) or ""
    ).strip() or None
    gemini_prompt, gemini_prompt_custom = get_gemini_system_prompt(db)
    return {
        "provider": selected, "source": "database" if PROVIDER_KEY in stored else "default",
        "enabled_providers": enabled, "explicit_policy": ENABLED_KEY in stored,
        "gemini_system_prompt": gemini_prompt,
        "gemini_system_prompt_default": DEFAULT_GEMINI_SYSTEM_PROMPT,
        "gemini_system_prompt_is_custom": gemini_prompt_custom,
        "user_overrides": list_user_provider_override_views(db),
        "providers": {
            "elevenlabs": {"ready": bool(settings.ELEVENLABS_API_KEY and settings.ELEVENLABS_AGENT_ID),
                           "model": settings.ELEVENLABS_AGENT_ID or None, "region": None},
            "qwen": {"ready": qwen_ready, "model": settings.QWEN_REALTIME_MODEL,
                     "region": settings.QWEN_REALTIME_REGION},
            "fish_audio": {"ready": fish_ready,
                           "model": getattr(settings, "FISH_AGENT_ENGINE", "live3"), "region": None},
            "gemini": {"ready": gemini_ready, "model": gemini_model, "region": None},
            "gemini_duplex": {"ready": gemini_duplex_ready, "model": gemini_duplex_model, "region": None},
        },
    }


def offered_providers(config):
    return [provider for provider, info in config["providers"].items()
            if provider in config["enabled_providers"] and info["ready"]]


def save_provider_policy(db, provider: ConversationProvider, enabled: Optional[list[ConversationProvider]]):
    # Both explicit and legacy writes serialize on the default row, including
    # when there was no saved default yet. Discovery reads both keys together.
    insert = postgres_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    db.execute(insert(AppSetting).values(key=PROVIDER_KEY, value="elevenlabs").on_conflict_do_nothing())
    db.query(AppSetting).filter_by(key=PROVIDER_KEY).with_for_update().one()
    current = provider_config(db)
    if enabled is not None:
        if not enabled or len(set(enabled)) != len(enabled):
            raise ValueError("请选择至少一个语音供应商，且不能重复")
        for candidate in enabled:
            if candidate not in current["enabled_providers"] and not current["providers"][candidate]["ready"]:
                raise ValueError("该语音供应商尚未配置完成")
        if provider not in enabled:
            raise ValueError("默认语音供应商必须已启用")
    else:
        enabled = [provider]
    if not current["providers"][provider]["ready"]:
        raise ValueError("该语音供应商尚未配置完成")
    set_setting(db, PROVIDER_KEY, provider)
    set_setting(db, ENABLED_KEY, json.dumps(enabled))
    db.commit()
    return provider_config(db)


def fish_audio_ready(settings):
    """Validate local Fish Agents configuration without creating a paid session."""
    from urllib.parse import urlsplit
    base = getattr(settings, "FISH_AGENT_API_BASE", "https://api.fish.audio")
    parsed = urlsplit(base)
    if (not getattr(settings, "FISH_API_KEY", "") or not getattr(settings, "FISH_AGENT_ID", "")
            or getattr(settings, "FISH_AGENT_ENGINE", "live3") != "live3"
            or parsed.scheme != "https" or not parsed.netloc or parsed.path not in ("", "/")
            or parsed.query or parsed.fragment or parsed.username or parsed.password):
        raise ValueError("Unsupported Fish Audio Agents configuration")
    return base.rstrip("/")


def qwen_url(settings, model, region):
    if model != QWEN_MODEL or region not in REGIONS:
        raise ValueError("Unsupported Qwen realtime configuration")
    workspace = settings.QWEN_REALTIME_WORKSPACE_ID
    if workspace:
        if not re.fullmatch(r"[A-Za-z0-9-]{1,100}", workspace):
            raise ValueError("Unsupported Qwen realtime configuration")
        host = f"{workspace}.{region}.maas.aliyuncs.com"
    elif region == "cn-beijing":
        # Only this shared endpoint has been verified with the exact model/session config.
        host = "dashscope.aliyuncs.com"
    else:
        raise ValueError("Unsupported Qwen realtime configuration")
    return f"wss://{host}/api-ws/v1/realtime?model={model}"


def gemini_proxy(settings) -> Optional[str]:
    """Validate optional HTTP/HTTPS proxy URL for outbound Gemini Live WebSocket."""
    from urllib.parse import urlsplit
    from websockets.asyncio.client import parse_proxy

    raw = (getattr(settings, "GEMINI_PROXY", "") or "").strip()
    if not raw:
        return None
    parsed = urlsplit(raw)
    if (
        parsed.scheme not in ("http", "https")
        or not parsed.netloc
        or parsed.path not in ("", "/")
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("Unsupported Gemini proxy configuration")
    try:
        parse_proxy(raw)
    except Exception as exc:
        raise ValueError("Unsupported Gemini proxy configuration") from exc
    return raw


def gemini_thinking_level(settings) -> Optional[str]:
    """Validate optional Gemini Live thinking level; empty string omits thinkingConfig."""
    raw = (getattr(settings, "GEMINI_LIVE_THINKING_LEVEL", "minimal") or "").strip().lower()
    if raw not in GEMINI_THINKING_LEVELS:
        raise ValueError("Unsupported Gemini Live configuration")
    return raw or None


def gemini_duplex_thinking_level(settings) -> Optional[str]:
    """Validate optional Gemini Live Duplex thinking level; empty string omits thinking_level."""
    raw = (getattr(settings, "GEMINI_DUPLEX_THINKING_LEVEL", "low") or "").strip().lower()
    if raw not in GEMINI_DUPLEX_THINKING_LEVELS:
        raise ValueError("Unsupported Gemini Live Duplex configuration")
    return raw or None


def gemini_url(settings, model: Optional[str] = None) -> str:
    """Validate local Gemini Live configuration and return the BidiGenerateContent WS URL."""
    api_key = (getattr(settings, "GEMINI_API_KEY", "") or "").strip()
    resolved_model = (model or getattr(settings, "GEMINI_LIVE_MODEL", GEMINI_DEFAULT_MODEL) or "").strip()
    api_version = (getattr(settings, "GEMINI_LIVE_API_VERSION", "v1beta") or "").strip()
    voice = (getattr(settings, "GEMINI_LIVE_VOICE", "Aoede") or "").strip()
    origins = getattr(settings, "CONVERSATION_ALLOWED_ORIGINS", "") or ""
    if (
        not api_key
        or not GEMINI_MODEL_RE.fullmatch(resolved_model)
        or api_version not in GEMINI_API_VERSIONS
        or not GEMINI_VOICE_RE.fullmatch(voice)
        or not any(origin.strip() for origin in origins.split(","))
    ):
        raise ValueError("Unsupported Gemini Live configuration")
    gemini_thinking_level(settings)
    gemini_proxy(settings)
    return (
        "wss://generativelanguage.googleapis.com/ws/"
        f"google.ai.generativelanguage.{api_version}.GenerativeService.BidiGenerateContent"
    )


def gemini_duplex_url(settings, model: Optional[str] = None) -> str:
    """Validate local Gemini Live Duplex configuration and return the Live Interactions WS URL."""
    api_key = (getattr(settings, "GEMINI_API_KEY", "") or "").strip()
    resolved_model = (
        model or getattr(settings, "GEMINI_DUPLEX_MODEL", GEMINI_DUPLEX_DEFAULT_MODEL) or ""
    ).strip()
    api_version = (getattr(settings, "GEMINI_DUPLEX_API_VERSION", "v1beta") or "").strip()
    voice = (getattr(settings, "GEMINI_DUPLEX_VOICE", "Fola") or "").strip()
    language = (getattr(settings, "GEMINI_DUPLEX_LANGUAGE", "en-US") or "").strip()
    origins = getattr(settings, "CONVERSATION_ALLOWED_ORIGINS", "") or ""
    if (
        not api_key
        or not GEMINI_MODEL_RE.fullmatch(resolved_model)
        or api_version not in GEMINI_API_VERSIONS
        or not GEMINI_VOICE_RE.fullmatch(voice)
        or not re.fullmatch(r"[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,4})?", language)
        or not any(origin.strip() for origin in origins.split(","))
    ):
        raise ValueError("Unsupported Gemini Live Duplex configuration")
    gemini_duplex_thinking_level(settings)
    gemini_proxy(settings)
    return f"wss://generativelanguage.googleapis.com/{api_version}/interactions/live"
