"""TTS proxy: ElevenLabs Bella/Alice (fixed v4 / dynamic v4_turbo) with fallback chain.

iOS Safari blocks async audio fallbacks (the retry must happen inside a user
gesture). Proxying TTS through the backend keeps provider routing, caching, and
fallback logic server-side so the frontend plays same-origin audio.

分层策略：
- 单词（无空格，或 source=dict）：走有道词典源（重音标准），失败回退百度；
- 短语/例句（默认 source=neural；兼容旧端 source=fish）：
  - tier=fixed（默认，每日课程/训练营等固定内容）：eleven_v4（最高质量）
  - tier=dynamic（AI 复盘/角色扮演/即时反馈）：eleven_v4_turbo（低延迟同音色）
  - L1 进程内 LRU（1000 条）→ L2 持久化缓存（阿里云 OSS，未配则回退本地磁盘）
    → singleflight 合并并发冷请求 → ElevenLabs 合成；
  - 失败自动回退 Fish Audio → 有道 → 百度（兜底音频仅入 L1，绝不污染 L2 键）。
"""
import asyncio
from collections import OrderedDict
import hashlib
import logging
import os
from pathlib import Path
import tempfile
from typing import Optional
from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException, Response
from fastapi.responses import StreamingResponse
import httpx

from app.config import get_settings
from app.utils import oss

router = APIRouter()
logger = logging.getLogger("easyspeak.tts")

YOUDAO = "https://dict.youdao.com/dictvoice"
BAIDU = "https://fanyi.baidu.com/gettts"

_FISH_TIMEOUT = 8.0
_ELEVENLABS_TIMEOUT = 15.0
_MIN_AUDIO_BYTES = 500
_MAX_AUDIO_BYTES = 8 * 1024 * 1024
_TERMINAL_PUNCT = frozenset(".?!。？！…—\"')")

# 共享连接池：keep-alive 复用连接，按事件循环绑定以避免测试/后台线程切换 loop 报错
_client: Optional[httpx.AsyncClient] = None
_client_loop: Optional[asyncio.AbstractEventLoop] = None
_fish_client: Optional[httpx.AsyncClient] = None
_fish_client_loop: Optional[asyncio.AbstractEventLoop] = None
_el_client: Optional[httpx.AsyncClient] = None
_el_client_loop: Optional[asyncio.AbstractEventLoop] = None

# L1 进程内 LRU：1000 条 × ~50KB ≈ 50MB 上限（热点毫秒级响应）
_CACHE_MAX = 1000
_cache: OrderedDict[tuple[str, int, str, str], bytes] = OrderedDict()

# Singleflight：同一未命中键的并发请求共享一次上游合成，避免重复计费
_inflight: dict[tuple[str, int, str, str], asyncio.Future] = {}

# 后台 L2 持久化写入强引用集合，防止 Task 在执行前被 GC 回收
_bg_tasks: set[asyncio.Task] = set()


def _current_loop() -> Optional[asyncio.AbstractEventLoop]:
    try:
        return asyncio.get_running_loop()
    except RuntimeError:
        return None


def _get_client() -> httpx.AsyncClient:
    global _client, _client_loop
    loop = _current_loop()
    if _client is None or _client.is_closed or _client_loop is not loop:
        _client = httpx.AsyncClient(timeout=5.0)
        _client_loop = loop
    return _client


def _get_fish_client() -> httpx.AsyncClient:
    global _fish_client, _fish_client_loop
    loop = _current_loop()
    if _fish_client is None or _fish_client.is_closed or _fish_client_loop is not loop:
        cfg = get_settings()
        _fish_client = httpx.AsyncClient(
            timeout=_FISH_TIMEOUT, proxy=cfg.FISH_PROXY or None
        )
        _fish_client_loop = loop
    return _fish_client


def _get_el_client() -> httpx.AsyncClient:
    global _el_client, _el_client_loop
    loop = _current_loop()
    if _el_client is None or _el_client.is_closed or _el_client_loop is not loop:
        cfg = get_settings()
        proxy = (cfg.ELEVENLABS_PROXY or "").strip() or None
        _el_client = httpx.AsyncClient(timeout=_ELEVENLABS_TIMEOUT, proxy=proxy)
        _el_client_loop = loop
    return _el_client


