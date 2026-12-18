"""Theme image generation via an OpenAI-compatible /images/generations endpoint.

Provider failures never discard content. Paid generation is opt-in
(image.enabled / IMAGE_ENABLED) and never auto-retried.
"""

import asyncio
import base64
import hashlib
import io
import json
import logging
import re
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Iterable, Optional
from urllib.parse import quote, urlsplit

import httpx
from PIL import Image
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.utils import oss
from app.utils.ai_call_log import record_ai_call
from app.utils.provider import (
    ImageProviderConfig,
    _format_http_error,
    _gemini_base_url,
    _redact_sensitive,
    _resolve_request_proxy,
    resolve_image_provider,
)

logger = logging.getLogger("easyspeak.image_gen")
MAX_IMAGE_BYTES = 10 * 1024 * 1024
IMAGE_NAME = re.compile(r"^[a-f0-9]{64}\.(png|jpg|webp)$")
IMAGE_SUFFIXES = (".png", ".jpg", ".webp")
GENERATION_TIMEOUT = 240.0
OPTIMIZED_MAX_DIM = 1600
OPTIMIZED_QUALITY = 82
CATEGORY_SCENES = {
    "life": "A neighborhood cafe counter, coffee and a friendly everyday exchange",
    "travel": "A traveler with a suitcase asking directions at a city transit stop",
    "work": "Two colleagues discussing a project across a tidy modern desk",
    "social": "Friends sharing a relaxed conversation at a park picnic table",
    "shopping": "A shopper choosing fresh groceries at a neighborhood store",
    "health": "A calm clinic reception with a professional greeting a visitor",
    "education": "Learners practicing English around a library study table",
    "communication": "A desk with a phone, an open laptop and a personal note",
    "emergency": "A first-aid station and a helper offering assistance, no injury",
    "entertainment": "Friends outside a cinema with music and film props, no lettering",
}
_STYLE = (
    "Editorial scene illustration for an English practice app. Flat cut-paper "
    "geometric shapes, crisp charcoal outlines, light neutral background, "
    "mint, coral, yellow and restrained violet accents, subtle paper texture. "
    "Show a recognizable setting with one coherent focal scene. Keep important "
    "subjects in the middle third with quiet space at the top and bottom for a "
    "wide cover crop. No text, letters, numbers, logos, UI frames or watermarks."
)


class ImageGenerationError(Exception):
    """Sanitized provider failure, safe for operator output."""


def image_generation_enabled(db: Optional[Session] = None) -> bool:
    cfg = resolve_image_provider(db)
    return cfg.enabled and bool(cfg.api_key)


def build_prompt(theme_zh: str, theme_en: str, category: str, fallback: bool = False) -> str:
    subject = CATEGORY_SCENES.get(category, CATEGORY_SCENES["life"]) if fallback else f"{theme_zh} ({theme_en})"
    return f"{_STYLE} Scene: {subject}. Landscape 3:2 composition."


def theme_fingerprint(content: DailyContent) -> tuple[str, str, str]:
    return content.theme_zh, content.theme_en, content.category


def sniff_image_type(data: bytes) -> Optional[str]:
    """按魔数判定图片类型；不信任上游 content-type。"""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _suffix_for(media_type: str) -> str:
    try:
        return {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}[media_type]
    except KeyError:
        raise ImageGenerationError(f"不支持的图片类型：{media_type}") from None


async def _download(client: httpx.AsyncClient, url: str) -> tuple[bytes, str]:
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.username or parsed.password:
        raise ImageGenerationError("Image URL is not a plain https address.")
    chunks = []
    size = 0
    # Provider result URLs are pre-signed; do not attach credentials or follow redirects.
    async with client.stream("GET", url, follow_redirects=False) as response:
        response.raise_for_status()
        async for chunk in response.aiter_bytes():
            size += len(chunk)
            if size > MAX_IMAGE_BYTES:
                raise ImageGenerationError("Image exceeds the download size limit.")
            chunks.append(chunk)
    data = b"".join(chunks)
    media_type = sniff_image_type(data)
    if not media_type:
        raise ImageGenerationError("Image output format does not match its content.")
    return data, media_type


def _is_dashscope(base_url: str) -> bool:
    return "dashscope.aliyuncs.com" in base_url


def _is_gemini(cfg: ImageProviderConfig) -> bool:
    if (getattr(cfg, "protocol", "") or "").strip().lower() == "gemini":
        return True
    host = (urlsplit(cfg.base_url).hostname or "").strip().lower()
    return host == "generativelanguage.googleapis.com"


