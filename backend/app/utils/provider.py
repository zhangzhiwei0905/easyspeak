"""AI 供应商配置与多协议调用（OpenAI 兼容 / OpenAI Responses / Anthropic / Gemini）。

配置解析优先级：
1. 显式指定 provider_id / model
2. 提示词专属绑定（app_settings["ai.prompt_models"]）
3. 默认模型供应商（ai_providers.is_default = True）
4. 历史单供应商配置：DB（app_settings ai.*）> .env > 内置默认
"""

import asyncio
import contextlib
import json
import re
import time
from dataclasses import dataclass, field
from typing import Callable, Iterable, Optional
from urllib.parse import quote, urlsplit
from weakref import WeakKeyDictionary

import httpx
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.ai_provider import AIProvider
from app.models.app_setting import AppSetting
from app.utils.ai_call_log import (
    clear_last_ai_call_log_id,
    format_prompt_messages,
    record_ai_call,
)

BASE_URL_KEY = "ai.base_url"
API_KEY_KEY = "ai.api_key"
MODEL_KEY = "ai.model"
TEMPERATURE_KEY = "ai.temperature"
PROMPT_MODELS_KEY = "ai.prompt_models"
SCENE_MODELS_KEY = "ai.scene_models"

SCENE_ROUTING_SPECS: tuple[dict, ...] = (
    {
        "scene_key": "conversation_hints",
        "label": "实时对话 · 回复提示",
        "group": "efficiency",
        "recommended_fast": True,
        "description": "通话中点击提示词卡时实时生成下一句回复建议，对首包速度最敏感",
    },
    {
        "scene_key": "conversation_translation",
        "label": "实时对话 · AI 译文",
        "group": "efficiency",
        "recommended_fast": True,
        "description": "对话气泡按需翻译成中文",
    },
    {
        "scene_key": "camp_roleplay_turn",
        "label": "训练营 · 情景对话回复",
        "group": "efficiency",
        "recommended_fast": True,
        "description": "7 天训练营第 5 步 NPC 多轮回复，直接决定每句话等待时长",
    },
    {
        "scene_key": "camp_checkin_eval",
        "label": "训练营 · 打卡造句评分",
        "group": "efficiency",
        "recommended_fast": True,
        "description": "7 天训练营第 6 步提交完整造句后的 AI 打分与地道改写",
    },
    {
        "scene_key": "camp_roleplay_eval",
        "label": "训练营 · 情景对话结算",
        "group": "efficiency",
        "recommended_fast": True,
        "description": "7 天训练营情景对话完成后的过关判定与点评",
    },
    {
        "scene_key": "speaking_eval",
        "label": "口语翻译 / 训练营 · 表达评分",
        "group": "efficiency",
        "recommended_fast": True,
        "description": "看中文说英文单句提交后的即时打分与纠正",
    },
    {
        "scene_key": "speaking_summary",
        "label": "口语练习 · 整组总结",
        "group": "efficiency",
        "recommended_fast": True,
        "description": "完成整组口语题后的总结报告",
    },
    {
        "scene_key": "conversation_recap",
        "label": "实时对话 · 结束复盘卡",
        "group": "efficiency",
        "recommended_fast": True,
        "description": "通话结束后后台生成复盘卡片与地道升级",
    },
    {
        "scene_key": "hard_distractor",
        "label": "测验题库 · 干扰项生成",
        "group": "efficiency",
        "recommended_fast": True,
        "description": "每日课程预热与学习/测验出题时生成选择题干扰项（JSON 数组）",
    },
    {
        "scene_key": "speaking_question_gen",
        "label": "口语题库 · 批量出题",
        "group": "quality",
        "recommended_fast": False,
        "description": "后台异步补货生成口语场景新题，建议保留高智商或开启思考的模型",
    },
)

_REAL_ASYNC_CLIENT = httpx.AsyncClient
_POOLED_CLIENTS: WeakKeyDictionary = WeakKeyDictionary()

# 图像生成（OpenAI 兼容 images/generations）：默认继承文本模型，也可绑定已配置供应商
IMAGE_PROVIDER_ID_KEY = "image.provider_id"
IMAGE_BASE_URL_KEY = "image.base_url"
IMAGE_API_KEY_KEY = "image.api_key"
IMAGE_MODEL_KEY = "image.model"
IMAGE_SIZE_KEY = "image.size"
IMAGE_ENABLED_KEY = "image.enabled"

_PROVIDER_KEYS = (
    BASE_URL_KEY, API_KEY_KEY, MODEL_KEY, TEMPERATURE_KEY,
    IMAGE_PROVIDER_ID_KEY, IMAGE_BASE_URL_KEY, IMAGE_API_KEY_KEY, IMAGE_MODEL_KEY, IMAGE_SIZE_KEY, IMAGE_ENABLED_KEY,
)

SUPPORTED_PROTOCOLS = ("openai_compatible", "openai_responses", "anthropic", "gemini")
DEFAULT_IMAGE_MODEL = "wan2.7-image-pro"
_GEMINI_PROXY_HOSTS = ("generativelanguage.googleapis.com",)
_SUPPORTED_PROXY_SCHEMES = ("http", "https", "socks5", "socks5h")


class ProviderError(RuntimeError):
    """中转站调用/配置错误（信息可直接展示给管理页）。"""


@dataclass
class ProviderConfig:
    base_url: str
    api_key: str
    model: str
    temperature: float
    # 每个字段实际来源："db" | "env" | "default" | "provider" | "binding:..."
    sources: dict = field(default_factory=dict)
    protocol: str = "openai_compatible"
    provider_id: Optional[str] = None
    provider_name: str = ""
    thinking_enabled: bool = True


@dataclass
class ImageProviderConfig:
    base_url: str
    api_key: str
    model: str
    size: str
    enabled: bool
    # 每个字段实际来源："db" | "env" | "default" | "inherit" | "provider"
    sources: dict = field(default_factory=dict)
    provider_id: Optional[str] = None
    provider_name: str = ""
    protocol: str = "openai_compatible"


def get_setting(db: Optional[Session], key: str) -> Optional[str]:
    if db is None:
        return None
    row = db.query(AppSetting).filter(AppSetting.key == key).first()
    return row.value if row else None


def set_setting(db: Session, key: str, value: Optional[str]) -> None:
    """空值/None 表示删除该键（回退到 env / 默认）。"""
    row = db.query(AppSetting).filter(AppSetting.key == key).first()
    if value is None or value == "":
        if row:
            db.delete(row)
        return
    if row:
        row.value = value
    else:
        db.add(AppSetting(key=key, value=value))


def _stored_settings(db: Optional[Session]) -> dict[str, str]:
    if db is None:
        return {}
    rows = db.query(AppSetting).filter(AppSetting.key.in_(_PROVIDER_KEYS)).all()
    return {r.key: (r.value or "").strip() for r in rows}


def normalize_base_url(url: str, protocol: str = "openai_compatible") -> str:
    """剥掉误填的端点后缀和多余斜杠：base_url 只应到版本前缀这一级。

    用户在管理页常把完整接口地址粘进来（…/v1/chat/completions），
    不处理的话实际请求会变成 …/chat/completions/chat/completions → 404。
    """
    url = (url or "").strip().rstrip("/")
    for suffix in (
        "/chat/completions",
        "/images/generations",
        "/completions",
        "/responses",
        "/messages",
        "/models",
    ):
        if url.lower().endswith(suffix):
            url = url[: -len(suffix)].rstrip("/")
    if protocol == "gemini":
        url = re.sub(
            r"/models/[^/]+(?::(?:stream)?generateContent)?$",
            "",
            url,
            flags=re.IGNORECASE,
        ).rstrip("/")
        url = re.sub(r":(?:stream)?generateContent$", "", url, flags=re.IGNORECASE).rstrip("/")
    return url


def parse_provider_models(raw: Optional[str]) -> list[str]:
    """Parse models_json into deduplicated non-empty model names."""
    if not raw:
        return []
    try:
        items = json.loads(raw)
    except (TypeError, ValueError):
        return []
    if not isinstance(items, list):
        return []
    seen: set[str] = set()
    models: list[str] = []
    for item in items:
        name = str(item or "").strip()
        if name and name not in seen:
            seen.add(name)
            models.append(name)
    return models


def normalize_models_list(models: Optional[Iterable[str]], default_model: str = "") -> tuple[list[str], str]:
    """Deduplicate model names and guarantee default_model is present if non-empty."""
    seen: set[str] = set()
    cleaned: list[str] = []
    for item in (models or []):
        name = str(item or "").strip()
        if name and name not in seen:
            seen.add(name)
            cleaned.append(name)
    d_model = (default_model or "").strip()
    if d_model and d_model not in seen:
        cleaned.insert(0, d_model)
    elif not d_model and cleaned:
        d_model = cleaned[0]
    return cleaned, d_model


