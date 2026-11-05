"""TTS proxy: server-side Fish Audio → Youdao/Baidu relay.

iOS Safari blocks async audio fallbacks (the retry must happen inside a user
gesture). Proxying TTS through the backend keeps the fallback logic server-side
and lets the frontend play same-origin audio (also cacheable by the service
worker).

可靠性设计：
- 共享 AsyncClient（keep-alive 复用连接，省掉每次 TLS 握手的 0.5-1s）；
- 进程内 LRU 缓存 (text, type) → 音频字节：每个文本至多打一次上游，
  避免学习会话里连续播放触发上游限流；
- Fish Audio 是生成式模型（每次合成 1-3s），缓存命中对体验尤其关键；
  失败（无 key/402/429/超时）自动退回有道 → 百度，与旧链路行为一致。
- 有道对部分整句持续返回 500 "returned null audio"（文本相关、非随机），
  百度 gettts 对整句更稳，作兜底。
"""
import logging
from collections import OrderedDict
from typing import Optional

from fastapi import APIRouter, HTTPException, Response

import httpx

from app.config import get_settings

router = APIRouter()
logger = logging.getLogger("easyspeak.tts")

YOUDAO = "https://dict.youdao.com/dictvoice"
BAIDU = "https://fanyi.baidu.com/gettts"

# 生成式合成比查表慢，给 Fish 单独放宽；兜底链路仍用 client 默认的 5s
_FISH_TIMEOUT = 8.0

# 共享连接池：默认 keep-alive，避免每次请求重建 TCP/TLS
# （有道/百度是国内源，走共享直连池；Fish 若配了代理则单独走 _fish_client）
_client: Optional[httpx.AsyncClient] = None
_fish_client: Optional[httpx.AsyncClient] = None

# 进程内 LRU：500 条 × ~15KB ≈ 7.5MB 上限
_CACHE_MAX = 500
_cache: OrderedDict[tuple[str, int, str], bytes] = OrderedDict()


def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(timeout=5)
    return _client


def _get_fish_client() -> httpx.AsyncClient:
    global _fish_client
    if _fish_client is None or _fish_client.is_closed:
        cfg = get_settings()
        _fish_client = httpx.AsyncClient(
            timeout=_FISH_TIMEOUT, proxy=cfg.FISH_PROXY or None
        )
    return _fish_client


async def _fetch_fish(t: str, type_: int) -> Optional[bytes]:
    """Fish Audio 生成式 TTS（短语/例句主源）。返回 mp3 字节，未配置/失败返回 None。

    默认不传采样参数（官方默认已调优）；切到 drama-3 后可叠加
    FISH_DIRECTION 自然语言方向标记（仅 drama-3 认识方括号语义）。
    """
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
        # 402 无余额 / 429 并发超限等：立即退回兜底，不重试（官方仅建议 429/5xx 退避）
        if r.status_code == 200 and len(r.content) > 500:
            return r.content
        logger.warning("fish audio failed: %d %s", r.status_code, r.text[:200])
    except httpx.HTTPError as exc:
        logger.warning("fish audio error: %s", exc)
    return None


async def _fetch_upstream(t: str, type_: int, use_fish: bool) -> Optional[bytes]:
    """（可选 Fish）→ 有道（原文→剥尾标点）→ 百度。返回音频字节，全部失败返回 None。

    use_fish=False 用于单个词：词典源的固定重音更标准，跳过生成式合成。
    """
    if use_fish:
        content = await _fetch_fish(t, type_)
        if content is not None:
            return content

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
async def tts(text: str, type: int = 2, source: str = ""):
    """text → speech bytes. type: 1 UK / 2 US.

    source 省略时自动判定：单个词（无空格）走有道词典源（重音标准），
    短语/句子走 Fish 合成。显式传 dict / fish 可覆盖（如强制单词例句合成）。
    """
    t = text.strip()
    if not t:
        raise HTTPException(status_code=422, detail="text is required")
    if source not in ("", "fish", "dict"):
        raise HTTPException(status_code=422, detail="source must be fish or dict")
    src = source or ("dict" if len(t.split()) == 1 else "fish")

    key = (t, type, src)
    cached = _cache.get(key)
    if cached is not None:
        _cache.move_to_end(key)
        return _audio(cached)

    content = await _fetch_upstream(t, type, use_fish=src == "fish")
    if content is None:
        logger.warning("tts upstream failed for %r (type=%d source=%s)", t, type, src)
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