def _reset_clients() -> None:
    """丢弃共享 HTTP 客户端（测试隔离或配置刷新用）。"""
    global _client, _client_loop, _fish_client, _fish_client_loop, _el_client, _el_client_loop
    _client = None
    _client_loop = None
    _fish_client = None
    _fish_client_loop = None
    _el_client = None
    _el_client_loop = None


def _clear_caches() -> None:
    """清空 L1 缓存与 singleflight 状态（测试用）。"""
    _cache.clear()
    _inflight.clear()


def _put_l1(key: tuple[str, int, str, str], content: bytes) -> None:
    _cache[key] = content
    _cache.move_to_end(key)
    while len(_cache) > _CACHE_MAX:
        _cache.popitem(last=False)


def _schedule_l2_write(rel_path: str, oss_key: str, data: bytes) -> None:
    """异步投递 L2 持久化写入，不阻塞在线音频响应；无事件循环时同步落盘。"""
    loop = _current_loop()
    if loop is None:
        _write_l2(rel_path, oss_key, data)
        return
    task = loop.create_task(asyncio.to_thread(_write_l2, rel_path, oss_key, data))
    _bg_tasks.add(task)
    task.add_done_callback(_bg_tasks.discard)


async def _drain_bg_tasks() -> None:
    """等待后台 L2 写入任务完成（仅测试用）。"""
    while _bg_tasks:
        await asyncio.gather(*list(_bg_tasks), return_exceptions=True)


def _prepare_neural_text(text: str) -> str:
    """为多词裸短语补齐句号以触发自然陈述句收尾降调；已有终结标点保持原样。"""
    t = text.strip()
    if not t:
        return ""
    if len(t.split()) >= 2 and t[-1] not in _TERMINAL_PUNCT:
        return f"{t}."
    return t


def _valid_el_base(raw_base: str) -> Optional[str]:
    base = (raw_base or "").strip().rstrip("/")
    parsed = urlparse(base)
    if parsed.scheme != "https" or not parsed.netloc or parsed.username or parsed.password:
        return None
    return base


def _resolve_elevenlabs_spec(t: str, type_: int, tier: str) -> Optional[dict]:
    cfg = get_settings()
    if not getattr(cfg, "ELEVENLABS_TTS_ENABLED", False):
        return None
    api_key = getattr(cfg, "ELEVENLABS_API_KEY", "") or ""
    base = _valid_el_base(getattr(cfg, "ELEVENLABS_API_BASE", ""))
    if not api_key or not base:
        return None
    model = (
        getattr(cfg, "ELEVENLABS_TTS_FIXED_MODEL", "eleven_v4")
        if tier == "fixed"
        else getattr(cfg, "ELEVENLABS_TTS_DYNAMIC_MODEL", "eleven_v4_turbo")
    ).strip()
    voice = (
        getattr(cfg, "ELEVENLABS_TTS_VOICE_UK", "")
        if type_ == 1
        else getattr(cfg, "ELEVENLABS_TTS_VOICE_US", "")
    ).strip()
    if not model or not voice:
        return None
    tts_text = _prepare_neural_text(t)
    if not tts_text:
        return None
    digest = hashlib.sha256(
        f"v1|el|{model}|{voice}|{tts_text}".encode("utf-8")
    ).hexdigest()[:32]
    rel_path = f"{tier}/{model}/{voice}/{digest}.mp3"
    return {
        "base": base,
        "api_key": api_key,
        "model": model,
        "voice": voice,
        "tts_text": tts_text,
        "rel_path": rel_path,
        "oss_key": oss.tts_key(rel_path),
    }


def _local_cache_path(rel_path: str) -> Optional[Path]:
    cfg = get_settings()
    cache_dir = (getattr(cfg, "TTS_CACHE_DIR", "") or "").strip()
    if not cache_dir:
        return None
    return Path(cache_dir) / rel_path


def _read_l2(rel_path: str, oss_key: str) -> Optional[bytes]:
    if oss.oss_configured():
        return oss.oss_get(oss_key)
    path = _local_cache_path(rel_path)
    if path is None:
        return None
    try:
        if path.is_file() and path.stat().st_size > _MIN_AUDIO_BYTES:
            data = path.read_bytes()
            if len(data) > _MIN_AUDIO_BYTES:
                return data
    except OSError as exc:
        logger.warning("tts local cache read failed: %s", type(exc).__name__)
    return None