def mask_secret(value: str) -> str:
    if not value:
        return ""
    if len(value) <= 8:
        return "****"
    return f"{value[:4]}****{value[-4:]}"


def serialize_ai_provider(row: AIProvider) -> dict:
    """Serialize AIProvider row for admin responses without exposing raw api_key."""
    from app.utils.activity import utc_iso

    models = parse_provider_models(row.models_json)
    default_model = (row.default_model or "").strip() or (models[0] if models else "")
    if default_model and default_model not in models:
        models = [default_model, *models]
    return {
        "id": row.id,
        "name": row.name,
        "protocol": row.protocol if row.protocol in SUPPORTED_PROTOCOLS else "openai_compatible",
        "base_url": row.base_url,
        "models": models,
        "default_model": default_model,
        "temperature": float(row.temperature if row.temperature is not None else 0.8),
        "thinking_enabled": bool(True if getattr(row, "thinking_enabled", None) is None else row.thinking_enabled),
        "enabled": bool(row.enabled),
        "is_default": bool(row.is_default),
        "api_key_set": bool((row.api_key or "").strip()),
        "api_key_preview": mask_secret((row.api_key or "").strip()),
        "created_at": utc_iso(row.created_at),
        "updated_at": utc_iso(row.updated_at),
    }


def list_ai_providers(db: Optional[Session]) -> list[AIProvider]:
    if db is None:
        return []
    return (
        db.query(AIProvider)
        .order_by(AIProvider.is_default.desc(), AIProvider.created_at.asc(), AIProvider.id.asc())
        .all()
    )


def all_provider_secrets(db: Optional[Session]) -> list[str]:
    """Collect active and stored provider API keys for error log redaction."""
    secrets: list[str] = []
    seen: set[str] = set()
    legacy_key = _resolve_legacy_provider(db).api_key
    if legacy_key:
        seen.add(legacy_key)
        secrets.append(legacy_key)
    for row in list_ai_providers(db):
        key = (row.api_key or "").strip()
        if key and key not in seen:
            seen.add(key)
            secrets.append(key)
    return secrets


def get_prompt_model_bindings(db: Optional[Session]) -> dict[str, dict[str, str]]:
    """Load prompt_key -> {provider_id, model} map from app_settings."""
    raw = get_setting(db, PROMPT_MODELS_KEY)
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    if not isinstance(parsed, dict):
        return {}
    cleaned: dict[str, dict[str, str]] = {}
    for key, val in parsed.items():
        if not isinstance(key, str) or not isinstance(val, dict):
            continue
        provider_id = str(val.get("provider_id") or "").strip()
        model = str(val.get("model") or "").strip()
        if provider_id or model:
            cleaned[key] = {"provider_id": provider_id or "default", "model": model}
    return cleaned


def save_prompt_model_bindings(
    db: Session,
    updates: dict[str, Optional[dict[str, str]]],
) -> dict[str, dict[str, str]]:
    """Validate and merge updates to ai.prompt_models."""
    known_prompts = prompt_defaults()
    current = get_prompt_model_bindings(db)
    provider_ids = {row.id for row in list_ai_providers(db)}

    for key, entry in updates.items():
        if key not in known_prompts:
            raise ValueError(f"未知提示词 key：{key}")
        if entry is None:
            current.pop(key, None)
            continue
        provider_id = str(entry.get("provider_id") or "").strip()
        model = str(entry.get("model") or "").strip()
        if not provider_id and not model:
            current.pop(key, None)
            continue
        pid = provider_id or "default"
        if pid != "default" and pid not in provider_ids:
            raise ValueError(f"未知模型供应商 ID：{pid}")
        current[key] = {"provider_id": pid, "model": model}

    if current:
        set_setting(db, PROMPT_MODELS_KEY, json.dumps(current, ensure_ascii=False))
    else:
        set_setting(db, PROMPT_MODELS_KEY, None)
    return current


def remove_provider_from_prompt_bindings(db: Session, provider_id: str) -> None:
    """Remove deleted provider references from ai.prompt_models."""
    current = get_prompt_model_bindings(db)
    changed = False
    for key in [k for k, v in current.items() if v.get("provider_id") == provider_id]:
        current.pop(key, None)
        changed = True
    if changed:
        if current:
            set_setting(db, PROMPT_MODELS_KEY, json.dumps(current, ensure_ascii=False))
        else:
            set_setting(db, PROMPT_MODELS_KEY, None)


def known_scene_keys() -> set[str]:
    return {item["scene_key"] for item in SCENE_ROUTING_SPECS}


def get_scene_model_bindings(db: Optional[Session]) -> dict[str, dict]:
    """Load scene_key -> {provider_id, model, thinking_enabled} map from app_settings."""
    raw = get_setting(db, SCENE_MODELS_KEY)
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    if not isinstance(parsed, dict):
        return {}
    cleaned: dict[str, dict] = {}
    for key, val in parsed.items():
        if not isinstance(key, str) or not isinstance(val, dict):
            continue
        provider_id = str(val.get("provider_id") or "").strip()
        model = str(val.get("model") or "").strip()
        raw_thinking = val.get("thinking_enabled")
        thinking_enabled = raw_thinking if isinstance(raw_thinking, bool) else None
        if provider_id or model or thinking_enabled is not None:
            entry: dict = {"provider_id": provider_id or "default", "model": model}
            if thinking_enabled is not None:
                entry["thinking_enabled"] = thinking_enabled
            else:
                entry["thinking_enabled"] = None
            cleaned[key] = entry
    return cleaned


def save_scene_model_bindings(
    db: Session,
    updates: dict[str, Optional[dict]],
) -> dict[str, dict]:
    """Validate and merge updates to ai.scene_models."""
    known = known_scene_keys()
    current = get_scene_model_bindings(db)
    provider_ids = {row.id for row in list_ai_providers(db)}

    for key, entry in updates.items():
        if key not in known:
            raise ValueError(f"未知场景 key：{key}")
        if entry is None:
            current.pop(key, None)
            continue
        provider_id = str(entry.get("provider_id") or "").strip()
        model = str(entry.get("model") or "").strip()
        raw_thinking = entry.get("thinking_enabled")
        thinking_enabled = raw_thinking if isinstance(raw_thinking, bool) else None
        if not provider_id and not model and thinking_enabled is None:
            current.pop(key, None)
            continue
        pid = provider_id or "default"
        if pid != "default" and pid not in provider_ids:
            raise ValueError(f"未知模型供应商 ID：{pid}")
        saved_entry: dict = {"provider_id": pid, "model": model}
        if thinking_enabled is not None:
            saved_entry["thinking_enabled"] = thinking_enabled
        current[key] = saved_entry

    serializable: dict[str, dict] = {}
    for k, v in current.items():
        item = {"provider_id": v.get("provider_id") or "default", "model": v.get("model") or ""}
        if isinstance(v.get("thinking_enabled"), bool):
            item["thinking_enabled"] = v["thinking_enabled"]
        serializable[k] = item

    if serializable:
        set_setting(db, SCENE_MODELS_KEY, json.dumps(serializable, ensure_ascii=False))
    else:
        set_setting(db, SCENE_MODELS_KEY, None)
    return get_scene_model_bindings(db)


def remove_provider_from_scene_bindings(db: Session, provider_id: str) -> None:
    """Remove deleted provider references from ai.scene_models."""
    current = get_scene_model_bindings(db)
    changed = False
    for key in [k for k, v in current.items() if v.get("provider_id") == provider_id]:
        current.pop(key, None)
        changed = True
    if changed:
        serializable: dict[str, dict] = {}
        for k, v in current.items():
            item = {"provider_id": v.get("provider_id") or "default", "model": v.get("model") or ""}
            if isinstance(v.get("thinking_enabled"), bool):
                item["thinking_enabled"] = v["thinking_enabled"]
            serializable[k] = item
        if serializable:
            set_setting(db, SCENE_MODELS_KEY, json.dumps(serializable, ensure_ascii=False))
        else:
            set_setting(db, SCENE_MODELS_KEY, None)


def cleanup_provider_references(db: Session, provider_id: str) -> None:
    """Remove deleted provider references from prompt bindings, scene routes, and image provider binding."""
    remove_provider_from_prompt_bindings(db, provider_id)
    remove_provider_from_scene_bindings(db, provider_id)
    if (get_setting(db, IMAGE_PROVIDER_ID_KEY) or "").strip() == provider_id:
        set_setting(db, IMAGE_PROVIDER_ID_KEY, None)


