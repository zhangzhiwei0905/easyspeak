"""收藏夹 — 收藏/取消单词、短语与常用表述，列表带完整解析与来源信息。

查词收藏（双击查词弹层加入的单词）走 /dict 子路径，按单词文本增删；
常用表述/例句收藏走 /sentences 子路径，按规范化文本哈希幂等去重；
列表接口 type=word 时内容词与查词词合并返回（查词条目带 source="dict"）。
"""
from datetime import datetime
import hashlib
import re
from typing import Optional, Union

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models.dict_word import DictWord
from app.models.favorite import Favorite, FavoriteSentence
from app.models.phrase import Phrase
from app.models.word import Word
from app.models.user import User
from app.utils.publication import public_item
from app.routers.auth import get_current_user
from app.routers.dictionary import is_valid_lookup_query, lookup_word_entry, normalize_word
from app.schemas.daily import PhraseOut, WordOut

router = APIRouter()

PAGE_SIZE = 50
MAX_PAGE_SIZE = 100


class SentenceFavoriteIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000)
    translation: Optional[str] = Field(None, max_length=1000)
    note: Optional[str] = Field(None, max_length=1500)
    source_type: Optional[str] = Field("manual", max_length=40)
    source_label: Optional[str] = Field(None, max_length=64)


class SentenceFavoriteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    text: str
    translation: Optional[str] = None
    note: Optional[str] = None
    source_type: str = "manual"
    source_label: Optional[str] = None
    created_at: Optional[datetime] = None


def clean_sentence_text(raw: str) -> str:
    return re.sub(r"\s+", " ", (raw or "").strip())


def normalize_sentence_key(raw: str) -> str:
    return (
        clean_sentence_text(raw)
        .replace("’", "'")
        .replace("‘", "'")
        .replace("“", '"')
        .replace("”", '"')
        .lower()
    )


def sentence_hash(raw: str) -> str:
    return hashlib.sha256(normalize_sentence_key(raw).encode("utf-8")).hexdigest()


def _clean_optional(value: Optional[str], max_len: int) -> Optional[str]:
    if value is None:
        return None
    cleaned = re.sub(r"\s+", " ", value.strip())
    if not cleaned:
        return None
    return cleaned[:max_len]


def _item_type_or_422(item_type: str) -> str:
    value = (item_type or "").strip().lower()
    if value not in ("phrase", "word"):
        raise HTTPException(status_code=422, detail="item_type 必须是 phrase 或 word")
    return value


def _list_type_or_422(item_type: str) -> str:
    value = (item_type or "").strip().lower()
    if value not in ("phrase", "word", "sentence"):
        raise HTTPException(status_code=422, detail="type 必须是 phrase、word 或 sentence")
    return value


def _require_item(db: Session, item_type: str, item_id: int):
    model = Phrase if item_type == "phrase" else Word
    item = db.query(model).filter(model.id == item_id, public_item(model)).first()
    if not item:
        raise HTTPException(status_code=404, detail="内容不存在")
    return item


def _find_favorite(db: Session, openid: str, item_type: str, item_id: int) -> Optional[Favorite]:
    query = db.query(Favorite).filter(Favorite.openid == openid)
    if item_type == "phrase":
        query = query.filter(Favorite.phrase_id == item_id)
    else:
        query = query.filter(Favorite.word_id == item_id)
    return query.first()

def _remove_word_form(db: Session, openid: str, word: str) -> None:
    key = normalize_word(word)
    word_ids = db.query(Word.id).filter(func.lower(func.trim(Word.word)) == key)
    dict_ids = db.query(DictWord.id).filter(DictWord.word == key)
    db.query(Favorite).filter(
        Favorite.openid == openid,
        or_(Favorite.word_id.in_(word_ids), Favorite.dict_word_id.in_(dict_ids)),
    ).delete(synchronize_session=False)


# --- 查词生词：路径含 /dict，必须注册在通配 DELETE /{item_type}/{item_id} 之前 ---

