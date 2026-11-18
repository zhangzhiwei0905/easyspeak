"""Voice configuration is intentionally independent of text/image provider settings."""
import json
import re
from typing import Literal, Optional

from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.config import get_settings
from app.models.app_setting import AppSetting
from app.utils.provider import set_setting

ConversationProvider = Literal["elevenlabs", "qwen", "fish_audio"]
PROVIDER_KEY = "conversation.provider"
ENABLED_KEY = "conversation.enabled_providers"
QWEN_MODEL = "qwen3.8-omni-flash-realtime"
REGIONS = ("cn-beijing", "ap-southeast-1")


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
    return {
        "provider": selected, "source": "database" if PROVIDER_KEY in stored else "default",
        "enabled_providers": enabled, "explicit_policy": ENABLED_KEY in stored,
        "providers": {
            "elevenlabs": {"ready": bool(settings.ELEVENLABS_API_KEY and settings.ELEVENLABS_AGENT_ID),
                           "model": settings.ELEVENLABS_AGENT_ID or None, "region": None},
            "qwen": {"ready": qwen_ready, "model": settings.QWEN_REALTIME_MODEL,
                     "region": settings.QWEN_REALTIME_REGION},
            "fish_audio": {"ready": fish_ready,
                           "model": getattr(settings, "FISH_AGENT_ENGINE", "live3"), "region": None},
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
    elif current["explicit_policy"]:
        enabled = current["enabled_providers"]
    if enabled is not None and provider not in enabled:
        raise ValueError("默认语音供应商必须已启用")
    if not current["providers"][provider]["ready"]:
        raise ValueError("该语音供应商尚未配置完成")
    set_setting(db, PROVIDER_KEY, provider)
    if enabled is not None:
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