def clear_stale_default_prompt_bindings(
    db: Session,
    new_default_models: list[str],
    new_default_model: str,
) -> None:
    """Drop stale provider_id='default' bindings whose pinned model no longer belongs to default provider."""
    current = get_prompt_model_bindings(db)
    changed = False
    valid_models = {m.strip() for m in new_default_models if m and m.strip()}
    if new_default_model and new_default_model.strip():
        valid_models.add(new_default_model.strip())
    for key in list(current.keys()):
        entry = current[key]
        if (entry.get("provider_id") or "").strip() != "default":
            continue
        bound_model = (entry.get("model") or "").strip()
        if bound_model and bound_model not in valid_models:
            current.pop(key, None)
            changed = True
    if changed:
        if current:
            set_setting(db, PROMPT_MODELS_KEY, json.dumps(current, ensure_ascii=False))
        else:
            set_setting(db, PROMPT_MODELS_KEY, None)


def ensure_enabled_default_provider(
    db: Session,
    *,
    exclude_id: Optional[str] = None,
) -> Optional[AIProvider]:
    """Ensure an enabled default AIProvider exists when at least one enabled provider remains."""
    existing_query = db.query(AIProvider).filter(
        AIProvider.is_default.is_(True),
        AIProvider.enabled.is_(True),
    )
    if exclude_id:
        existing_query = existing_query.filter(AIProvider.id != exclude_id)
    existing = existing_query.first()
    if existing is not None:
        return existing

    candidate_query = db.query(AIProvider).filter(AIProvider.enabled.is_(True))
    if exclude_id:
        candidate_query = candidate_query.filter(AIProvider.id != exclude_id)
    candidate = candidate_query.order_by(AIProvider.created_at.asc(), AIProvider.id.asc()).first()
    if candidate is None:
        return None
    db.query(AIProvider).filter(AIProvider.id != candidate.id).update({"is_default": False})
    candidate.is_default = True
    return candidate


def _resolve_legacy_provider(db: Optional[Session] = None, *, model: Optional[str] = None) -> ProviderConfig:
    """Resolve legacy single-provider settings: DB (ai.*) > env > built-in default."""
    env = get_settings()
    stored = _stored_settings(db)

    def pick(key: str, env_value: str, default: str) -> tuple[str, str]:
        if stored.get(key):
            return stored[key], "db"
        env_value = (env_value or "").strip()
        if env_value:
            return env_value, "env"
        return default, "default"

    base_url, base_src = pick(
        BASE_URL_KEY,
        env.GLM_API_BASE or env.DEEPSEEK_API_URL,
        "https://open.bigmodel.cn/api/paas/v4",
    )
    base_url = normalize_base_url(base_url, "openai_compatible")
    api_key, key_src = pick(API_KEY_KEY, env.GLM_API_KEY or env.DEEPSEEK_API_KEY, "")
    default_model = "deepseek-v4-flash" if "deepseek" in base_url else env.GLM_MODEL or "glm-4.7"
    resolved_model, model_src = pick(
        MODEL_KEY,
        env.GLM_MODEL if "deepseek" not in base_url else "",
        default_model,
    )
    if model and model.strip():
        resolved_model = model.strip()
        model_src = "override"
    temperature = 0.8
    temp_src = "default"
    raw_temp = stored.get(TEMPERATURE_KEY)
    if raw_temp:
        try:
            temperature = float(raw_temp)
            temp_src = "db"
        except ValueError:
            pass

    return ProviderConfig(
        base_url=base_url.rstrip("/"),
        api_key=api_key,
        model=resolved_model,
        temperature=temperature,
        sources={
            "base_url": base_src,
            "api_key": key_src,
            "model": model_src,
            "temperature": temp_src,
        },
        protocol="openai_compatible",
        provider_id="default",
        provider_name="默认配置",
    )


def _config_from_provider_row(
    row: AIProvider,
    *,
    model_override: Optional[str] = None,
    source_tag: str = "provider",
    thinking_override: Optional[bool] = None,
) -> ProviderConfig:
    protocol = row.protocol if row.protocol in SUPPORTED_PROTOCOLS else "openai_compatible"
    models = parse_provider_models(row.models_json)
    chosen_model = (
        (model_override or "").strip()
        or (row.default_model or "").strip()
        or (models[0] if models else "")
    )
    row_thinking = True if getattr(row, "thinking_enabled", None) is None else bool(row.thinking_enabled)
    effective_thinking = thinking_override if isinstance(thinking_override, bool) else row_thinking
    return ProviderConfig(
        base_url=normalize_base_url(row.base_url, protocol).rstrip("/"),
        api_key=(row.api_key or "").strip(),
        model=chosen_model,
        temperature=float(row.temperature if row.temperature is not None else 0.8),
        sources={
            "base_url": source_tag,
            "api_key": source_tag,
            "model": source_tag,
            "temperature": source_tag,
        },
        protocol=protocol,
        provider_id=row.id,
        provider_name=row.name,
        thinking_enabled=effective_thinking,
    )


def resolve_scene_binding_info(db: Optional[Session], scene_key: str) -> Optional[dict]:
    """Return UI-friendly binding info for SceneRouteOut.binding, or None if unbound."""
    if db is None:
        return None
    bindings = get_scene_model_bindings(db)
    entry = bindings.get(scene_key)
    if not entry:
        return None
    pid = (entry.get("provider_id") or "default").strip()
    model = (entry.get("model") or "").strip()
    thinking_override = entry.get("thinking_enabled")
    thinking_enabled = thinking_override if isinstance(thinking_override, bool) else None
    if pid == "default":
        default_row = (
            db.query(AIProvider)
            .filter(AIProvider.is_default.is_(True), AIProvider.enabled.is_(True))
            .first()
        )
        if default_row is not None:
            cfg = _config_from_provider_row(default_row, model_override=model or None)
            return {
                "provider_id": "default",
                "provider_name": f"全局默认（{default_row.name}）",
                "protocol": cfg.protocol,
                "model": cfg.model,
                "thinking_enabled": thinking_enabled,
            }
        legacy = _resolve_legacy_provider(db, model=model or None)
        return {
            "provider_id": "default",
            "provider_name": "全局默认（默认配置）",
            "protocol": legacy.protocol,
            "model": legacy.model,
            "thinking_enabled": thinking_enabled,
        }
    row = db.get(AIProvider, pid)
    if row is None:
        return None
    cfg = _config_from_provider_row(row, model_override=model or None)
    return {
        "provider_id": row.id,
        "provider_name": row.name,
        "protocol": cfg.protocol,
        "model": cfg.model,
        "thinking_enabled": thinking_enabled,
    }


def resolve_prompt_binding_info(db: Optional[Session], prompt_key: str) -> Optional[dict]:
    """Return UI-friendly binding info for PromptOut.model_binding, or None if unbound."""
    if db is None:
        return None
    bindings = get_prompt_model_bindings(db)
    entry = bindings.get(prompt_key)
    if not entry:
        return None
    pid = (entry.get("provider_id") or "default").strip()
    model = (entry.get("model") or "").strip()
    if pid == "default":
        default_row = (
            db.query(AIProvider)
            .filter(AIProvider.is_default.is_(True), AIProvider.enabled.is_(True))
            .first()
        )
        if default_row is not None:
            cfg = _config_from_provider_row(default_row, model_override=model or None)
            return {
                "provider_id": "default",
                "provider_name": f"全局默认（{default_row.name}）",
                "protocol": cfg.protocol,
                "model": cfg.model,
            }
        legacy = _resolve_legacy_provider(db, model=model or None)
        return {
            "provider_id": "default",
            "provider_name": "全局默认（默认配置）",
            "protocol": legacy.protocol,
            "model": legacy.model,
        }
    row = db.get(AIProvider, pid)
    if row is None:
        return None
    cfg = _config_from_provider_row(row, model_override=model or None)
    return {
        "provider_id": row.id,
        "provider_name": row.name,
        "protocol": cfg.protocol,
        "model": cfg.model,
    }


