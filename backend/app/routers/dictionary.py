"""划词查词：本地 dict_words 缓存 → 离线 ECDICT 词库 → 本地课程词库 → 有道 jsonapi 代理。

与 tts.py 同思路：上游请求全部走服务器（同源、超时可控、iOS 不受限），
命中后写入 dict_words 表，同一单词只打一次。
离线 ECDICT SQLite（由 backend/scripts/build_ecdict.py 生成）存在时优先本地秒查、零外部依赖。
"""
import logging
import re
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query
from jose import jwt
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models.dict_word import DictWord
from app.models.favorite import Favorite
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.utils.ecdict import (
    clean_sense as _clean_sense,
    format_phonetic,
    lookup_ecdict,
    normalize_lookup_word as normalize_word,
)
from app.utils.phrase_meaning import get_phrase_short_meaning
from app.utils.publication import public_item

router = APIRouter()
logger = logging.getLogger("easyspeak.dict")
settings = get_settings()

YOUDAO_JSONAPI = "https://dict.youdao.com/jsonapi"
MAX_LOOKUP_LENGTH = 64
WORD_RE = re.compile(r"^[a-z][a-z'\-]*(?: [a-z][a-z'\-]*){0,5}$")

_client: Optional[httpx.AsyncClient] = None


def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(timeout=5, headers={"User-Agent": "Mozilla/5.0"})
    return _client