_GEMINI_ASPECT_RATIOS: tuple[tuple[str, float], ...] = (
    ("1:1", 1.0),
    ("3:2", 3 / 2),
    ("2:3", 2 / 3),
    ("4:3", 4 / 3),
    ("3:4", 3 / 4),
    ("4:5", 4 / 5),
    ("5:4", 5 / 4),
    ("16:9", 16 / 9),
    ("9:16", 9 / 16),
    ("21:9", 21 / 9),
)


def _gemini_image_config(size: str) -> dict:
    cleaned = (size or "").strip()
    if not cleaned:
        return {}
    if re.fullmatch(r"(?:0\.5|1|2|4)k", cleaned, flags=re.IGNORECASE):
        return {"imageSize": cleaned.upper()}
    for ratio, _ in _GEMINI_ASPECT_RATIOS:
        if cleaned == ratio:
            return {"aspectRatio": ratio}
    match = re.fullmatch(r"(\d+)\s*[xX*]\s*(\d+)", cleaned)
    if match:
        w, h = int(match.group(1)), int(match.group(2))
        if w > 0 and h > 0:
            target = w / h
            best = min(_GEMINI_ASPECT_RATIOS, key=lambda item: abs(target - item[1]))[0]
            return {"aspectRatio": best}
    return {}


def _first_image_url_or_b64(item: dict) -> tuple[Optional[str], Optional[str]]:
    url = item.get("url") if isinstance(item.get("url"), str) else None
    b64 = item.get("b64_json") if isinstance(item.get("b64_json"), str) else None
    return url, b64


async def _generate_openai(client: httpx.AsyncClient, cfg: ImageProviderConfig, prompt: str) -> tuple[bytes, str]:
    """通用 OpenAI 兼容：POST {base_url}/images/generations，data[0].url / b64_json。"""
    body: dict = {"model": cfg.model, "prompt": prompt, "n": 1}
    if cfg.size:
        body["size"] = cfg.size
    resp = await client.post(
        f"{cfg.base_url}/images/generations",
        headers={"Authorization": f"Bearer {cfg.api_key}", "Content-Type": "application/json"},
        json=body,
    )
    if resp.status_code != 200:
        # 401/402/403 的响应体可能回显凭证，只给脱敏信息
        if resp.status_code in (401, 402, 403):
            raise ImageGenerationError("图像服务拒绝该请求（额度/权限），请检查 API Key 与模型权限")
        raise ImageGenerationError(_redact_sensitive(f"图像服务返回 {resp.status_code}：{resp.text[:200]}", api_key=cfg.api_key))
    try:
        data = resp.json()
    except ValueError:
        raise ImageGenerationError("图像服务返回的不是 JSON") from None
    items = data.get("data") if isinstance(data, dict) else None
    if not isinstance(items, list) or not items or not isinstance(items[0], dict):
        raise ImageGenerationError(f"图像响应缺少 data：{str(data)[:200]}")
    url, b64 = _first_image_url_or_b64(items[0])
    if b64:
        return _decode_b64(b64)
    if not url:
        raise ImageGenerationError("图像响应既没有 url 也没有 b64_json")
    return await _download(client, url)


async def _generate_dashscope(client: httpx.AsyncClient, cfg: ImageProviderConfig, prompt: str) -> tuple[bytes, str]:
    """阿里云百炼原生 multimodal-generation（wan2.x 系列的实际端点，compatible-mode
    的 /images/generations 不承载万相模型）。同步调用，单轮 user 消息。"""
    parsed = urlsplit(cfg.base_url)
    endpoint = f"{parsed.scheme}://{parsed.netloc}/api/v1/services/aigc/multimodal-generation/generation"
    parameters: dict = {"n": 1, "watermark": False}
    if cfg.size:
        parameters["size"] = cfg.size.replace("x", "*")  # 原生 API 像素分隔符是 *
    resp = await client.post(
        endpoint,
        headers={"Authorization": f"Bearer {cfg.api_key}", "Content-Type": "application/json"},
        json={
            "model": cfg.model,
            "input": {"messages": [{"role": "user", "content": [{"text": prompt}]}]},
            "parameters": parameters,
        },
    )
    if resp.status_code != 200:
        if resp.status_code in (401, 402, 403):
            raise ImageGenerationError("图像服务拒绝该请求（额度/权限），请检查 API Key 与模型权限")
        raise ImageGenerationError(_redact_sensitive(f"图像服务返回 {resp.status_code}：{resp.text[:200]}", api_key=cfg.api_key))
    try:
        data = resp.json()
    except ValueError:
        raise ImageGenerationError("图像服务返回的不是 JSON") from None
    try:
        contents = data["output"]["choices"][0]["message"]["content"]
        url = next(piece["image"] for piece in contents if isinstance(piece, dict) and piece.get("image"))
    except (KeyError, IndexError, TypeError, StopIteration):
        raise ImageGenerationError(f"万相响应缺少图片：{str(data)[:200]}") from None
    if not isinstance(url, str) or not url:
        raise ImageGenerationError("万相响应的 image 字段无效")
    return await _download(client, url)