def resolve_provider(
    db: Optional[Session] = None,
    *,
    scene_key: Optional[str] = None,
    prompt_key: Optional[str] = None,
    fallback_prompt_key: Optional[str] = None,
    provider_id: Optional[str] = None,
    model: Optional[str] = None,
) -> ProviderConfig:
    """合并显式指定 / 场景路由 / 提示词绑定 / 默认供应商 / 历史默认，得到可直接调用的供应商配置。"""
    clean_model = (model or "").strip() or None
    clean_pid = (provider_id or "").strip() or None

    # 1. Explicit provider_id override
    if clean_pid:
        if clean_pid == "default":
            if db is not None:
                default_row = (
                    db.query(AIProvider)
                    .filter(AIProvider.is_default.is_(True), AIProvider.enabled.is_(True))
                    .first()
                )
                if default_row is not None:
                    return _config_from_provider_row(default_row, model_override=clean_model)
            return _resolve_legacy_provider(db, model=clean_model)
        if db is None:
            raise ProviderError("当前上下文无数据库连接，无法解析指定的模型供应商")
        row = db.get(AIProvider, clean_pid)
        if row is None:
            raise ProviderError("指定的模型供应商不存在")
        if not row.enabled:
            raise ProviderError(f"模型供应商「{row.name}」已停用")
        return _config_from_provider_row(row, model_override=clean_model)

    # 2. Per-scene routing binding (highest automatic runtime priority)
    if db is not None and scene_key:
        scene_bindings = get_scene_model_bindings(db)
        entry = scene_bindings.get(scene_key)
        if entry:
            bound_pid = (entry.get("provider_id") or "default").strip()
            bound_model = clean_model or (entry.get("model") or "").strip() or None
            raw_thinking = entry.get("thinking_enabled")
            bound_thinking = raw_thinking if isinstance(raw_thinking, bool) else None
            source_tag = f"scene:{scene_key}"
            if bound_pid == "default":
                default_row = (
                    db.query(AIProvider)
                    .filter(AIProvider.is_default.is_(True), AIProvider.enabled.is_(True))
                    .first()
                )
                if default_row is not None:
                    return _config_from_provider_row(
                        default_row,
                        model_override=bound_model,
                        source_tag=source_tag,
                        thinking_override=bound_thinking,
                    )
                cfg = _resolve_legacy_provider(db, model=bound_model)
                if bound_thinking is not None:
                    cfg.thinking_enabled = bound_thinking
                cfg.sources["model"] = source_tag
                return cfg
            row = db.get(AIProvider, bound_pid)
            if row is not None and row.enabled:
                return _config_from_provider_row(
                    row,
                    model_override=bound_model,
                    source_tag=source_tag,
                    thinking_override=bound_thinking,
                )

    # 3. Per-prompt model binding
    if db is not None and (prompt_key or fallback_prompt_key):
        bindings = get_prompt_model_bindings(db)
        for candidate_key in (prompt_key, fallback_prompt_key):
            if not candidate_key:
                continue
            entry = bindings.get(candidate_key)
            if not entry:
                continue
            bound_pid = (entry.get("provider_id") or "default").strip()
            bound_model = clean_model or (entry.get("model") or "").strip() or None
            source_tag = f"binding:{candidate_key}"
            if bound_pid == "default":
                default_row = (
                    db.query(AIProvider)
                    .filter(AIProvider.is_default.is_(True), AIProvider.enabled.is_(True))
                    .first()
                )
                if default_row is not None:
                    return _config_from_provider_row(
                        default_row,
                        model_override=bound_model,
                        source_tag=source_tag,
                    )
                cfg = _resolve_legacy_provider(db, model=bound_model)
                cfg.sources["model"] = source_tag
                return cfg
            row = db.get(AIProvider, bound_pid)
            if row is not None and row.enabled:
                return _config_from_provider_row(
                    row,
                    model_override=bound_model,
                    source_tag=source_tag,
                )

    # 3. Default AIProvider row
    if db is not None:
        default_row = (
            db.query(AIProvider)
            .filter(AIProvider.is_default.is_(True), AIProvider.enabled.is_(True))
            .first()
        )
        if default_row is not None:
            return _config_from_provider_row(
                default_row,
                model_override=clean_model,
                source_tag="default_provider",
            )

    # 4. Legacy single-provider fallback
    return _resolve_legacy_provider(db, model=clean_model)


def resolve_image_provider(db: Optional[Session] = None) -> ImageProviderConfig:
    """图像生成配置：指定供应商(image.provider_id) > DB(image.*) > env(IMAGE_*) > 继承文本模型 + 内置默认。

    生产中文本模型已是阿里云百炼 compatible-mode（同一个 API Key 可调
    images/generations），因此 base_url/api_key 留空继承即可直接使用；
    默认模型 wan2.7-image-pro。enabled 是付费开关，默认关（opt-in）。
    """
    env = get_settings()
    stored = _stored_settings(db)

    def pick(key: str, env_value: str, default: str, default_source: str) -> tuple[str, str]:
        if stored.get(key):
            return stored[key], "db"
        env_value = (env_value or "").strip()
        if env_value:
            return env_value, "env"
        return default, default_source

    provider_id: Optional[str] = None
    provider_name: str = ""
    protocol: str = "openai_compatible"
    bound_pid = (stored.get(IMAGE_PROVIDER_ID_KEY) or "").strip()
    bound_row = db.get(AIProvider, bound_pid) if (bound_pid and db is not None) else None

    if bound_row is not None and bound_row.enabled:
        protocol = bound_row.protocol if bound_row.protocol in SUPPORTED_PROTOCOLS else "openai_compatible"
        base_url = normalize_base_url(bound_row.base_url, protocol).rstrip("/")
        base_src = "provider"
        api_key = (bound_row.api_key or "").strip()
        key_src = "provider"
        provider_id = bound_row.id
        provider_name = bound_row.name
    else:
        chat = resolve_provider(db)
        if chat.protocol not in ("openai_compatible", "gemini"):
            chat = _resolve_legacy_provider(db)
        base_url, base_src = pick(IMAGE_BASE_URL_KEY, env.IMAGE_API_BASE, chat.base_url, "inherit")
        api_key, key_src = pick(IMAGE_API_KEY_KEY, env.IMAGE_API_KEY, chat.api_key, "inherit")
        if base_src == "inherit":
            protocol = chat.protocol
            if chat.provider_id not in (None, "default"):
                provider_name = f"跟随默认（{chat.provider_name}）"
        else:
            protocol = "gemini" if "generativelanguage.googleapis.com" in base_url.lower() else "openai_compatible"

    model, model_src = pick(IMAGE_MODEL_KEY, env.IMAGE_MODEL, DEFAULT_IMAGE_MODEL, "default")
    size, size_src = pick(IMAGE_SIZE_KEY, env.IMAGE_SIZE, "", "default")
    if size:
        # 兼容「*」分隔写法（百炼原生 API 用 768*768，OpenAI 兼容层用 768x768）
        size = size.replace("*", "x")

    enabled = False
    enabled_src = "default"
    raw_enabled = stored.get(IMAGE_ENABLED_KEY)
    if raw_enabled:
        enabled = raw_enabled.strip().lower() == "true"
        enabled_src = "db"
    elif env.IMAGE_ENABLED:
        enabled = True
        enabled_src = "env"

    return ImageProviderConfig(
        base_url=normalize_base_url(base_url, protocol).rstrip("/"),
        api_key=api_key,
        model=model,
        size=size,
        enabled=enabled,
        sources={
            "base_url": base_src,
            "api_key": key_src,
            "model": model_src,
            "size": size_src,
            "enabled": enabled_src,
        },
        provider_id=provider_id,
        provider_name=provider_name,
        protocol=protocol,
    )


def prompt_defaults() -> dict[str, str]:
    """可编辑提示词注册表：key → 内置默认模板（延迟导入避免环）。"""
    from app.utils.ai_client import HARD_DISTRACTOR_PROMPT_KEY, _HARD_DISTRACTOR_SYSTEM_PROMPT
    from app.utils.content_audit import AUDIT_PROMPT_KEY, DEFAULT_AUDIT_PROMPT
    from app.utils.content_gen import (
        DEFAULT_DAILY_PROMPT,
        DIFFICULTY_PROMPT_DEFAULTS,
        DIFFICULTY_PROMPT_KEYS,
        PROMPT_KEY,
    )

    defaults = {
        PROMPT_KEY: DEFAULT_DAILY_PROMPT,
        HARD_DISTRACTOR_PROMPT_KEY: _HARD_DISTRACTOR_SYSTEM_PROMPT,
        AUDIT_PROMPT_KEY: DEFAULT_AUDIT_PROMPT,
    }
    for tier, key in DIFFICULTY_PROMPT_KEYS.items():
        defaults[key] = DIFFICULTY_PROMPT_DEFAULTS[tier]
    return defaults


def _extract_system_and_turns(messages: list[dict]) -> tuple[str, list[dict]]:
    systems: list[str] = []
    turns: list[dict] = []
    for msg in messages:
        if not isinstance(msg, dict):
            continue
        role = str(msg.get("role") or "user").strip().lower()
        content = str(msg.get("content") or "")
        if role == "system":
            if content.strip():
                systems.append(content.strip())
        else:
            turns.append({"role": role, "content": content})
    return "\n\n".join(systems), turns