def get_user_optional(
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


def is_valid_lookup_query(word: str) -> bool:
    return 0 < len(word) <= MAX_LOOKUP_LENGTH and bool(WORD_RE.match(word))


def _extract_tr_texts(trs: list) -> list[str]:
    out: list[str] = []
    for tr_block in trs or []:
        if not isinstance(tr_block, dict):
            continue
        inner = tr_block.get("tr")
        tr_list = inner if isinstance(inner, list) else [inner] if isinstance(inner, dict) else [tr_block]
        for tr in tr_list:
            if not isinstance(tr, dict):
                continue
            items = (tr.get("l") or {}).get("i") or []
            if isinstance(items, str):
                items = [items]
            for item in items:
                cleaned = _clean_sense(item)
                if cleaned:
                    out.append(cleaned)
                    break
    return out


def _parse_youdao(data: dict, query: str = "") -> dict:
    """从 jsonapi 响应提取释义：ec 词典 → 精确词组 phrs → 精确 web_trans → fanyi → 泛 web_trans。"""
    q_norm = normalize_word(query) if query else ""
    lines: list[str] = []

    ec_entry = ((data.get("ec") or {}).get("word") or [{}])[0]
    phonetic = ec_entry.get("usphone") or ec_entry.get("ukphone") or ""
    lines.extend(_extract_tr_texts(ec_entry.get("trs") or []))

    if not lines and q_norm:
        for item in (data.get("phrs") or {}).get("phrs") or []:
            phr = (item.get("phr") or item) if isinstance(item, dict) else {}
            head_raw = ((phr.get("headword") or {}).get("l") or {}).get("i")
            head = normalize_word(str(head_raw)) if head_raw else ""
            if head == q_norm:
                lines.extend(_extract_tr_texts(phr.get("trs") or []))
                if lines:
                    break

    web_trans = (data.get("web_trans") or {}).get("web-translation") or []
    if not lines and q_norm:
        for wt in web_trans:
            wt_key = normalize_word(str(wt.get("key") or ""))
            if wt_key == q_norm:
                lines.extend(
                    cleaned
                    for t in (wt.get("trans") or [])
                    if t.get("value") and (cleaned := _clean_sense(t.get("value")))
                )
                if lines:
                    break

    if not lines:
        fanyi_tran = _clean_sense((data.get("fanyi") or {}).get("tran") or "")
        if fanyi_tran:
            lines.append(fanyi_tran)

    if not lines and web_trans:
        lines.extend(
            cleaned
            for t in (web_trans[0].get("trans") or [])
            if t.get("value") and (cleaned := _clean_sense(t.get("value")))
        )

    deduped = list(dict.fromkeys(lines))
    return {"phonetic": format_phonetic(phonetic), "translation": deduped[:8]}


async def _fetch_youdao(word: str) -> Optional[dict]:
    """返回 {phonetic, translation[]}；上游网络失败返回 None；正常响应但无释义返回空列表。"""
    try:
        r = await _get_client().get(YOUDAO_JSONAPI, params={"q": word})
        if r.status_code != 200:
            return None
        data = r.json()
    except (httpx.HTTPError, ValueError):
        return None
    return _parse_youdao(data, word)


def _lookup_ecdict(word: str) -> Optional[dict]:
    return lookup_ecdict(word)


def _lookup_course_vocab(db: Session, word: str) -> Optional[dict]:
    """Check published course Word/Phrase definitions before calling upstream."""
    course_word = (
        db.query(Word)
        .filter(func.lower(func.trim(Word.word)) == word, public_item(Word))
        .order_by(Word.id.asc())
        .first()
    )
    if course_word and (course_word.meaning or "").strip():
        meaning = course_word.meaning.strip()
        pos = (course_word.part_of_speech or "").strip()
        if pos and not meaning.lower().startswith(pos.lower()):
            line = f"{pos} {meaning}"
        else:
            line = meaning
        return {
            "phonetic": format_phonetic(course_word.phonetic),
            "translation": [line],
        }

    course_phrase = (
        db.query(Phrase)
        .filter(func.lower(func.trim(Phrase.phrase)) == word, public_item(Phrase))
        .order_by(Phrase.id.asc())
        .first()
    )
    if course_phrase:
        meaning = (get_phrase_short_meaning(course_phrase) or course_phrase.meaning or "").strip()
        if meaning:
            return {"phonetic": None, "translation": [meaning]}
    return None


def _cache_dict_word(db: Session, word: str, phonetic: Optional[str], translation: list[str]) -> DictWord:
    entry = DictWord(
        word=word,
        phonetic=format_phonetic(phonetic),
        translation="\n".join(translation),
    )
    db.add(entry)
    try:
        db.commit()
        db.refresh(entry)
        return entry
    except IntegrityError:
        db.rollback()
        existing = db.query(DictWord).filter(DictWord.word == word).first()
        if existing is not None:
            return existing
        raise


async def lookup_word_entry(db: Session, word: str) -> DictWord:
    """多层查词：dict_words 缓存 → 离线 ECDICT → 本地课程词库 → 有道代理。404=未收录，502=上游不可用。"""
    entry = db.query(DictWord).filter(DictWord.word == word).first()
    if entry:
        return entry

    local = _lookup_ecdict(word)
    if local and local["translation"]:
        return _cache_dict_word(db, word, local["phonetic"], local["translation"])

    course = _lookup_course_vocab(db, word)
    if course and course["translation"]:
        return _cache_dict_word(db, word, course["phonetic"], course["translation"])

    fetched = await _fetch_youdao(word)
    if fetched is None:
        logger.warning("dict upstream failed for %r", word)
        raise HTTPException(status_code=502, detail="词典服务暂时不可用，请稍后再试")
    if not fetched["translation"]:
        raise HTTPException(status_code=404, detail="词典未收录该词")
    return _cache_dict_word(db, word, fetched["phonetic"], fetched["translation"])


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
    word: str = Query(..., min_length=1, max_length=64),
    user: Optional[User] = Depends(get_user_optional),
    db: Session = Depends(get_db),
):
    """查一个英文单词或短语：本地缓存 → 离线 ECDICT → 本地课程词库 → 有道 jsonapi。"""
    w = normalize_word(word)
    if not is_valid_lookup_query(w):
        raise HTTPException(status_code=422, detail="请选择 1–6 个英文单词或短语")
    entry = await lookup_word_entry(db, w)
    translation = [line for line in (entry.translation or "").split("\n") if line]
    return DictLookupOut(
        word=entry.word,
        phonetic=entry.phonetic,
        translation=translation,
        favorited=bool(user and is_dict_favorited(db, user.openid, entry.id)),
    )
