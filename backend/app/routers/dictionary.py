"""双击查词：有道词典 jsonapi 的服务端代理 + 本地缓存。

与 tts.py 同思路：上游请求全部走服务器（同源、超时可控、iOS 不受限），
命中后写入 dict_words 表，同一单词只打一次上游。开源词典数据（如
ECDICT）以后可以批量导入同一张表，路由无需改动。
"""
import logging
import re
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query
from jose import jwt
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.config import get_settings
from app.database import get_db
from app.models.dict_word import DictWord
from app.models.favorite import Favorite
from app.models.user import User
from app.models.word import Word

router = APIRouter()
logger = logging.getLogger("easyspeak.dict")
settings = get_settings()

YOUDAO_JSONAPI = "https://dict.youdao.com/jsonapi"
WORD_RE = re.compile(r"^[a-z][a-z'\-]{0,31}$")

_client: Optional[httpx.AsyncClient] = None


def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(timeout=5, headers={"User-Agent": "Mozilla/5.0"})
    return _client


async def get_user_optional(
    authorization: str = Header(""),
    db: Session = Depends(get_db),
) -> Optional[User]:
    """可选认证：带合法 token 返回用户，否则 None（查词未登录也可用）。"""
    token = authorization.replace("Bearer ", "").strip()
    if not token:
        return None
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        openid = payload.get("sub")
        if not openid:
            return None
        return db.query(User).filter(User.openid == openid).first()
    except Exception:
        return None


def normalize_word(raw: str) -> str:
    return raw.strip().lower().replace("’", "'")


def _parse_youdao(data: dict) -> dict:
    """从 jsonapi 响应提取释义：优先 ec（英汉词典），兜底 web_trans 短语翻译。"""
    lines: list[str] = []
    phonetic = ""

    ec_entry = ((data.get("ec") or {}).get("word") or [{}])[0]
    phonetic = ec_entry.get("usphone") or ec_entry.get("ukphone") or ""
    for trs in ec_entry.get("trs") or []:
        for tr in trs.get("tr") or []:
            items = (tr.get("l") or {}).get("i") or []
            if isinstance(items, str):
                items = [items]
            if items and str(items[0]).strip():
                lines.append(str(items[0]).strip())

    if not lines:
        web_trans = (data.get("web_trans") or {}).get("web-translation") or []
        if web_trans:
            lines = [
                str(t.get("value")).strip()
                for t in (web_trans[0].get("trans") or [])
                if t.get("value")
            ]

    if phonetic and not phonetic.startswith("/"):
        phonetic = f"/{phonetic}/"
    return {"phonetic": phonetic or None, "translation": lines[:8]}


async def _fetch_youdao(word: str) -> Optional[dict]:
    """返回 {phonetic, translation[]}；上游网络失败返回 None；正常响应但无释义返回空列表。"""
    try:
        r = await _get_client().get(YOUDAO_JSONAPI, params={"q": word})
        if r.status_code != 200:
            return None
        data = r.json()
    except (httpx.HTTPError, ValueError):
        return None
    return _parse_youdao(data)


async def lookup_word_entry(db: Session, word: str) -> DictWord:
    """缓存优先取词条；未收录走上游并落库。404=未收录，502=上游不可用。"""
    entry = db.query(DictWord).filter(DictWord.word == word).first()
    if entry:
        return entry
    fetched = await _fetch_youdao(word)
    if fetched is None:
        logger.warning("dict upstream failed for %r", word)
        raise HTTPException(status_code=502, detail="词典服务暂时不可用，请稍后再试")
    if not fetched["translation"]:
        raise HTTPException(status_code=404, detail="词典未收录该词")
    entry = DictWord(
        word=word,
        phonetic=fetched["phonetic"],
        translation="\n".join(fetched["translation"]),
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return entry


def is_dict_favorited(db: Session, openid: str, dict_word_id: int) -> bool:
    direct = (
        db.query(Favorite)
        .filter(Favorite.openid == openid, Favorite.dict_word_id == dict_word_id)
        .first()
        is not None
    )
    if direct:
        return True
    entry = db.get(DictWord, dict_word_id)
    if not entry:
        return False
    return db.query(Favorite.id).join(Word, Favorite.word_id == Word.id).filter(
        Favorite.openid == openid, func.lower(func.trim(Word.word)) == normalize_word(entry.word),
    ).first() is not None


class DictLookupOut(BaseModel):
    word: str
    phonetic: Optional[str] = None
    translation: list[str]
    favorited: bool = False


@router.get("/lookup", response_model=DictLookupOut)
async def lookup(
    word: str = Query(..., min_length=1, max_length=40),
    user: Optional[User] = Depends(get_user_optional),
    db: Session = Depends(get_db),
):
    """查一个英文单词：本地缓存 → 有道 jsonapi → 落库缓存。"""
    w = normalize_word(word)
    if not WORD_RE.match(w):
        raise HTTPException(status_code=422, detail="请选择单个英文单词")
    entry = await lookup_word_entry(db, w)
    translation = [line for line in (entry.translation or "").split("\n") if line]
    return DictLookupOut(
        word=entry.word,
        phonetic=entry.phonetic,
        translation=translation,
        favorited=bool(user and is_dict_favorited(db, user.openid, entry.id)),
    )