def _anthropic_messages_url(base_url: str) -> str:
    clean = normalize_base_url(base_url, "anthropic").rstrip("/")
    if re.search(r"/v\d+$", clean, flags=re.IGNORECASE):
        return f"{clean}/messages"
    return f"{clean}/v1/messages"


def _anthropic_models_url(base_url: str) -> str:
    clean = normalize_base_url(base_url, "anthropic").rstrip("/")
    if re.search(r"/v\d+$", clean, flags=re.IGNORECASE):
        return f"{clean}/models"
    return f"{clean}/v1/models"


def _extract_model_ids(data: object, protocol: str) -> list[str]:
    """Extract deduplicated, sorted model IDs from OpenAI / Anthropic / Gemini /models responses."""
    raw_items: list = []
    if isinstance(data, dict):
        if isinstance(data.get("data"), list):
            raw_items = data["data"]
        elif isinstance(data.get("models"), list):
            raw_items = data["models"]
    elif isinstance(data, list):
        raw_items = data

    seen: set[str] = set()
    models: list[str] = []
    for item in raw_items:
        candidate = ""
        if isinstance(item, str):
            candidate = item.strip()
        elif isinstance(item, dict):
            candidate = str(item.get("id") or item.get("name") or item.get("model") or "").strip()
        if not candidate:
            continue
        if protocol == "gemini" and candidate.startswith("models/"):
            candidate = candidate[len("models/"):].strip()
        if candidate and candidate not in seen:
            seen.add(candidate)
            models.append(candidate)
    return sorted(models, key=str.lower)


def _resolve_request_proxy(url: str) -> Optional[str]:
    """仅对官方 Gemini API 域名复用 GEMINI_PROXY，避免影响国内供应商或自建中转站。"""
    host = (urlsplit(url).hostname or "").strip().lower()
    if host not in _GEMINI_PROXY_HOSTS:
        return None
    raw = (getattr(get_settings(), "GEMINI_PROXY", "") or "").strip()
    if not raw:
        return None
    parsed = urlsplit(raw)
    if parsed.scheme not in _SUPPORTED_PROXY_SCHEMES or not parsed.netloc:
        return None
    return raw


def _redact_sensitive(text: str, *, api_key: str = "", proxy: Optional[str] = None) -> str:
    out = text
    if api_key:
        out = out.replace(api_key, "[redacted]")
    if proxy:
        parsed = urlsplit(proxy)
        if parsed.password:
            out = out.replace(parsed.password, "[redacted]")
    return out


class _AsyncNullContext:
    def __init__(self, value):
        self._value = value

    async def __aenter__(self):
        return self._value

    async def __aexit__(self, exc_type, exc, tb):
        return False


def _format_http_error(exc: httpx.HTTPError) -> str:
    detail = str(exc).strip()
    return f"{type(exc).__name__}: {detail}" if detail else type(exc).__name__


def _build_async_client(
    timeout: float,
    proxy: Optional[str],
    client: Optional[httpx.AsyncClient] = None,
):
    if client is not None:
        return _AsyncNullContext(client)
    if httpx.AsyncClient is not _REAL_ASYNC_CLIENT:
        kwargs: dict = {"timeout": timeout}
        if proxy:
            kwargs["proxy"] = proxy
        return httpx.AsyncClient(**kwargs)
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        kwargs = {"timeout": timeout}
        if proxy:
            kwargs["proxy"] = proxy
        return _REAL_ASYNC_CLIENT(**kwargs)
    loop_pool = _POOLED_CLIENTS.get(loop)
    if loop_pool is None:
        loop_pool = {}
        _POOLED_CLIENTS[loop] = loop_pool
    pooled = loop_pool.get(proxy)
    if pooled is None or pooled.is_closed:
        kwargs = {
            "limits": httpx.Limits(max_connections=32, max_keepalive_connections=16, keepalive_expiry=60.0),
            "timeout": httpx.Timeout(180.0, connect=15.0),
        }
        if proxy:
            kwargs["proxy"] = proxy
        pooled = _REAL_ASYNC_CLIENT(**kwargs)
        loop_pool[proxy] = pooled
    return _AsyncNullContext(pooled)


async def close_pooled_clients() -> None:
    """Close and clear pooled httpx.AsyncClient instances for the active event loop."""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    loop_pool = _POOLED_CLIENTS.pop(loop, None)
    if not loop_pool:
        return
    for pooled in loop_pool.values():
        try:
            if not pooled.is_closed:
                await pooled.aclose()
        except Exception:  # noqa: BLE001
            pass


async def prewarm_provider_connection(cfg: ProviderConfig, *, timeout: float = 2.5) -> None:
    """Warm the pooled HTTP/TLS connection to a provider host without logging an AI call."""
    protocol = getattr(cfg, "protocol", "openai_compatible") or "openai_compatible"
    base_url = normalize_base_url(getattr(cfg, "base_url", ""), protocol).rstrip("/")
    api_key = (getattr(cfg, "api_key", "") or "").strip()
    if not base_url or not api_key:
        return
    hostname = (urlsplit(base_url).hostname or "").lower()
    if (
        not hostname
        or hostname in ("localhost", "127.0.0.1", "testserver")
        or hostname.endswith(".invalid")
        or hostname.endswith(".test")
    ):
        return
    try:
        if protocol in ("openai_compatible", "openai_responses"):
            probe_url = f"{base_url}/models"
            headers = {"Authorization": f"Bearer {api_key}"}
        elif protocol == "anthropic":
            probe_url = _anthropic_models_url(base_url)
            headers = {
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
            }
        else:
            probe_url = f"{_gemini_base_url(base_url)}/models?pageSize=1"
            headers = {"x-goog-api-key": api_key}
        proxy = _resolve_request_proxy(probe_url)
        async with _build_async_client(timeout, proxy, None) as active_client:
            async with active_client.stream("GET", probe_url, headers=headers, timeout=timeout):
                pass
    except Exception:  # noqa: BLE001 — prewarm must never disrupt voice relay
        pass


async def fetch_provider_models(
    base_url: str,
    api_key: str,
    protocol: str = "openai_compatible",
    *,
    timeout: float = 20.0,
    client: Optional[httpx.AsyncClient] = None,
) -> list[str]:
    """Fetch supported model IDs from the provider's /models endpoint according to protocol."""
    proto = (protocol or "openai_compatible").strip()
    if proto not in SUPPORTED_PROTOCOLS:
        raise ProviderError(f"不支持的模型协议：{proto}")
    clean_url = normalize_base_url(base_url, proto).rstrip("/")
    clean_key = (api_key or "").strip()
    if not clean_url:
        raise ProviderError("请填写 Base URL")
    if not clean_key:
        raise ProviderError("请填写 API Key")

    if proto in ("openai_compatible", "openai_responses"):
        url = f"{clean_url}/models"
        headers = {"Authorization": f"Bearer {clean_key}"}
    elif proto == "anthropic":
        url = _anthropic_models_url(clean_url)
        headers = {
            "x-api-key": clean_key,
            "anthropic-version": "2023-06-01",
        }
    else:  # gemini
        url = f"{_gemini_base_url(clean_url)}/models?pageSize=1000"
        headers = {"x-goog-api-key": clean_key}

    proxy = _resolve_request_proxy(url)
    try:
        client_ctx = _build_async_client(timeout, proxy, client)
        async with client_ctx as active_client:
            resp = await active_client.get(url, headers=headers, timeout=timeout)
            if (
                resp.status_code == 404
                and proto in ("openai_compatible", "openai_responses")
                and not re.search(r"/v\d+$", clean_url, flags=re.IGNORECASE)
            ):
                resp = await active_client.get(f"{clean_url}/v1/models", headers=headers, timeout=timeout)
    except httpx.HTTPError as exc:
        raise ProviderError(_redact_sensitive(f"连接失败：{_format_http_error(exc)}", api_key=clean_key, proxy=proxy)) from exc

    if resp.status_code != 200:
        raise ProviderError(_redact_sensitive(f"上游返回 {resp.status_code}：{resp.text[:200]}", api_key=clean_key, proxy=proxy))

    try:
        data = resp.json()
    except ValueError as exc:
        raise ProviderError(f"响应不是 JSON：{exc}") from exc

    return _extract_model_ids(data, proto)


def _gemini_base_url(base_url: str) -> str:
    clean = normalize_base_url(base_url, "gemini").rstrip("/")
    if re.search(r"/(?:v1|v1beta|v1alpha)$", clean, flags=re.IGNORECASE):
        return clean
    return f"{clean}/v1beta"