def _decode_b64(b64: str) -> tuple[bytes, str]:
    try:
        raw = base64.b64decode(b64)
    except (ValueError, TypeError):
        raise ImageGenerationError("图像 b64_json 解码失败") from None
    if len(raw) > MAX_IMAGE_BYTES:
        raise ImageGenerationError("Image exceeds the download size limit.")
    media_type = sniff_image_type(raw)
    if not media_type:
        raise ImageGenerationError("Image output format does not match its content.")
    return raw, media_type


async def _generate_gemini(
    client: httpx.AsyncClient,
    cfg: ImageProviderConfig,
    prompt: str,
    *,
    proxy: Optional[str] = None,
) -> tuple[bytes, str]:
    """Google Gemini 原生生图：nano-banana / gemini-*-image 走 generateContent，imagen-* 走 predict。"""
    gem_base = _gemini_base_url(cfg.base_url)
    model_name = (cfg.model or "").strip()
    headers = {"x-goog-api-key": cfg.api_key, "Content-Type": "application/json"}
    image_cfg = _gemini_image_config(cfg.size)

    if model_name.lower().startswith("imagen"):
        url = f"{gem_base}/models/{quote(model_name, safe='')}:predict"
        params: dict = {"sampleCount": 1}
        if image_cfg.get("aspectRatio"):
            params["aspectRatio"] = image_cfg["aspectRatio"]
        resp = await client.post(
            url,
            headers=headers,
            json={"instances": [{"prompt": prompt}], "parameters": params},
        )
        if resp.status_code != 200:
            if resp.status_code in (401, 402, 403):
                raise ImageGenerationError("图像服务拒绝该请求（额度/权限），请检查 API Key 与模型权限")
            raise ImageGenerationError(_redact_sensitive(f"图像服务返回 {resp.status_code}：{resp.text[:200]}", api_key=cfg.api_key, proxy=proxy))
        try:
            data = resp.json()
        except ValueError:
            raise ImageGenerationError("Gemini Imagen 响应不是 JSON") from None
        preds = data.get("predictions") if isinstance(data, dict) else None
        if not isinstance(preds, list) or not preds or not isinstance(preds[0], dict):
            raise ImageGenerationError(f"Gemini Imagen 响应缺少 predictions：{str(data)[:200]}")
        b64 = preds[0].get("bytesBase64Encoded")
        if not isinstance(b64, str) or not b64:
            raise ImageGenerationError("Gemini Imagen 响应缺少 bytesBase64Encoded")
        return _decode_b64(b64)

    url = f"{gem_base}/models/{quote(model_name, safe='')}:generateContent"
    gen_cfg: dict = {"responseModalities": ["TEXT", "IMAGE"]}
    if image_cfg:
        gen_cfg["imageConfig"] = image_cfg
    resp = await client.post(
        url,
        headers=headers,
        json={
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": gen_cfg,
        },
    )
    if resp.status_code != 200:
        if resp.status_code in (401, 402, 403):
            raise ImageGenerationError("图像服务拒绝该请求（额度/权限），请检查 API Key 与模型权限")
        raise ImageGenerationError(_redact_sensitive(f"图像服务返回 {resp.status_code}：{resp.text[:200]}", api_key=cfg.api_key, proxy=proxy))
    try:
        data = resp.json()
    except ValueError:
        raise ImageGenerationError("Gemini 生图响应不是 JSON") from None
    if not isinstance(data, dict):
        raise ImageGenerationError(f"Gemini 生图响应结构异常：{str(data)[:200]}")
    if data.get("error"):
        err = data["error"]
        msg = err.get("message") if isinstance(err, dict) else str(err)
        raise ImageGenerationError(_redact_sensitive(f"Gemini 生图错误：{msg}", api_key=cfg.api_key, proxy=proxy))
    cands = data.get("candidates")
    if not isinstance(cands, list) or not cands or not isinstance(cands[0], dict):
        raise ImageGenerationError(f"Gemini 生图响应缺少 candidates：{str(data)[:200]}")

    cand = cands[0]
    parts = (cand.get("content") or {}).get("parts") or []
    preferred_b64: Optional[str] = None
    fallback_b64: Optional[str] = None
    text_snippets: list[str] = []
    for part in parts:
        if not isinstance(part, dict):
            continue
        is_thought = part.get("thought") is True
        inline = part.get("inlineData") or part.get("inline_data")
        if isinstance(inline, dict):
            raw_b64 = inline.get("data")
            if isinstance(raw_b64, str) and raw_b64.strip():
                if not is_thought and preferred_b64 is None:
                    preferred_b64 = raw_b64
                    break
                if fallback_b64 is None:
                    fallback_b64 = raw_b64
        txt = part.get("text")
        if not is_thought and isinstance(txt, str) and txt.strip():
            text_snippets.append(txt.strip())

    chosen_b64 = preferred_b64 or fallback_b64
    if chosen_b64:
        return _decode_b64(chosen_b64)
    finish_reason = cand.get("finishReason") or "未知"
    snippet = " ".join(text_snippets)[:160]
    raise ImageGenerationError(f"Gemini 响应未包含图片（finishReason={finish_reason}）：{snippet}")


