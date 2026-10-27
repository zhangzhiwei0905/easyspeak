"""TTS proxy: server-side Youdao/Baidu relay.

iOS Safari blocks async audio fallbacks (the retry must happen inside a user
gesture). Proxying TTS through the backend keeps the fallback logic server-side
and lets the frontend play same-origin audio (also cacheable by the service
worker).
"""
from fastapi import APIRouter, HTTPException, Response

import httpx

router = APIRouter()

YOUDAO = "https://dict.youdao.com/dictvoice"
BAIDU = "https://fanyi.baidu.com/gettts"


@router.get("")
async def tts(text: str, type: int = 2):
    """text → speech bytes. type: 1 UK / 2 US. Youdao first, Baidu fallback."""
    t = text.strip()
    if not t:
        raise HTTPException(status_code=422, detail="text is required")

    async with httpx.AsyncClient(timeout=8) as client:
        # 有道对带标点的长句偶发 403，先剥掉句末标点再试
        stripped = t.rstrip("?.!。？！…，, ;；")
        for candidate in (t, stripped):
            try:
                r = await client.get(
                    YOUDAO, params={"audio": candidate, "type": type}
                )
                if r.status_code == 200 and len(r.content) > 500:
                    return _audio(r.content)
            except httpx.HTTPError:
                continue
        # 百度兜底（对整句更稳）
        try:
            r = await client.get(
                BAIDU,
                params={"lan": "en", "text": t, "spd": 2, "source": "web"},
            )
            if r.status_code == 200 and len(r.content) > 500:
                return _audio(r.content)
        except httpx.HTTPError:
            pass

    raise HTTPException(status_code=502, detail="tts upstream failed")


def _audio(content: bytes) -> Response:
    return Response(
        content=content,
        media_type="audio/mpeg",
        headers={"Cache-Control": "public, max-age=2592000"},
    )
