"""AI 供应商配置与 OpenAI 兼容 chat/completions 调用（非流式 + 流式）。

配置解析优先级：DB（app_settings，后台管理页可改）> .env > 内置默认。
支持任意 OpenAI 兼容中转站：只需 base_url + api_key + model。
"""

import json
from dataclasses import dataclass, field
from typing import Callable, Iterable, Optional

import httpx
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.app_setting import AppSetting

BASE_URL_KEY = "ai.base_url"
API_KEY_KEY = "ai.api_key"
MODEL_KEY = "ai.model"
TEMPERATURE_KEY = "ai.temperature"

# 图像生成（OpenAI 兼容 images/generations）：base_url/api_key 默认继承文本模型
IMAGE_BASE_URL_KEY = "image.base_url"
IMAGE_API_KEY_KEY = "image.api_key"
IMAGE_MODEL_KEY = "image.model"
IMAGE_SIZE_KEY = "image.size"
IMAGE_ENABLED_KEY = "image.enabled"

_PROVIDER_KEYS = (
    BASE_URL_KEY, API_KEY_KEY, MODEL_KEY, TEMPERATURE_KEY,
    IMAGE_BASE_URL_KEY, IMAGE_API_KEY_KEY, IMAGE_MODEL_KEY, IMAGE_SIZE_KEY, IMAGE_ENABLED_KEY,
)

DEFAULT_IMAGE_MODEL = "wan2.7-image-pro"


class ProviderError(RuntimeError):
    """中转站调用/配置错误（信息可直接展示给管理页）。"""


@dataclass
class ProviderConfig:
    base_url: str
    api_key: str
    model: str
    temperature: float
    # 每个字段实际来源："db" | "env" | "default"
    sources: dict = field(default_factory=dict)


@dataclass
class ImageProviderConfig:
    base_url: str
    api_key: str
    model: str
    size: str
    enabled: bool
    # 每个字段实际来源："db" | "env" | "default" | "inherit"（继承文本模型）
    sources: dict = field(default_factory=dict)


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


def normalize_base_url(url: str) -> str:
    """剥掉误填的端点后缀和多余斜杠：base_url 只应到 /v1 这一级。

    用户在管理页常把完整接口地址粘进来（…/v1/chat/completions），
    不处理的话实际请求会变成 …/chat/completions/chat/completions → 404。
    """
    url = (url or "").strip().rstrip("/")
    for suffix in ("/chat/completions", "/images/generations", "/completions", "/responses"):
        if url.lower().endswith(suffix):
            url = url[: -len(suffix)].rstrip("/")
    return url


def resolve_provider(db: Optional[Session] = None) -> ProviderConfig:
    """合并 DB / env / 默认值，得到一套可直接调用的供应商配置。"""
    env = get_settings()
    stored = _stored_settings(db)

    def pick(key: str, env_value: str, default: str) -> tuple[str, str]:
        if stored.get(key):
            return stored[key], "db"
        env_value = (env_value or "").strip()
        if env_value:
            return env_value, "env"
        return default, "default"

    base_url, base_src = pick(BASE_URL_KEY, env.GLM_API_BASE or env.DEEPSEEK_API_URL,
                              "https://open.bigmodel.cn/api/paas/v4")
    base_url = normalize_base_url(base_url)
    api_key, key_src = pick(API_KEY_KEY, env.GLM_API_KEY or env.DEEPSEEK_API_KEY, "")
    # 模型默认值跟着 base_url 走，避免「deepseek 地址 + glm 模型」这类错配
    default_model = "deepseek-v4-flash" if "deepseek" in base_url else env.GLM_MODEL or "glm-4.7"
    model, model_src = pick(MODEL_KEY, env.GLM_MODEL if "deepseek" not in base_url else "",
                            default_model)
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
        model=model,
        temperature=temperature,
        sources={"base_url": base_src, "api_key": key_src, "model": model_src,
                 "temperature": temp_src},
    )


def mask_secret(value: str) -> str:
    if not value:
        return ""
    if len(value) <= 8:
        return "****"
    return f"{value[:4]}****{value[-4:]}"


