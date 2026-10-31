"""TTS proxy: server-side Youdao/Baidu relay.

iOS Safari blocks async audio fallbacks (the retry must happen inside a user
gesture). Proxying TTS through the backend keeps the fallback logic server-side
and lets the frontend play same-origin audio (also cacheable by the service
worker).

可靠性设计：
- 共享 AsyncClient（keep-alive 复用连接，省掉每次 TLS 握手的 0.5-1s）；
- 进程内 LRU 缓存 (text, type) → 音频字节：每个文本至多打一次上游，
  避免学习会话里连续播放触发上游限流；
- 有道对部分整句持续返回 500 "returned null audio"（文本相关、非随机），
  百度 gettts 对整句更稳，作兜底。
"""
import logging
from collections import OrderedDict
from typing import Optional

from fastapi import APIRouter, HTTPException, Response

import httpx

router = APIRouter()
logger = logging.getLogger("easyspeak.tts")

YOUDAO = "https://dict.youdao.com/dictvoice"
BAIDU = "https://fanyi.baidu.com/gettts"

# 共享连接池：默认 keep-alive，避免每次请求重建 TCP/TLS
_client: Optional[httpx.AsyncClient] = None

# 进程内 LRU：500 条 × ~15KB ≈ 7.5MB 上限
_CACHE_MAX = 500
_cache: OrderedDict[tuple[str, int], bytes] = OrderedDict()


def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(timeout=5)
    return _client


async def _fetch_upstream(t: str, type_: int) -> Optional[bytes]:
    """有道（原文→剥尾标点）→ 百度。返回音频字节，全部失败返回 None。"""
    client = _get_client()
    stripped = t.rstrip("?.!。？！…，, ;；")
    for candidate in (t, stripped):
        try:
            r = await client.get(YOUDAO, params={"audio": candidate, "type": type_})
            if r.status_code == 200 and len(r.content) > 500:
                return r.content
        except httpx.HTTPError:
            continue
    try:
        r = await client.get(
            BAIDU, params={"lan": "en", "text": t, "spd": 2, "source": "web"}
        )
        if r.status_code == 200 and len(r.content) > 500:
            return r.content
    except httpx.HTTPError:
        pass
    return None


@router.get("")
async def tts(text: str, type: int = 2):
    """text → speech bytes. type: 1 UK / 2 US. Youdao first, Baidu fallback."""
    t = text.strip()
    if not t:
        raise HTTPException(status_code=422, detail="text is required")

    key = (t, type)
    cached = _cache.get(key)
    if cached is not None:
        _cache.move_to_end(key)
        return _audio(cached)

    cached = _cache.get(key)
    if cached is not None:
        _cache.move_to_end(key)
        return _audio(cached)

    content = await _fetch_upstream(t, type)
    if content is None:
        logger.warning("tts upstream failed for %r (type=%d)", t, type)
        raise HTTPException(status_code=502, detail="tts upstream failed")
    _cache[key] = content
    if len(_cache) > _CACHE_MAX:
        _cache.popitem(last=False)
    return _audio(content)


def _audio(content: bytes) -> Response:
    return Response(
        content=content,
        media_type="audio/mpeg",
        headers={"Cache-Control": "public, max-age=2592000"},
    )