def _exists_l2(rel_path: str, oss_key: str) -> bool:
    if oss.oss_configured():
        return oss.oss_exists(oss_key)
    path = _local_cache_path(rel_path)
    if path is None:
        return False
    try:
        return path.is_file() and path.stat().st_size > _MIN_AUDIO_BYTES
    except OSError:
        return False


def _write_l2(rel_path: str, oss_key: str, data: bytes) -> None:
    if oss.oss_configured():
        try:
            oss.oss_put(oss_key, data, "audio/mpeg")
        except oss.OssError as exc:
            logger.warning("tts oss cache write failed: %s", exc)
        return
    path = _local_cache_path(rel_path)
    if path is None:
        return
    tmp_path: Optional[str] = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_path = tempfile.mkstemp(prefix=".tts-", suffix=".tmp", dir=str(path.parent))
        try:
            with os.fdopen(fd, "wb") as fp:
                fp.write(data)
        except Exception:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)
            raise
        os.replace(tmp_path, path)
    except OSError as exc:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        logger.warning("tts local cache write failed: %s", type(exc).__name__)


async def _fetch_elevenlabs(spec: dict) -> Optional[bytes]:
    """调用 ElevenLabs TTS API（mp3_44100_128）。绝不记录密钥或完整响应体。"""
    model = spec["model"]
    try:
        r = await _get_el_client().post(
            f"{spec['base']}/v1/text-to-speech/{spec['voice']}",
            params={"output_format": "mp3_44100_128"},
            headers={
                "xi-api-key": spec["api_key"],
                "Accept": "audio/mpeg",
                "Content-Type": "application/json",
            },
            json={"text": spec["tts_text"], "model_id": model},
        )
    except httpx.HTTPError as exc:
        logger.warning("elevenlabs tts error model=%s err=%s", model, type(exc).__name__)
        return None
    if r.status_code == 200 and _MIN_AUDIO_BYTES < len(r.content) <= _MAX_AUDIO_BYTES:
        return bytes(r.content)
    logger.warning(
        "elevenlabs tts failed model=%s status=%d bytes=%d",
        model, r.status_code, len(r.content),
    )
    return None


async def _open_elevenlabs_stream(spec: dict):
    """打开 ElevenLabs /stream 流式响应并预读首块；首块前失败返回 None 以便无缝兜底。"""
    model = spec["model"]
    cm = _get_el_client().stream(
        "POST",
        f"{spec['base']}/v1/text-to-speech/{spec['voice']}/stream",
        params={"output_format": "mp3_44100_128"},
        headers={
            "xi-api-key": spec["api_key"],
            "Accept": "audio/mpeg",
            "Content-Type": "application/json",
        },
        json={"text": spec["tts_text"], "model_id": model},
    )
    try:
        resp = await cm.__aenter__()
    except httpx.HTTPError as exc:
        logger.warning("elevenlabs stream error model=%s err=%s", model, type(exc).__name__)
        return None
    if resp.status_code != 200:
        logger.warning("elevenlabs stream failed model=%s status=%d", model, resp.status_code)
        await cm.__aexit__(None, None, None)
        return None
    aiter = resp.aiter_bytes(chunk_size=4096)
    first_chunk = b""
    try:
        async for chunk in aiter:
            if chunk:
                first_chunk = bytes(chunk)
                break
    except httpx.HTTPError as exc:
        logger.warning("elevenlabs stream read error model=%s err=%s", model, type(exc).__name__)
        await cm.__aexit__(None, None, None)
        return None
    if not first_chunk:
        logger.warning("elevenlabs stream empty model=%s", model)
        await cm.__aexit__(None, None, None)
        return None
    return cm, resp, aiter, first_chunk


async def _fetch_fish(t: str, type_: int) -> Optional[bytes]:
    """Fish Audio 生成式 TTS 兜底。返回 mp3 字节，未配置/失败返回 None。"""
    cfg = get_settings()
    if not cfg.FISH_API_KEY:
        return None
    model = cfg.FISH_SENTENCE_MODEL or cfg.FISH_MODEL
    text = f"[{cfg.FISH_DIRECTION}] {t}" if model == "drama-3" and cfg.FISH_DIRECTION else t
    body: dict = {"text": text, "format": "mp3", "latency": "low"}
    if cfg.FISH_TEMPERATURE > 0:
        body["temperature"] = cfg.FISH_TEMPERATURE
    voice = cfg.FISH_VOICE_TYPE1 if type_ == 1 else cfg.FISH_VOICE_TYPE2
    if voice:
        body["reference_id"] = voice
    try:
        r = await _get_fish_client().post(
            cfg.FISH_TTS_URL,
            headers={"Authorization": f"Bearer {cfg.FISH_API_KEY}", "model": model},
            json=body,
        )
        if r.status_code == 200 and len(r.content) > _MIN_AUDIO_BYTES:
            return r.content
        logger.warning("fish audio failed: %d %s", r.status_code, r.text[:200])
    except httpx.HTTPError as exc:
        logger.warning("fish audio error: %s", exc)
    return None