def resolve_image_provider(db: Optional[Session] = None) -> ImageProviderConfig:
    """图像生成配置：DB(image.*) > env(IMAGE_*) > 继承文本模型(ai.*/GLM_*) + 内置默认。

    生产中文本模型已是阿里云百炼 compatible-mode（同一个 API Key 可调
    images/generations），因此 base_url/api_key 留空继承即可直接使用；
    默认模型 wan2.7-image-pro。enabled 是付费开关，默认关（opt-in）。
    """
    env = get_settings()
    stored = _stored_settings(db)
    chat = resolve_provider(db)

    def pick(key: str, env_value: str, default: str, default_source: str) -> tuple[str, str]:
        if stored.get(key):
            return stored[key], "db"
        env_value = (env_value or "").strip()
        if env_value:
            return env_value, "env"
        return default, default_source

    base_url, base_src = pick(IMAGE_BASE_URL_KEY, env.IMAGE_API_BASE, chat.base_url, "inherit")
    api_key, key_src = pick(IMAGE_API_KEY_KEY, env.IMAGE_API_KEY, chat.api_key, "inherit")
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
        base_url=normalize_base_url(base_url).rstrip("/"),
        api_key=api_key,
        model=model,
        size=size,
        enabled=enabled,
        sources={"base_url": base_src, "api_key": key_src, "model": model_src,
                 "size": size_src, "enabled": enabled_src},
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


async def chat_completion(
    cfg: ProviderConfig,
    messages: list[dict],
    *,
    max_tokens: Optional[int] = 4000,
    temperature: Optional[float] = None,
    timeout: float = 180.0,
) -> str:
    """调用 {base_url}/chat/completions（非流式），返回首个 choice 的文本。失败抛 ProviderError。"""
    if not cfg.api_key:
        raise ProviderError("未配置 API Key（后台「AI 设置」或后端 .env）")
    payload = {
        "model": cfg.model,
        "messages": messages,
        "temperature": cfg.temperature if temperature is None else temperature,
    }
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(
                f"{cfg.base_url}/chat/completions",
                headers={
                    "Authorization": f"Bearer {cfg.api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
    except httpx.HTTPError as exc:
        raise ProviderError(f"连接失败：{exc}") from exc

    if resp.status_code != 200:
        raise ProviderError(f"上游返回 {resp.status_code}：{resp.text[:200]}")
    try:
        data = resp.json()
    except ValueError as exc:
        raise ProviderError(f"响应不是 JSON：{exc}") from exc
    if isinstance(data, dict) and data.get("error"):
        err = data["error"]
        msg = err.get("message") if isinstance(err, dict) else str(err)
        raise ProviderError(f"上游返回错误：{msg}")
    choices = data.get("choices") if isinstance(data, dict) else None
    if not isinstance(choices, list) or not choices:
        raise ProviderError(f"响应缺少 choices：{str(data)[:200]}")
    choice = choices[0]
    if not isinstance(choice, dict):
        raise ProviderError("响应 choices[0] 结构异常")
    content = choice.get("message", {}).get("content") or ""
    finish = choice.get("finish_reason")
    if not content.strip():
        # 推理模型常见：max_tokens 被推理吃光、或内容被安全拦截
        raise ProviderError(f"模型返回空内容（finish_reason={finish or '未知'}）")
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


async def chat_completion_stream(
    cfg: ProviderConfig,
    messages: list[dict],
    *,
    temperature: Optional[float] = None,
    timeout: float = 300.0,
    on_delta: Optional[Callable[[str], None]] = None,
) -> str:
    """流式调用 {base_url}/chat/completions，边收边回调 on_delta（用于进度条）。"""
    if not cfg.api_key:
        raise ProviderError("未配置 API Key（后台「AI 设置」或后端 .env）")
    payload = {
        "model": cfg.model,
        "messages": messages,
        "temperature": cfg.temperature if temperature is None else temperature,
        "stream": True,
    }
    chunks: list[str] = []
    finish_reason: Optional[str] = None
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            async with client.stream(
                "POST",
                f"{cfg.base_url}/chat/completions",
                headers={
                    "Authorization": f"Bearer {cfg.api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
            ) as resp:
                if resp.status_code != 200:
                    body = (await resp.aread()).decode("utf-8", "replace")
                    raise ProviderError(f"上游返回 {resp.status_code}：{body[:200]}")
                async for line in resp.aiter_lines():
                    for piece, finish in iter_sse_pieces([line]):
                        if finish:
                            finish_reason = finish
                        if piece:
                            chunks.append(piece)
                            if on_delta:
                                on_delta(piece)
    except ProviderError:
        raise
    except httpx.HTTPError as exc:
        raise ProviderError(f"连接失败：{exc}") from exc

    text = "".join(chunks).strip()
    if not text:
        raise ProviderError(f"模型返回空内容（finish_reason={finish_reason or '未知'}）")
    return text