async def _generate(cfg: ImageProviderConfig, prompt: str) -> tuple[bytes, str]:
    proxy = _resolve_request_proxy(cfg.base_url)
    client_kwargs: dict = {
        "timeout": httpx.Timeout(120.0, connect=15.0),
        "follow_redirects": False,
    }
    if proxy:
        client_kwargs["proxy"] = proxy
    async with httpx.AsyncClient(**client_kwargs) as client:
        if _is_dashscope(cfg.base_url):
            return await _generate_dashscope(client, cfg, prompt)
        if _is_gemini(cfg):
            return await _generate_gemini(client, cfg, prompt, proxy=proxy)
        return await _generate_openai(client, cfg, prompt)


async def generate_image(prompt: str, cfg: Optional[ImageProviderConfig] = None) -> tuple[bytes, str]:
    """生成一张图，返回 (bytes, media_type)。按 base_url/protocol 自动选择协议：
    dashscope → 百炼原生；gemini / generativelanguage.googleapis.com → Gemini 原生；
    其余 → OpenAI 兼容 /images/generations。单次请求、不自动重试（付费操作）。
    """
    started = time.monotonic()
    if cfg is None:
        cfg = resolve_image_provider()
    api_key = getattr(cfg, "api_key", "") or ""
    protocol = (
        "image_dashscope"
        if _is_dashscope(cfg.base_url)
        else ("image_gemini" if _is_gemini(cfg) else "image_openai")
    )
    proxy = _resolve_request_proxy(cfg.base_url)
    secrets = [s for s in (api_key, proxy) if s]

    def _log(status: str, error_log: Optional[str] = None) -> None:
        record_ai_call(
            scene="image_gen",
            provider_id=getattr(cfg, "provider_id", None),
            provider_name=getattr(cfg, "provider_name", "") or "",
            protocol=protocol,
            model=(getattr(cfg, "model", "") or "").strip(),
            stream=False,
            status=status,
            duration_ms=round((time.monotonic() - started) * 1000),
            prompt_text=prompt,
            error_log=error_log,
            secrets=secrets,
        )

    if not api_key:
        err = ImageGenerationError("未配置图像 API Key（后台「AI 设置」，或留空继承文本模型配置）")
        _log("error", str(err))
        raise err
    try:
        result = await asyncio.wait_for(_generate(cfg, prompt), timeout=GENERATION_TIMEOUT)
    except ImageGenerationError as exc:
        _log("error", _redact_sensitive(f"{type(exc).__name__}: {exc}", api_key=api_key, proxy=proxy))
        raise
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        message = "图像服务拒绝该请求（额度/权限）" if status in (401, 402, 403) else f"Image provider rejected the request (HTTP {status})."
        _log("error", f"HTTPStatusError {status}: {message}")
        raise ImageGenerationError(message) from None
    except (asyncio.TimeoutError, httpx.TimeoutException) as exc:
        detail = _format_http_error(exc) if isinstance(exc, httpx.HTTPError) else type(exc).__name__
        _log("error", _redact_sensitive(detail, api_key=api_key, proxy=proxy))
        raise ImageGenerationError("Image provider timed out.") from None
    except (httpx.HTTPError, ValueError) as exc:
        if isinstance(exc, httpx.HTTPError):
            detail = _format_http_error(exc)
            _log("error", _redact_sensitive(detail, api_key=api_key, proxy=proxy))
            raise ImageGenerationError(_redact_sensitive(f"图像服务连接失败：{detail}", api_key=api_key, proxy=proxy)) from None
        _log("error", f"{type(exc).__name__}: {exc}")
        raise ImageGenerationError("Image provider returned invalid data or timed out.") from None
    _log("success", None)
    return result