@router.post("/dict")
async def add_dict_favorite(
    word: str = Query(..., min_length=1, max_length=64),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """收藏一个查到的单词或短语（按规范化词形幂等；词条不存在时现场查上游并落库）。"""
    w = normalize_word(word)
    if not is_valid_lookup_query(w):
        raise HTTPException(status_code=422, detail="请选择 1–6 个英文单词或短语")
    course_favorite = (
        db.query(Favorite).join(Word, Favorite.word_id == Word.id)
        .filter(Favorite.openid == user.openid, func.lower(func.trim(Word.word)) == w)
        .first()
    )
    if course_favorite:
        return {"ok": True, "favorited": True}
    entry = await lookup_word_entry(db, w)
    existing = (
        db.query(Favorite)
        .filter(Favorite.openid == user.openid, Favorite.dict_word_id == entry.id)
        .first()
    )
    if not existing:
        db.add(Favorite(openid=user.openid, dict_word_id=entry.id))
        db.commit()
    return {"ok": True, "favorited": True, "dict_word_id": entry.id}


@router.delete("/dict/{word}")
def remove_dict_favorite(
    word: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """取消收藏查词生词（幂等；词条缓存保留）。"""
    _remove_word_form(db, user.openid, word)
    db.commit()
    return {"ok": True, "favorited": False}


# --- 常用表述/例句收藏：路径含 /sentences，必须注册在通配 DELETE /{item_type}/{item_id} 之前 ---

@router.post("/sentences")
def add_sentence_favorite(
    payload: SentenceFavoriteIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """收藏一条完整例句或常用表述（按规范化文本哈希幂等，并在再次收藏时补全空字段）。"""
    cleaned = clean_sentence_text(payload.text)
    if not cleaned:
        raise HTTPException(status_code=422, detail="句子内容不能为空")
    norm_text = normalize_sentence_key(cleaned)
    norm_hash = hashlib.sha256(norm_text.encode("utf-8")).hexdigest()
    translation = _clean_optional(payload.translation, 1000)
    note = _clean_optional(payload.note, 1500)
    source_type = _clean_optional(payload.source_type, 40) or "manual"
    source_label = _clean_optional(payload.source_label, 64)

    existing = (
        db.query(FavoriteSentence)
        .filter(
            FavoriteSentence.openid == user.openid,
            FavoriteSentence.normalized_hash == norm_hash,
        )
        .first()
    )
    if existing:
        changed = False
        if not existing.translation and translation:
            existing.translation = translation
            changed = True
        if not existing.note and note:
            existing.note = note
            changed = True
        if not existing.source_label and source_label:
            existing.source_label = source_label
            changed = True
        if existing.source_type == "manual" and source_type != "manual":
            existing.source_type = source_type
            changed = True
        if changed:
            db.commit()
            db.refresh(existing)
        return {
            "ok": True,
            "favorited": True,
            "item": SentenceFavoriteOut.model_validate(existing),
        }

    row = FavoriteSentence(
        openid=user.openid,
        text=cleaned,
        normalized_text=norm_text,
        normalized_hash=norm_hash,
        translation=translation,
        note=note,
        source_type=source_type,
        source_label=source_label,
    )
    db.add(row)
    try:
        db.commit()
        db.refresh(row)
    except IntegrityError:
        db.rollback()
        existing = (
            db.query(FavoriteSentence)
            .filter(
                FavoriteSentence.openid == user.openid,
                FavoriteSentence.normalized_hash == norm_hash,
            )
            .first()
        )
        if not existing:
            raise
        row = existing
    return {
        "ok": True,
        "favorited": True,
        "item": SentenceFavoriteOut.model_validate(row),
    }


@router.delete("/sentences")
def remove_sentence_favorite_by_text(
    text: str = Query(..., min_length=1, max_length=1000),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """按文本取消收藏常用表述/例句（幂等，避免 URL 路径字符问题）。"""
    cleaned = clean_sentence_text(text)
    if not cleaned:
        raise HTTPException(status_code=422, detail="句子内容不能为空")
    norm_hash = sentence_hash(cleaned)
    db.query(FavoriteSentence).filter(
        FavoriteSentence.openid == user.openid,
        FavoriteSentence.normalized_hash == norm_hash,
    ).delete(synchronize_session=False)
    db.commit()
    return {"ok": True, "favorited": False}


@router.delete("/sentences/{sentence_id}")
def remove_sentence_favorite_by_id(
    sentence_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """按 id 取消收藏常用表述/例句（幂等）。"""
    db.query(FavoriteSentence).filter(
        FavoriteSentence.openid == user.openid,
        FavoriteSentence.id == sentence_id,
    ).delete(synchronize_session=False)
    db.commit()
    return {"ok": True, "favorited": False}


@router.post("")
def add_favorite(
    item_type: str = Query(..., alias="item_type"),
    item_id: int = Query(..., alias="item_id"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """收藏一个单词或短语（幂等）。"""
    item_type = _item_type_or_422(item_type)
    item = _require_item(db, item_type, item_id)
    if item_type == "word":
        form = normalize_word(item.word)
        existing_form = (
            db.query(Favorite.id)
            .outerjoin(Word, Favorite.word_id == Word.id)
            .outerjoin(DictWord, Favorite.dict_word_id == DictWord.id)
            .filter(
                Favorite.openid == user.openid,
                or_(
                    func.lower(func.trim(Word.word)) == form,
                    DictWord.word == form,
                ),
            )
            .first()
        )
        if existing_form:
            return {"ok": True, "favorited": True}

    if not _find_favorite(db, user.openid, item_type, item_id):
        favorite = Favorite(openid=user.openid)
        if item_type == "phrase":
            favorite.phrase_id = item_id
        else:
            favorite.word_id = item_id
        db.add(favorite)
        db.commit()
    return {"ok": True, "favorited": True}


@router.delete("/{item_type}/{item_id}")
def remove_favorite(
    item_type: str,
    item_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """取消收藏（幂等）。"""
    item_type = _item_type_or_422(item_type)
    if item_type == "word":
        item = _require_item(db, item_type, item_id)
        _remove_word_form(db, user.openid, item.word)
        db.commit()
        return {"ok": True, "favorited": False}
    record = _find_favorite(db, user.openid, item_type, item_id)
    if record:
        db.delete(record)
        db.commit()
    return {"ok": True, "favorited": False}


@router.get("/ids")
def favorite_ids(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """当前账号全部收藏的 id 集合（前端星标初始状态用）。

    查词生词没有稳定的数字 id 语义（与内容词可能撞号），按单词文本返回。
    """
    return favorite_ids_payload(user.openid, db)


def favorite_ids_payload(openid: str, db: Session) -> dict:
    rows = (
        db.query(Favorite)
        .filter(Favorite.openid == openid, _visible_favorite())
        .options(joinedload(Favorite.dict_word), joinedload(Favorite.word))
        .all()
    )
    phrases = [row.phrase_id for row in rows if row.phrase_id]
    words = [row.word_id for row in rows if row.word_id]
    dict_words = [row.dict_word.word for row in rows if row.dict_word_id and row.dict_word]
    word_forms = sorted({
        normalize_word(row.word.word) for row in rows if row.word
    } | {normalize_word(word) for word in dict_words})
    sentence_rows = (
        db.query(FavoriteSentence.normalized_text)
        .filter(FavoriteSentence.openid == openid)
        .all()
    )
    sentences = [row[0] for row in sentence_rows if row[0]]
    return {
        "phrases": phrases,
        "words": words,
        "dict_words": dict_words,
        "word_forms": word_forms,
        "sentences": sentences,
    }

def _visible_favorite():
    return or_(
        Favorite.dict_word_id.isnot(None),
        Favorite.phrase.has(public_item(Phrase)),
        Favorite.word.has(public_item(Word)),
    )


def _dict_word_out(entry: DictWord) -> WordOut:
    translation = [line for line in (entry.translation or "").split("\n") if line]
    return WordOut(
        id=entry.id,
        content_id=0,
        word=entry.word,
        phonetic=entry.phonetic,
        part_of_speech=None,
        meaning=translation[0] if translation else "词典收录",
        example=None,
        example_cn=None,
        usage_note=None,
        context_meanings=[],
        sort_order=0,
        source="dict",
    )


@router.get("")
def list_favorites(
    type: str = Query("phrase"),
    page: int = Query(1, ge=1),
    size: int = Query(PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """收藏夹列表（按收藏时间倒序）；type=word 合并查词生词，type=sentence 返回常用表述/例句。"""
    item_type = _list_type_or_422(type)
    if item_type == "sentence":
        query = db.query(FavoriteSentence).filter(FavoriteSentence.openid == user.openid)
        total = query.count()
        rows = (
            query.order_by(FavoriteSentence.created_at.desc(), FavoriteSentence.id.desc())
            .offset((page - 1) * size)
            .limit(size)
            .all()
        )
        return {
            "items": [SentenceFavoriteOut.model_validate(row) for row in rows],
            "total": total,
            "page": page,
            "size": size,
            "pages": (total + size - 1) // size if total else 0,
        }

    query = db.query(Favorite).filter(Favorite.openid == user.openid, _visible_favorite())
    if item_type == "phrase":
        query = query.filter(Favorite.phrase_id.isnot(None)).options(
            joinedload(Favorite.phrase)
        )
    else:
        query = query.filter(
            or_(Favorite.word_id.isnot(None), Favorite.dict_word_id.isnot(None))
        ).options(joinedload(Favorite.word), joinedload(Favorite.dict_word))

    total = query.count()
    rows = (
        query.order_by(Favorite.created_at.desc(), Favorite.id.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )

    items: list[Union[PhraseOut, WordOut]] = []
    for row in rows:
        if item_type == "phrase":
            if row.phrase:
                items.append(PhraseOut.model_validate(row.phrase))
        elif row.word:
            items.append(WordOut.model_validate(row.word))
        elif row.dict_word:
            items.append(_dict_word_out(row.dict_word))

    return {
        "items": items,
        "total": total,
        "page": page,
        "size": size,
        "pages": (total + size - 1) // size if total else 0,
    }
