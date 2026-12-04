"""Voice configuration is intentionally independent of text/image provider settings."""
import json
import re
from typing import Literal, Optional

from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.config import get_settings
from app.models.app_setting import AppSetting
from app.utils.provider import set_setting

ConversationProvider = Literal["elevenlabs", "qwen", "fish_audio", "gemini"]
PROVIDER_KEY = "conversation.provider"
ENABLED_KEY = "conversation.enabled_providers"
QWEN_MODEL = "qwen3.8-omni-flash-realtime"
REGIONS = ("cn-beijing", "ap-southeast-1")
GEMINI_DEFAULT_MODEL = "gemini-4-live"
GEMINI_API_VERSIONS = ("v1beta", "v1alpha")
GEMINI_THINKING_LEVELS = ("", "minimal", "low", "medium", "high")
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
    "and do not assume they heard your unfinished reply. Gently offer a more natural version only "
    "for important grammar, word-choice, or pronunciation issues after they finish, without "
    "turning every turn into a quiz. If the learner explicitly asks for Chinese help, give one "
    "short Chinese explanation and return to English practice."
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
    gemini_model = (getattr(settings, "GEMINI_LIVE_MODEL", GEMINI_DEFAULT_MODEL) or "").strip() or None
    gemini_prompt, gemini_prompt_custom = get_gemini_system_prompt(db)
    return {
        "provider": selected, "source": "database" if PROVIDER_KEY in stored else "default",
        "enabled_providers": enabled, "explicit_policy": ENABLED_KEY in stored,
        "gemini_system_prompt": gemini_prompt,
        "gemini_system_prompt_default": DEFAULT_GEMINI_SYSTEM_PROMPT,
        "gemini_system_prompt_is_custom": gemini_prompt_custom,
        "providers": {
            "elevenlabs": {"ready": bool(settings.ELEVENLABS_API_KEY and settings.ELEVENLABS_AGENT_ID),
                           "model": settings.ELEVENLABS_AGENT_ID or None, "region": None},
            "qwen": {"ready": qwen_ready, "model": settings.QWEN_REALTIME_MODEL,
                     "region": settings.QWEN_REALTIME_REGION},
            "fish_audio": {"ready": fish_ready,
                           "model": getattr(settings, "FISH_AGENT_ENGINE", "live3"), "region": None},
            "gemini": {"ready": gemini_ready, "model": gemini_model, "region": None},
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