def optimize_image(
    data: bytes, media_type: str, *, max_dim: int = OPTIMIZED_MAX_DIM, quality: int = OPTIMIZED_QUALITY,
) -> tuple[bytes, str]:
    """压缩：最长边 ≤ max_dim 的 WebP。无法解码或编码失败时原样返回（保留原类型）。

    生成图默认 2048² PNG（约 6MB），压缩后通常 100–300KB，显著降低加载耗时。
    """
    try:
        with Image.open(io.BytesIO(data)) as img:
            img.load()
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA")
            if max(img.size) > max_dim:
                img.thumbnail((max_dim, max_dim), Image.LANCZOS)
            buffer = io.BytesIO()
            img.save(buffer, format="WEBP", quality=quality, method=4)
            optimized = buffer.getvalue()
    except Exception:  # noqa: BLE001 — 解码失败不阻断存储
        logger.warning("image optimization failed; storing original bytes")
        return data, media_type
    if sniff_image_type(optimized) != "image/webp":
        return data, media_type
    return optimized, "image/webp"


def _remove_stale_category_variants(name: str, keep_filename: str) -> None:
    """大类图换成 .webp 后清理同名的旧后缀，避免旧 PNG 被优先命中。"""
    for suffix in IMAGE_SUFFIXES:
        candidate = f"{name}{suffix}"
        if candidate == keep_filename:
            continue
        if oss.oss_configured():
            oss.oss_delete(oss.category_key(candidate))
        else:
            (Path(get_settings().DAILY_IMAGE_DIR) / "categories" / candidate).unlink(missing_ok=True)


def store_image(data: bytes, media_type: str, *, kind: str = "daily", name: Optional[str] = None) -> str:
    """落盘（OSS 优先，未配置则本地目录），返回裸文件名（入库 image_path）。

    存储前统一压缩为 WebP（最长边 ≤1600）。
    daily：sha256 内容寻址；category：确定性 {name}.webp（并清理旧后缀变体）。
    """
    sniffed = sniff_image_type(data)
    if sniffed != media_type:
        raise ImageGenerationError("Image bytes do not match the declared type.")
    data, media_type = optimize_image(data, media_type)
    suffix = _suffix_for(media_type)
    filename = (name or hashlib.sha256(data).hexdigest()) + suffix
    if oss.oss_configured():
        key = oss.daily_key(filename) if kind == "daily" else oss.category_key(filename)
        oss.oss_put(key, data, media_type)
    else:
        root = Path(get_settings().DAILY_IMAGE_DIR) if kind == "daily" else Path(get_settings().DAILY_IMAGE_DIR) / "categories"
        root.mkdir(parents=True, exist_ok=True)
        temporary = root / f".{uuid.uuid4().hex}.tmp"
        try:
            temporary.write_bytes(data)
            temporary.replace(root / filename)
        finally:
            temporary.unlink(missing_ok=True)
    if kind == "category" and name:
        _remove_stale_category_variants(name, filename)
        invalidate_category_cache(name)
    return filename


def _daily_image_exists(filename: str) -> bool:
    if (Path(get_settings().DAILY_IMAGE_DIR) / filename).is_file():
        return True
    return oss.oss_configured() and oss.oss_exists(oss.daily_key(filename))


def daily_image_bytes(filename: str) -> Optional[tuple[bytes, str]]:
    """读取每日图字节（本地或 OSS），供存量重压缩使用。"""
    local = Path(get_settings().DAILY_IMAGE_DIR) / filename
    if local.is_file():
        data = local.read_bytes()
    elif oss.oss_configured():
        try:
            with httpx.Client(timeout=30.0, follow_redirects=False) as client:
                response = client.get(oss.oss_get_url(oss.daily_key(filename), expires_sec=300))
        except httpx.HTTPError:
            return None
        if response.status_code != 200 or len(response.content) > MAX_IMAGE_BYTES:
            return None
        data = response.content
    else:
        return None
    media_type = sniff_image_type(data)
    return (data, media_type) if media_type else None


def category_image_filenames(category: str) -> list[str]:
    return [f"{category}{suffix}" for suffix in IMAGE_SUFFIXES]


# 大类图探测（本地 stat / OSS HEAD）的进程内缓存：封面素材页一次要探测 10 个
# 大类 × 3 个后缀。TTL 对齐公开端点的 max-age=600 缓存窗口；应用内写入
# （store_image kind="category"）会主动 invalidate，长 TTL 只影响外部直改 OSS 的可见延迟。
_CATEGORY_CACHE_TTL = 600.0
_category_info_cache: dict[str, tuple[float, Optional[tuple[str, str, str]]]] = {}
_category_cache_lock = threading.Lock()
_category_warm_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="category-cover-warm")
_category_warm_inflight: set[str] = set()