def _extract_openai_chat_text(data: dict) -> tuple[str, Optional[str]]:
    if data.get("error"):
        err = data["error"]
        msg = err.get("message") if isinstance(err, dict) else str(err)
        raise ProviderError(f"上游返回错误：{msg}")
    choices = data.get("choices")
    if not isinstance(choices, list) or not choices:
        raise ProviderError(f"响应缺少 choices：{str(data)[:200]}")
    choice = choices[0]
    if not isinstance(choice, dict):
        raise ProviderError("响应 choices[0] 结构异常")
    raw_content = (choice.get("message") or {}).get("content")
    if isinstance(raw_content, list):
        content = "".join(
            part.get("text", "")
            for part in raw_content
            if isinstance(part, dict) and part.get("type") in (None, "text", "output_text")
        )
    else:
        content = raw_content or ""
    return str(content), choice.get("finish_reason")


def _extract_responses_text(data: dict) -> tuple[str, Optional[str]]:
    if data.get("error"):
        err = data["error"]
        msg = err.get("message") if isinstance(err, dict) else str(err)
        raise ProviderError(f"上游返回错误：{msg}")
    status = data.get("status")
    if status == "failed":
        err = data.get("error") or data.get("incomplete_details") or "failed"
        raise ProviderError(f"Responses 调用失败：{err}")
    direct = data.get("output_text")
    if isinstance(direct, str) and direct.strip():
        return direct, status
    parts: list[str] = []
    for item in (data.get("output") or []):
        if not isinstance(item, dict):
            continue
        for block in (item.get("content") or []):
            if isinstance(block, dict) and block.get("type") in ("output_text", "text", None):
                text = block.get("text")
                if isinstance(text, str):
                    parts.append(text)
    return "".join(parts), status


def _extract_anthropic_text(data: dict) -> tuple[str, Optional[str]]:
    if data.get("type") == "error" or data.get("error"):
        err = data.get("error") or data
        msg = err.get("message") if isinstance(err, dict) else str(err)
        raise ProviderError(f"Anthropic 返回错误：{msg}")
    parts: list[str] = []
    for block in (data.get("content") or []):
        if isinstance(block, dict) and block.get("type") == "text":
            parts.append(str(block.get("text") or ""))
    return "".join(parts), data.get("stop_reason")


def _extract_gemini_text(data: dict) -> tuple[str, Optional[str]]:
    if data.get("error"):
        err = data["error"]
        msg = err.get("message") if isinstance(err, dict) else str(err)
        raise ProviderError(f"Gemini 返回错误：{msg}")
    candidates = data.get("candidates")
    if not isinstance(candidates, list) or not candidates:
        raise ProviderError(f"Gemini 响应缺少 candidates：{str(data)[:200]}")
    cand = candidates[0]
    if not isinstance(cand, dict):
        raise ProviderError("Gemini candidates[0] 结构异常")
    parts_out: list[str] = []
    for part in ((cand.get("content") or {}).get("parts") or []):
        if not isinstance(part, dict):
            continue
        if part.get("thought") is True:
            continue
        if "text" in part and isinstance(part["text"], str):
            parts_out.append(part["text"])
    return "".join(parts_out), cand.get("finishReason")


_OMIT_TEMPERATURE = object()
_TEMPERATURE_COMPAT_CACHE: dict[tuple[str, str, bool], object] = {}
_TEMPERATURE_COMPAT_CACHE_MAX = 256
_FIXED_TEMP_RE = re.compile(
    r"(?:only|must\s+be|fixed\s+at|allowed\s*(?:value|temperature)?\s*(?:is|:)?)\s*([0-9]+(?:\.[0-9]+)?)",
    re.IGNORECASE,
)
_OMIT_TEMP_PHRASES = (
    "unsupported",
    "not supported",
    "does not support",
    "cannot be modified",
    "only the default",
    "invalid temperature",
)


def _clear_temperature_compat_cache() -> None:
    """Clear cached per-(base_url, model, thinking_enabled) temperature overrides."""
    _TEMPERATURE_COMPAT_CACHE.clear()


def _extract_temperature_compat(err_text: str) -> tuple[bool, object]:
    """Parse HTTP 400 error text to derive a fixed temperature or omission override."""
    err_lower = (err_text or "").lower()
    if "temperature" not in err_lower:
        return False, None
    match = _FIXED_TEMP_RE.search(err_lower)
    if match:
        try:
            val = float(match.group(1))
        except ValueError:
            val = -1.0
        if 0.0 <= val <= 2.0:
            return True, val
    if any(phrase in err_lower for phrase in _OMIT_TEMP_PHRASES):
        return True, _OMIT_TEMPERATURE
    return False, None


def _cache_temperature_compat(
    base_url: str,
    model: str,
    thinking_enabled: bool,
    compat: object,
) -> None:
    key = (base_url.lower(), (model or "").strip().lower(), thinking_enabled)
    if key not in _TEMPERATURE_COMPAT_CACHE and len(_TEMPERATURE_COMPAT_CACHE) >= _TEMPERATURE_COMPAT_CACHE_MAX:
        _TEMPERATURE_COMPAT_CACHE.pop(next(iter(_TEMPERATURE_COMPAT_CACHE)))
    _TEMPERATURE_COMPAT_CACHE[key] = compat


def _resolve_proactive_temperature(
    cfg: ProviderConfig,
    base_url: str,
    requested: Optional[float],
) -> object:
    thinking_enabled = getattr(cfg, "thinking_enabled", True) is not False
    lower_model = (cfg.model or "").strip().lower()
    key = (base_url.lower(), lower_model, thinking_enabled)
    if key in _TEMPERATURE_COMPAT_CACHE:
        return _TEMPERATURE_COMPAT_CACHE[key]
    if lower_model.startswith("kimi-k"):
        # Verified live on Ark kimi-k3.2-flash: omitting temperature works in both
        # thinking_enabled=False (0.6 fixed) and thinking_enabled=True (1.0 fixed).
        return _OMIT_TEMPERATURE
    return cfg.temperature if requested is None else requested


def _build_protocol_request(
    cfg: ProviderConfig,
    messages: list[dict],
    *,
    max_tokens: Optional[int],
    temperature: Optional[float],
    stream: bool,
    json_mode: bool = False,
    temperature_override: object = None,
) -> tuple[str, dict[str, str], dict]:
    protocol = getattr(cfg, "protocol", "openai_compatible") or "openai_compatible"
    base_url = normalize_base_url(cfg.base_url, protocol).rstrip("/")
    temp = (
        temperature_override
        if temperature_override is not None
        else _resolve_proactive_temperature(cfg, base_url, temperature)
    )

    thinking_enabled = getattr(cfg, "thinking_enabled", True) is not False

    if protocol == "openai_compatible":
        payload: dict = {
            "model": cfg.model,
            "messages": messages,
        }
        if temp is not _OMIT_TEMPERATURE:
            payload["temperature"] = temp
        if stream:
            payload["stream"] = True
        if max_tokens is not None:
            payload["max_tokens"] = max_tokens
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        if not thinking_enabled:
            lower_url = base_url.lower()
            lower_model = (cfg.model or "").strip().lower()
            if (
                "bigmodel.cn" in lower_url
                or "volces.com" in lower_url
                or "volcengine.com" in lower_url
                or "moonshot" in lower_url
                or lower_model.startswith("glm")
                or lower_model.startswith("doubao")
                or lower_model.startswith("kimi-k")
            ):
                payload["thinking"] = {"type": "disabled"}
            elif "dashscope" in lower_url or lower_model.startswith("qwen"):
                payload["enable_thinking"] = False
        headers = {
            "Authorization": f"Bearer {cfg.api_key}",
            "Content-Type": "application/json",
        }
        return f"{base_url}/chat/completions", headers, payload

    system_text, turns = _extract_system_and_turns(messages)

    if protocol == "openai_responses":
        input_items = turns or [
            {"role": str(m.get("role") or "user"), "content": str(m.get("content") or "")}
            for m in messages
            if isinstance(m, dict)
        ]
        payload = {
            "model": cfg.model,
            "input": input_items,
        }
        if temp is not _OMIT_TEMPERATURE:
            payload["temperature"] = temp
        if system_text:
            payload["instructions"] = system_text
        if max_tokens is not None:
            payload["max_output_tokens"] = max_tokens
        if stream:
            payload["stream"] = True
        headers = {
            "Authorization": f"Bearer {cfg.api_key}",
            "Content-Type": "application/json",
        }
        return f"{base_url}/responses", headers, payload

    if protocol == "anthropic":
        anth_messages = [
            {
                "role": "assistant" if m["role"] == "assistant" else "user",
                "content": m["content"],
            }
            for m in turns
        ] or [{"role": "user", "content": ""}]
        payload = {
            "model": cfg.model,
            "messages": anth_messages,
            "max_tokens": max_tokens if max_tokens is not None else 16384,
        }
        if temp is not _OMIT_TEMPERATURE:
            payload["temperature"] = max(0.0, min(1.0, float(temp)))
        if system_text:
            payload["system"] = system_text
        if stream:
            payload["stream"] = True
        headers = {
            "x-api-key": cfg.api_key,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
        }
        return _anthropic_messages_url(base_url), headers, payload

    if protocol == "gemini":
        gem_base = _gemini_base_url(base_url)
        action = "streamGenerateContent?alt=sse" if stream else "generateContent"
        url = f"{gem_base}/models/{quote(cfg.model, safe='')}:{action}"
        contents = [
            {
                "role": "model" if m["role"] == "assistant" else "user",
                "parts": [{"text": m["content"]}],
            }
            for m in turns
        ] or [{"role": "user", "parts": [{"text": ""}]}]
        gen_cfg: dict = {}
        if temp is not _OMIT_TEMPERATURE:
            gen_cfg["temperature"] = float(temp)
        if max_tokens is not None:
            gen_cfg["maxOutputTokens"] = max_tokens
        if not thinking_enabled:
            gen_cfg["thinkingConfig"] = {"thinkingBudget": 0}
        if json_mode:
            gen_cfg["responseMimeType"] = "application/json"
        payload = {
            "contents": contents,
            "generationConfig": gen_cfg,
        }
        if system_text:
            payload["systemInstruction"] = {"parts": [{"text": system_text}]}
        headers = {
            "x-goog-api-key": cfg.api_key,
            "Content-Type": "application/json",
        }
        return url, headers, payload

    raise ProviderError(f"不支持的模型协议：{protocol}")