async def _fetch_dict_upstream(t: str, type_: int) -> Optional[bytes]:
    """有道（原文→剥尾标点）→ 百度兜底。"""
    client = _get_client()
    stripped = t.rstrip("?.!。？！…，, ;；")
    for candidate in (t, stripped):
        try:
            r = await client.get(YOUDAO, params={"audio": candidate, "type": type_})
            if r.status_code == 200 and len(r.content) > _MIN_AUDIO_BYTES:
                return r.content
        except httpx.HTTPError:
            continue
    try:
        r = await client.get(
            BAIDU, params={"lan": "en", "text": t, "spd": 2, "source": "web"}
        )
        if r.status_code == 200 and len(r.content) > _MIN_AUDIO_BYTES:
            return r.content
    except httpx.HTTPError:
        pass
    return None


async def _fetch_fallback(t: str, type_: int, use_fish: bool) -> Optional[tuple[bytes, str]]:
    if use_fish:
        fish_bytes = await _fetch_fish(t, type_)
        if fish_bytes is not None:
            return fish_bytes, "fish"
    dict_bytes = await _fetch_dict_upstream(t, type_)
    if dict_bytes is not None:
        return dict_bytes, "dict"
    return None


async def _resolve_audio(
    t: str,
    type_: int,
    src: str,
    resolved_tier: str,
    key: tuple[str, int, str, str],
) -> Optional[tuple[bytes, str]]:
    if src == "dict":
        data = await _fetch_dict_upstream(t, type_)
        if data is None:
            return None
        _put_l1(key, data)
        return data, "dict"

    spec = _resolve_elevenlabs_spec(t, type_, resolved_tier)
    if spec is not None:
        l2_bytes = await asyncio.to_thread(_read_l2, spec["rel_path"], spec["oss_key"])
        if l2_bytes is not None:
            _put_l1(key, l2_bytes)
            return l2_bytes, "cache-l2"
        el_bytes = await _fetch_elevenlabs(spec)
        if el_bytes is not None:
            _put_l1(key, el_bytes)
            _schedule_l2_write(spec["rel_path"], spec["oss_key"], el_bytes)
            return el_bytes, f"elevenlabs-{spec['model']}"

    fallback = await _fetch_fallback(t, type_, use_fish=True)
    if fallback is None:
        return None
    fb_bytes, fb_origin = fallback
    # 兜底音频仅入 L1，绝不写入 ElevenLabs L2 缓存键
    _put_l1(key, fb_bytes)
    return fb_bytes, fb_origin


async def ensure_cached_neural(text: str, type_: int = 2, tier: str = "fixed") -> str:
    """预热单条短语/例句到 L2 持久化缓存（与在线路径共用完全相同的 key）。

    返回状态：skipped | hit | generated | failed。
    """
    t = (text or "").strip()
    if not t or len(t.split()) < 2 or tier not in ("fixed", "dynamic"):
        return "skipped"
    spec = _resolve_elevenlabs_spec(t, type_, tier)
    if spec is None:
        return "skipped"
    exists = await asyncio.to_thread(_exists_l2, spec["rel_path"], spec["oss_key"])
    if exists:
        return "hit"
    data = await _fetch_elevenlabs(spec)
    if data is None:
        return "failed"
    await asyncio.to_thread(_write_l2, spec["rel_path"], spec["oss_key"], data)
    key = (t, type_, "neural", tier)
    _put_l1(key, data)
    return "generated"