def invalidate_category_cache(category: Optional[str] = None) -> None:
    """大类图被覆盖/清理后主动失效（同进程内的生成任务线程负责写入）。"""
    with _category_cache_lock:
        if category is None:
            _category_info_cache.clear()
            _category_warm_inflight.clear()
        else:
            _category_info_cache.pop(category, None)


def _category_cache_is_fresh(
    cached: Optional[tuple[float, Optional[tuple[str, str, str]]]],
    now: float,
) -> bool:
    return bool(cached and now - cached[0] < _CATEGORY_CACHE_TTL)


def cached_category_cover_info(
    category: str,
) -> tuple[bool, Optional[tuple[str, str, str]]]:
    """只读取进程内探测快照；cache miss 时不触发本地 stat 或 OSS HEAD。"""
    now = time.monotonic()
    with _category_cache_lock:
        cached = _category_info_cache.get(category)
        if not _category_cache_is_fresh(cached, now):
            return False, None
        return True, cached[1]


def _probe_category_cover(category: str) -> Optional[tuple[str, str, str]]:
    root = (Path(get_settings().DAILY_IMAGE_DIR) / "categories").resolve()
    for filename in category_image_filenames(category):
        candidate = (root / filename).resolve()
        if root in candidate.parents and candidate.is_file():
            try:
                stat = candidate.stat()
                version = f"{stat.st_size}-{stat.st_mtime_ns}"
            except OSError:
                version = filename
            return "local", str(candidate), version
    if oss.oss_configured():
        for filename in category_image_filenames(category):
            key = oss.category_key(filename)
            stat = oss.oss_stat(key)
            if stat is not None:
                size, mtime = stat
                return "oss", oss.oss_get_url(key), f"{size}-{mtime}"
    return None


def category_cover_info(category: str) -> Optional[tuple[str, str, str]]:
    """定位大类默认图，返回 ("local", 绝对路径, version) / ("oss", 签名URL, version)。

    version 来自 stat/HEAD 的 size+mtime，对象覆盖即变化，用作 URL 缓存穿透。
    结果缓存 _CATEGORY_CACHE_TTL 秒；只缓存探测结果，不缓存图片字节。
    """
    now = time.monotonic()
    with _category_cache_lock:
        cached = _category_info_cache.get(category)
    if _category_cache_is_fresh(cached, now):
        return cached[1]
    info = _probe_category_cover(category)
    with _category_cache_lock:
        _category_info_cache[category] = (now, info)
    return info


def find_category_image(category: str) -> Optional[tuple[str, str]]:
    """兼容入口：只要 (source, location)，版本信息走 category_cover_info。"""
    info = category_cover_info(category)
    return (info[0], info[1]) if info else None


def warm_category_cache(categories: Iterable[str]) -> None:
    """并发预热多个大类的探测缓存，供一次要全量大类状态的列表页使用。

    串行探测时每个大类至少一次 OSS HEAD 往返（无图的大类要试满 3 个后缀），
    冷缓存下是 /admin/covers 秒级延迟的主因。这里只对缓存缺失/过期的条目
    并发探测；结果（含 None）照常被 category_cover_info 写入缓存。
    """
    now = time.monotonic()
    missing: list[str] = []
    seen: set[str] = set()
    with _category_cache_lock:
        for category in categories:
            if category in seen:
                continue
            seen.add(category)
            cached = _category_info_cache.get(category)
            if not _category_cache_is_fresh(cached, now):
                missing.append(category)
    if len(missing) > 1:
        with ThreadPoolExecutor(max_workers=min(len(missing), 8)) as pool:
            list(pool.map(category_cover_info, missing))
    elif missing:
        category_cover_info(missing[0])


def _finish_category_cache_warm(categories: tuple[str, ...], future) -> None:
    try:
        error = future.exception()
    except Exception as exc:  # pragma: no cover - defensive executor contract
        error = exc
    if error:
        logger.warning("category cover cache warm failed: %s", error)
    with _category_cache_lock:
        _category_warm_inflight.difference_update(categories)


def schedule_category_cache_warm(categories: Iterable[str]) -> None:
    """后台预热缺失/过期的大类图，不等待探测完成。

    同一批中重复的大类只登记一次；已有后台探测在途时也不会重复提交。
    """
    now = time.monotonic()
    batch: list[str] = []
    seen: set[str] = set()
    with _category_cache_lock:
        for category in categories:
            if category in seen or category in _category_warm_inflight:
                continue
            seen.add(category)
            cached = _category_info_cache.get(category)
            if _category_cache_is_fresh(cached, now):
                continue
            _category_warm_inflight.add(category)
            batch.append(category)
    if not batch:
        return

    scheduled = tuple(batch)
    try:
        future = _category_warm_executor.submit(warm_category_cache, scheduled)
    except RuntimeError:
        with _category_cache_lock:
            _category_warm_inflight.difference_update(scheduled)
        logger.warning("category cover cache warm executor is unavailable")
        return
    future.add_done_callback(
        lambda completed, items=scheduled: _finish_category_cache_warm(items, completed),
    )


