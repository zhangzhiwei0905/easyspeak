"""Voice configuration is intentionally independent of text/image provider settings."""
import re
from app.config import get_settings
from app.utils.provider import get_setting

PROVIDER_KEY = "conversation.provider"
QWEN_MODEL = "qwen3.8-omni-flash-realtime"
REGIONS = ("cn-beijing", "ap-southeast-1")


def provider_config(db):
    settings = get_settings()
    selected = get_setting(db, PROVIDER_KEY)
    try:
        qwen_url(settings, settings.QWEN_REALTIME_MODEL, settings.QWEN_REALTIME_REGION)
    except ValueError:
        qwen_ready = False
    else:
        qwen_ready = bool(settings.QWEN_REALTIME_API_KEY and settings.CONVERSATION_ALLOWED_ORIGINS.strip())
    try:
        fish_audio_ready(settings)
    except ValueError:
        fish_ready = False
    else:
        fish_ready = True
    return {
        "provider": selected or "elevenlabs", "source": "database" if selected else "default",
        "providers": {
            "elevenlabs": {"ready": bool(settings.ELEVENLABS_API_KEY and settings.ELEVENLABS_AGENT_ID),
                           "model": settings.ELEVENLABS_AGENT_ID or None, "region": None},
            "qwen": {"ready": qwen_ready, "model": settings.QWEN_REALTIME_MODEL,
                     "region": settings.QWEN_REALTIME_REGION},
            "fish_audio": {"ready": fish_ready,
                           "model": getattr(settings, "FISH_AGENT_ENGINE", "live3"), "region": None},
        },
    }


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