async def chat_completion(
    cfg: ProviderConfig,
    messages: list[dict],
    *,
    max_tokens: Optional[int] = 4000,
    temperature: Optional[float] = None,
    timeout: float = 180.0,
    client: Optional[httpx.AsyncClient] = None,
    scene: Optional[str] = None,
    json_mode: bool = False,
) -> str:
    """按供应商协议调用非流式文本接口，返回生成的文本。失败抛 ProviderError。"""
    clear_last_ai_call_log_id()
    started = time.monotonic()
    api_key = getattr(cfg, "api_key", "") or ""
    model = (getattr(cfg, "model", "") or "").strip()
    protocol = getattr(cfg, "protocol", "openai_compatible") or "openai_compatible"
    provider_id = getattr(cfg, "provider_id", None)
    provider_name = getattr(cfg, "provider_name", "") or ""
    secrets = [api_key] if api_key else []
    prompt_text = format_prompt_messages(messages, secrets=secrets)
    proxy: Optional[str] = None

    def _log(status: str, error_log: Optional[str] = None) -> None:
        extra_secrets = [*secrets, *([proxy] if proxy else [])]
        record_ai_call(
            scene=scene,
            provider_id=provider_id,
            provider_name=provider_name,
            protocol=protocol,
            model=model,
            stream=False,
            status=status,
            duration_ms=round((time.monotonic() - started) * 1000),
            prompt_text=prompt_text,
            error_log=error_log,
            secrets=extra_secrets,
        )

    try:
        if not api_key:
            raise ProviderError("未配置 API Key（后台「AI 模型与提示词」或后端 .env）")
        if not model:
            raise ProviderError("未配置模型名称")

        base_url = normalize_base_url(cfg.base_url, protocol).rstrip("/")
        thinking_enabled = getattr(cfg, "thinking_enabled", True) is not False
        active_json_mode = json_mode
        temp_override: object = None
        retried_json = False
        retried_temp = False

        url, headers, payload = _build_protocol_request(
            cfg,
            messages,
            max_tokens=max_tokens,
            temperature=temperature,
            stream=False,
            json_mode=active_json_mode,
            temperature_override=temp_override,
        )
        proxy = _resolve_request_proxy(url)
        try:
            client_ctx = _build_async_client(timeout, proxy, client)
            async with client_ctx as active_client:
                for _ in range(3):
                    resp = await active_client.post(url, headers=headers, json=payload, timeout=timeout)
                    if resp.status_code != 400:
                        break
                    err_text = getattr(resp, "text", "") or ""
                    err_lower = err_text.lower()
                    if active_json_mode and not retried_json and any(
                        k in err_lower for k in ("response_format", "responsemimetype", "json_object")
                    ):
                        active_json_mode = False
                        retried_json = True
                        url, headers, payload = _build_protocol_request(
                            cfg,
                            messages,
                            max_tokens=max_tokens,
                            temperature=temperature,
                            stream=False,
                            json_mode=active_json_mode,
                            temperature_override=temp_override,
                        )
                        continue
                    matched_temp, compat_temp = _extract_temperature_compat(err_text)
                    if matched_temp and not retried_temp:
                        _cache_temperature_compat(base_url, model, thinking_enabled, compat_temp)
                        temp_override = compat_temp
                        retried_temp = True
                        url, headers, payload = _build_protocol_request(
                            cfg,
                            messages,
                            max_tokens=max_tokens,
                            temperature=temperature,
                            stream=False,
                            json_mode=active_json_mode,
                            temperature_override=temp_override,
                        )
                        continue
                    break
        except httpx.HTTPError as exc:
            raise ProviderError(_redact_sensitive(f"连接失败：{_format_http_error(exc)}", api_key=api_key, proxy=proxy)) from exc

        if resp.status_code != 200:
            raise ProviderError(_redact_sensitive(f"上游返回 {resp.status_code}：{resp.text[:200]}", api_key=api_key, proxy=proxy))
        try:
            data = resp.json()
        except ValueError as exc:
            raise ProviderError(f"响应不是 JSON：{exc}") from exc
        if not isinstance(data, dict):
            raise ProviderError(f"响应结构异常：{str(data)[:200]}")

        if protocol == "openai_compatible":
            content, finish = _extract_openai_chat_text(data)
        elif protocol == "openai_responses":
            content, finish = _extract_responses_text(data)
        elif protocol == "anthropic":
            content, finish = _extract_anthropic_text(data)
        elif protocol == "gemini":
            content, finish = _extract_gemini_text(data)
        else:
            raise ProviderError(f"不支持的模型协议：{protocol}")

        if not content.strip():
            raise ProviderError(f"模型返回空内容（finish_reason={finish or '未知'}）")
    except Exception as exc:
        _log("error", f"{type(exc).__name__}: {exc}")
        raise

    _log("success", None)
    return content.strip()


def iter_sse_pieces(lines: Iterable[str]) -> Iterable[tuple[str, Optional[str]]]:
    """解析 chat/completions 的 SSE 行流 → (增量文本, finish_reason)。纯函数便于测试。

    网关行为各异：可能发纯字符串 data、{"error":...} 错误事件、choices 缺失/非列表，
    全部做类型防御——错误事件转 ProviderError，其余静默跳过。
    """
    for line in lines:
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            break
        try:
            obj = json.loads(data)
        except ValueError:
            continue
        if not isinstance(obj, dict):
            continue
        error = obj.get("error")
        if error:
            msg = error.get("message") if isinstance(error, dict) else str(error)
            raise ProviderError(f"上游流式返回错误：{msg}")
        choices = obj.get("choices")
        if not isinstance(choices, list) or not choices:
            continue
        choice = choices[0]
        if not isinstance(choice, dict):
            continue
        delta = choice.get("delta") or {}
        # 推理模型的 reasoning_content 增量不算输出进度
        piece = delta.get("content") or choice.get("message", {}).get("content") or ""
        finish = choice.get("finish_reason")
        if piece or finish:
            yield piece, finish


def iter_responses_sse_pieces(lines: Iterable[str]) -> Iterable[tuple[str, Optional[str]]]:
    """解析 OpenAI Responses API 的 SSE 行流 → (增量文本, finish_reason)。"""
    for line in lines:
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            break
        try:
            obj = json.loads(data)
        except ValueError:
            continue
        if not isinstance(obj, dict):
            continue
        ev_type = str(obj.get("type") or "")
        if ev_type in ("error", "response.failed") or obj.get("error"):
            err = obj.get("error") or (obj.get("response") or {}).get("error") or obj
            msg = err.get("message") if isinstance(err, dict) else str(err)
            raise ProviderError(f"上游流式返回错误：{msg}")
        if ev_type == "response.output_text.delta":
            delta = obj.get("delta") or ""
            if isinstance(delta, str) and delta:
                yield delta, None
        elif ev_type in ("response.completed", "response.incomplete"):
            resp_obj = obj.get("response") or {}
            status = resp_obj.get("status") or ev_type.split(".")[-1]
            yield "", str(status)