def category_cover_url(category: str) -> Optional[str]:
    """管理端大类图 URL（带 ?v= 缓存穿透：对象覆盖后浏览器绕过 max-age=600）。"""
    info = category_cover_info(category)
    return f"/api/v1/daily/category-image/{category}?v={info[2]}" if info else None


def category_image_bytes(category: str) -> Optional[tuple[bytes, str]]:
    """读取大类默认图字节（本地文件或 OSS 签名 URL），供套用副本/重压缩使用。"""
    found = find_category_image(category)
    if not found:
        return None
    source, location = found
    if source == "local":
        try:
            data = Path(location).read_bytes()
        except OSError:
            return None
    else:
        try:
            with httpx.Client(timeout=30.0, follow_redirects=False) as client:
                response = client.get(location)
        except httpx.HTTPError:
            return None
        if response.status_code != 200 or len(response.content) > MAX_IMAGE_BYTES:
            return None
        data = response.content
    media_type = sniff_image_type(data)
    return (data, media_type) if media_type else None


def apply_category_cover(db: Session, content: DailyContent, *, overwrite: bool = False) -> bool:
    """把所属大类的默认图复制为当天封面（压缩后内容寻址存储，幂等）。

    纯复制，不调用付费生图；默认只在 image_path 为空时写入，不覆盖个性化封面。
    """
    snapshot = content.image_path
    if snapshot and not overwrite:
        return False
    pair = category_image_bytes(content.category)
    if not pair:
        return False
    data, media_type = pair
    filename = store_image(data, media_type, kind="daily")
    updated = db.query(DailyContent).filter(
        DailyContent.id == content.id,
        DailyContent.category == content.category,
        DailyContent.image_path == snapshot,
    ).update({DailyContent.image_path: filename}, synchronize_session=False)
    db.commit()
    return bool(updated)


async def generate_content_image(
    db: Session, content: DailyContent, expected_theme: Optional[tuple[str, str, str]] = None,
) -> bool:
    if not image_generation_enabled(db):
        return False
    content_id = content.id
    snapshot = theme_fingerprint(content)
    if expected_theme is not None and snapshot != expected_theme:
        return False
    previous_image = content.image_path
    if previous_image and _daily_image_exists(previous_image):
        return True
    try:
        prompt = build_prompt(*snapshot)
        db.rollback()  # Release the read transaction while waiting for the provider.
        data, media_type = await generate_image(prompt, resolve_image_provider(db))
        filename = store_image(data, media_type, kind="daily")
        updated = db.query(DailyContent).filter(
            DailyContent.id == content_id,
            DailyContent.theme_zh == snapshot[0],
            DailyContent.theme_en == snapshot[1],
            DailyContent.category == snapshot[2],
            DailyContent.image_path == previous_image,
        ).update({DailyContent.image_path: filename}, synchronize_session=False)
        db.commit()
        return bool(updated)
    except (ImageGenerationError, oss.OssError, OSError):
        db.rollback()
        logger.warning("daily image generation unavailable for content %s", content_id)
        return False


def revision_theme_fingerprint(revision: ContentRevision) -> tuple[str, str, str]:
    payload = json.loads(revision.payload_json)
    return payload["theme_zh"], payload["theme_en"], payload["category"]


def _find_sibling_daily_image(
    db: Session,
    target_date,
    snapshot: tuple[str, str, str],
    *,
    exclude_revision_id: Optional[str] = None,
) -> Optional[str]:
    """Return an existing cover filename on the same date & theme so 3 tiers share 1 image."""
    for rev in (
        db.query(ContentRevision)
        .filter(
            ContentRevision.target_date == target_date,
            ContentRevision.status != "rejected",
            ContentRevision.image_path.isnot(None),
        )
        .order_by(ContentRevision.created_at.asc(), ContentRevision.id.asc())
        .all()
    ):
        if exclude_revision_id and rev.id == exclude_revision_id:
            continue
        try:
            if revision_theme_fingerprint(rev) == snapshot and rev.image_path:
                return rev.image_path
        except (ValueError, KeyError, TypeError):
            continue
    live = (
        db.query(DailyContent)
        .filter(
            DailyContent.date == target_date,
            DailyContent.theme_zh == snapshot[0],
            DailyContent.theme_en == snapshot[1],
            DailyContent.category == snapshot[2],
            DailyContent.image_path.isnot(None),
        )
        .first()
    )
    return live.image_path if live else None