@router.get("")
async def tts(text: str, type: int = 2, source: str = "", tier: str = ""):
    """text → speech bytes. type: 1 UK / 2 US; source: dict|neural|fish; tier: fixed|dynamic."""
    t = text.strip()
    if not t:
        raise HTTPException(status_code=422, detail="text is required")
    if source not in ("", "fish", "dict", "neural"):
        raise HTTPException(status_code=422, detail="source must be dict, neural, or fish")
    if tier not in ("", "fixed", "dynamic"):
        raise HTTPException(status_code=422, detail="tier must be fixed or dynamic")

    src = source or ("dict" if len(t.split()) == 1 else "neural")
    resolved_tier = tier or "fixed"
    key = (
        t,
        type,
        "dict" if src == "dict" else "neural",
        "dict" if src == "dict" else resolved_tier,
    )

    cached = _cache.get(key)
    if cached is not None:
        _cache.move_to_end(key)
        return _audio(cached, source_header="cache-l1")

    inflight = _inflight.get(key)
    if inflight is not None:
        result = await asyncio.shield(inflight)
    else:
        loop = asyncio.get_running_loop()
        fut: asyncio.Future = loop.create_future()
        _inflight[key] = fut
        stream_handed_off = False
        try:
            if src != "dict" and resolved_tier == "dynamic":
                spec = _resolve_elevenlabs_spec(t, type, resolved_tier)
                if spec is not None:
                    l2_bytes = await asyncio.to_thread(_read_l2, spec["rel_path"], spec["oss_key"])
                    if l2_bytes is not None:
                        _put_l1(key, l2_bytes)
                        result = (l2_bytes, "cache-l2")
                        if not fut.done():
                            fut.set_result(result)
                        return _audio(l2_bytes, source_header="cache-l2")
                    opened = await _open_elevenlabs_stream(spec)
                    if opened is not None:
                        cm, _resp, aiter, first_chunk = opened
                        stream_handed_off = True

                        async def _stream_body():
                            buf = bytearray()
                            completed = False
                            try:
                                if len(first_chunk) <= _MAX_AUDIO_BYTES:
                                    buf.extend(first_chunk)
                                yield first_chunk
                                try:
                                    async for chunk in aiter:
                                        if not chunk:
                                            continue
                                        if len(buf) + len(chunk) <= _MAX_AUDIO_BYTES:
                                            buf.extend(chunk)
                                        yield chunk
                                    completed = True
                                except httpx.HTTPError as exc:
                                    logger.warning(
                                        "elevenlabs stream interrupted model=%s err=%s",
                                        spec["model"], type(exc).__name__,
                                    )
                            finally:
                                await cm.__aexit__(None, None, None)
                                if completed and _MIN_AUDIO_BYTES < len(buf) <= _MAX_AUDIO_BYTES:
                                    data = bytes(buf)
                                    _put_l1(key, data)
                                    _schedule_l2_write(spec["rel_path"], spec["oss_key"], data)
                                    if not fut.done():
                                        fut.set_result((data, f"elevenlabs-{spec['model']}"))
                                elif not fut.done():
                                    fut.set_result(None)
                                _inflight.pop(key, None)

                        return StreamingResponse(
                            _stream_body(),
                            media_type="audio/mpeg",
                            headers={
                                "Cache-Control": "public, max-age=2592000",
                                "X-TTS-Source": f"elevenlabs-{spec['model']}-stream",
                                "X-Accel-Buffering": "no",
                            },
                        )
                    fallback = await _fetch_fallback(t, type, use_fish=True)
                    if fallback is not None:
                        fb_bytes, fb_origin = fallback
                        _put_l1(key, fb_bytes)
                        result = (fb_bytes, fb_origin)
                    else:
                        result = None
                else:
                    result = await _resolve_audio(t, type, src, resolved_tier, key)
            else:
                result = await _resolve_audio(t, type, src, resolved_tier, key)
            if not fut.done():
                fut.set_result(result)
        except Exception as exc:
            if not fut.done():
                fut.set_exception(exc)
            raise
        finally:
            if not stream_handed_off:
                _inflight.pop(key, None)

    if result is None:
        logger.warning(
            "tts upstream failed for %r (type=%d source=%s tier=%s)",
            t, type, src, resolved_tier,
        )
        raise HTTPException(status_code=502, detail="tts upstream failed")
    content, origin = result
    return _audio(content, source_header=origin)


def _audio(content: bytes, source_header: str = "") -> Response:
    headers = {"Cache-Control": "public, max-age=2592000"}
    if source_header:
        headers["X-TTS-Source"] = source_header
    return Response(
        content=content,
        media_type="audio/mpeg",
        headers=headers,
    )