def iter_anthropic_sse_pieces(lines: Iterable[str]) -> Iterable[tuple[str, Optional[str]]]:
    """解析 Anthropic /v1/messages 的 SSE 行流 → (增量文本, stop_reason)。"""
    for line in lines:
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            break
        try:
            obj = json.loads(data)
        except ValueError:
            continue
        if not isinstance(obj, dict):
            continue
        ev_type = str(obj.get("type") or "")
        if ev_type == "error" or obj.get("error"):
            err = obj.get("error") or obj
            msg = err.get("message") if isinstance(err, dict) else str(err)
            raise ProviderError(f"Anthropic 流式返回错误：{msg}")
        if ev_type == "content_block_delta":
            delta = obj.get("delta") or {}
            if isinstance(delta, dict) and delta.get("type") == "text_delta":
                piece = delta.get("text") or ""
                if piece:
                    yield str(piece), None
        elif ev_type == "message_delta":
            delta = obj.get("delta") or {}
            stop_reason = delta.get("stop_reason") if isinstance(delta, dict) else None
            if stop_reason:
                yield "", str(stop_reason)


def iter_gemini_sse_pieces(lines: Iterable[str]) -> Iterable[tuple[str, Optional[str]]]:
    """解析 Gemini streamGenerateContent?alt=sse 的 SSE 行流 → (增量文本, finishReason)。"""
    for line in lines:
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            break
        try:
            obj = json.loads(data)
        except ValueError:
            continue
        if not isinstance(obj, dict):
            continue
        if obj.get("error"):
            err = obj["error"]
            msg = err.get("message") if isinstance(err, dict) else str(err)
            raise ProviderError(f"Gemini 流式返回错误：{msg}")
        candidates = obj.get("candidates")
        if not isinstance(candidates, list) or not candidates:
            continue
        cand = candidates[0]
        if not isinstance(cand, dict):
            continue
        parts = (cand.get("content") or {}).get("parts") or []
        text = "".join(
            part.get("text", "")
            for part in parts
            if isinstance(part, dict) and part.get("thought") is not True and isinstance(part.get("text"), str)
        )
        finish = cand.get("finishReason")
        if text or finish:
            yield text, finish


def _iter_protocol_sse(protocol: str, lines: Iterable[str]) -> Iterable[tuple[str, Optional[str]]]:
    if protocol == "openai_compatible":
        return iter_sse_pieces(lines)
    if protocol == "openai_responses":
        return iter_responses_sse_pieces(lines)
    if protocol == "anthropic":
        return iter_anthropic_sse_pieces(lines)
    if protocol == "gemini":
        return iter_gemini_sse_pieces(lines)
    raise ProviderError(f"不支持的模型协议：{protocol}")


def _extract_sse_thinking_piece(protocol: str, line: str) -> str:
    """提取流式思考/推理片段（仅用于实时进度反馈，绝不拼入最终输出文本）。"""
    if not line.startswith("data:"):
        return ""
    data = line[5:].strip()
    if not data or data == "[DONE]":
        return ""
    try:
        obj = json.loads(data)
    except ValueError:
        return ""
    if not isinstance(obj, dict):
        return ""

    if protocol == "openai_compatible":
        choices = obj.get("choices")
        if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
            return ""
        delta = choices[0].get("delta") or {}
        if not isinstance(delta, dict):
            return ""
        piece = delta.get("reasoning_content") or delta.get("reasoning") or ""
        return piece if isinstance(piece, str) else ""

    if protocol == "openai_responses":
        ev_type = str(obj.get("type") or "")
        if ev_type in ("response.reasoning_text.delta", "response.reasoning_summary_text.delta"):
            delta = obj.get("delta") or ""
            return delta if isinstance(delta, str) else ""
        return ""

    if protocol == "anthropic":
        if str(obj.get("type") or "") == "content_block_delta":
            delta = obj.get("delta") or {}
            if isinstance(delta, dict) and delta.get("type") == "thinking_delta":
                thinking = delta.get("thinking") or ""
                return thinking if isinstance(thinking, str) else ""
        return ""

    if protocol == "gemini":
        candidates = obj.get("candidates")
        if not isinstance(candidates, list) or not candidates or not isinstance(candidates[0], dict):
            return ""
        parts = (candidates[0].get("content") or {}).get("parts") or []
        return "".join(
            part.get("text", "")
            for part in parts
            if isinstance(part, dict) and part.get("thought") is True and isinstance(part.get("text"), str)
        )

    return ""


async def chat_completion_stream(
    cfg: ProviderConfig,
    messages: list[dict],
    *,
    max_tokens: Optional[int] = None,
    temperature: Optional[float] = None,
    timeout: float = 300.0,
    on_delta: Optional[Callable[[str], None]] = None,
    on_thinking: Optional[Callable[[str], None]] = None,
    client: Optional[httpx.AsyncClient] = None,
    scene: Optional[str] = None,
) -> str:
    """按供应商协议流式调用文本接口，边收边回调 on_delta / on_thinking（用于进度条）。"""
    clear_last_ai_call_log_id()
    started = time.monotonic()
    api_key = getattr(cfg, "api_key", "") or ""
    model = (getattr(cfg, "model", "") or "").strip()
    protocol = getattr(cfg, "protocol", "openai_compatible") or "openai_compatible"
    provider_id = getattr(cfg, "provider_id", None)
    provider_name = getattr(cfg, "provider_name", "") or ""
    secrets = [api_key] if api_key else []
    prompt_text = format_prompt_messages(messages, secrets=secrets)
    proxy: Optional[str] = None

    def _log(status: str, error_log: Optional[str] = None) -> None:
        extra_secrets = [*secrets, *([proxy] if proxy else [])]
        record_ai_call(
            scene=scene,
            provider_id=provider_id,
            provider_name=provider_name,
            protocol=protocol,
            model=model,
            stream=True,
            status=status,
            duration_ms=round((time.monotonic() - started) * 1000),
            prompt_text=prompt_text,
            error_log=error_log,
            secrets=extra_secrets,
        )

    try:
        if not api_key:
            raise ProviderError("未配置 API Key（后台「AI 模型与提示词」或后端 .env）")
        if not model:
            raise ProviderError("未配置模型名称")

        base_url = normalize_base_url(cfg.base_url, protocol).rstrip("/")
        thinking_enabled = getattr(cfg, "thinking_enabled", True) is not False
        temp_override: object = None
        retried_temp = False

        url, headers, payload = _build_protocol_request(
            cfg,
            messages,
            max_tokens=max_tokens,
            temperature=temperature,
            stream=True,
            temperature_override=temp_override,
        )
        chunks: list[str] = []
        finish_reason: Optional[str] = None
        proxy = _resolve_request_proxy(url)
        try:
            client_ctx = _build_async_client(timeout, proxy, client)
            async with client_ctx as active_client:
                for _ in range(2):
                    retry_stream = False
                    async with active_client.stream("POST", url, headers=headers, json=payload, timeout=timeout) as resp:
                        if resp.status_code != 200:
                            body = (await resp.aread()).decode("utf-8", "replace")
                            if resp.status_code == 400 and not retried_temp:
                                matched_temp, compat_temp = _extract_temperature_compat(body)
                                if matched_temp:
                                    _cache_temperature_compat(base_url, model, thinking_enabled, compat_temp)
                                    temp_override = compat_temp
                                    retried_temp = True
                                    url, headers, payload = _build_protocol_request(
                                        cfg,
                                        messages,
                                        max_tokens=max_tokens,
                                        temperature=temperature,
                                        stream=True,
                                        temperature_override=temp_override,
                                    )
                                    retry_stream = True
                            if not retry_stream:
                                raise ProviderError(_redact_sensitive(f"上游返回 {resp.status_code}：{body[:200]}", api_key=api_key, proxy=proxy))
                        else:
                            async for line in resp.aiter_lines():
                                if on_thinking is not None:
                                    thought = _extract_sse_thinking_piece(protocol, line)
                                    if thought:
                                        on_thinking(thought)
                                for piece, finish in _iter_protocol_sse(protocol, [line]):
                                    if finish:
                                        finish_reason = finish
                                    if piece:
                                        chunks.append(piece)
                                        if on_delta:
                                            on_delta(piece)
                    if not retry_stream:
                        break
        except ProviderError:
            raise
        except httpx.HTTPError as exc:
            raise ProviderError(_redact_sensitive(f"连接失败：{_format_http_error(exc)}", api_key=api_key, proxy=proxy)) from exc

        text = "".join(chunks).strip()
        if not text:
            raise ProviderError(f"模型返回空内容（finish_reason={finish_reason or '未知'}）")
    except Exception as exc:
        _log("error", f"{type(exc).__name__}: {exc}")
        raise

    _log("success", None)
    return text