def _propagate_daily_image(
    db: Session,
    target_date,
    snapshot: tuple[str, str, str],
    filename: str,
) -> None:
    """Propagate a newly generated cover to same-date, same-theme sibling drafts/lessons lacking one."""
    for rev in (
        db.query(ContentRevision)
        .filter(
            ContentRevision.target_date == target_date,
            ContentRevision.status != "rejected",
            ContentRevision.image_path.is_(None),
        )
        .all()
    ):
        try:
            if revision_theme_fingerprint(rev) == snapshot:
                rev.image_path = filename
        except (ValueError, KeyError, TypeError):
            continue
    for live in (
        db.query(DailyContent)
        .filter(
            DailyContent.date == target_date,
            DailyContent.theme_zh == snapshot[0],
            DailyContent.theme_en == snapshot[1],
            DailyContent.category == snapshot[2],
            DailyContent.image_path.is_(None),
        )
        .all()
    ):
        live.image_path = filename


async def generate_revision_image(
    db: Session, revision: ContentRevision, expected_theme: Optional[tuple[str, str, str]] = None,
) -> bool:
    """Generate artwork owned by a review draft (or reuse same-day sibling cover), then safely publish."""
    if revision.status == "rejected":
        return False
    cfg = resolve_image_provider(db)
    if not (cfg.enabled and cfg.api_key):
        return False
    revision_id = revision.id
    snapshot = revision_theme_fingerprint(revision)
    if expected_theme is not None and snapshot != expected_theme:
        return False
    previous_image = revision.image_path

    # Same-date, same-theme sibling already has artwork: reuse without a duplicate paid call.
    sibling_image = _find_sibling_daily_image(
        db, revision.target_date, snapshot, exclude_revision_id=revision_id,
    )
    if sibling_image and not previous_image:
        current = db.query(ContentRevision).filter_by(id=revision_id).with_for_update().first()
        if current is None or current.status == "rejected":
            db.rollback()
            return False
        if revision_theme_fingerprint(current) != snapshot or current.image_path != previous_image:
            db.rollback()
            return False
        current.image_path = sibling_image
        if current.status == "released" and current.content_id:
            content = db.query(DailyContent).filter_by(id=current.content_id).with_for_update().first()
            if (
                content is not None
                and theme_fingerprint(content) == snapshot
                and content.image_path is None
            ):
                content.image_path = sibling_image
        db.commit()
        return True

    try:
        prompt = build_prompt(*snapshot)
        db.rollback()  # Do not hold a transaction while waiting for the paid provider.
        data, media_type = await generate_image(prompt, cfg)
        filename = store_image(data, media_type, kind="daily")
        current = db.query(ContentRevision).filter_by(id=revision_id).with_for_update().first()
        if current is None or current.status == "rejected":
            db.rollback()
            return False
        if revision_theme_fingerprint(current) != snapshot or current.image_path != previous_image:
            db.rollback()
            return False
        current.image_path = filename
        if current.status == "released" and current.content_id:
            content = db.query(DailyContent).filter_by(id=current.content_id).with_for_update().first()
            if (
                content is not None
                and theme_fingerprint(content) == snapshot
                and content.image_path is None
            ):
                content.image_path = filename
        _propagate_daily_image(db, current.target_date, snapshot, filename)
        db.commit()
        return True
    except (ImageGenerationError, oss.OssError, OSError, KeyError, ValueError):
        db.rollback()
        logger.warning("revision image generation unavailable for %s", revision_id)
        return False


async def generate_category_image(
    db: Session, category: str, *, force: bool = False,
) -> bool:
    """生成大类默认图（幂等：已存在则跳过返回 False）。显式 CLI/管理端调用，费用由调用方知晓。"""
    if category not in CATEGORY_SCENES:
        raise ImageGenerationError(f"未知大类：{category}")
    if not force and find_category_image(category):
        return False
    cfg = resolve_image_provider(db)
    if not (cfg.enabled and cfg.api_key):
        raise ImageGenerationError("图像生成未启用：请在后台「AI 设置」打开图像生成开关（或设置 IMAGE_ENABLED）")
    prompt = build_prompt("", "", category, fallback=True)
    if db is not None:
        db.rollback()  # Do not hold a transaction while waiting for the image provider.
    data, media_type = await generate_image(prompt, cfg)
    store_image(data, media_type, kind="category", name=category)
    return True
