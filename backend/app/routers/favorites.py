"""生词本 — 收藏/取消单词与短语，列表带完整解析（释义/例句/用法跟着走）。

查词收藏（双击查词弹层加入的单词）走 /dict 子路径，按单词文本增删；
列表接口 type=word 时内容词与查词词合并返回（查词条目带 source="dict"）。
"""
from typing import Optional, Union

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models.dict_word import DictWord
from app.models.favorite import Favorite
from app.models.phrase import Phrase
from app.models.word import Word
from app.models.user import User
from app.routers.auth import get_current_user
from app.routers.dictionary import lookup_word_entry, normalize_word
from app.schemas.daily import PhraseOut, WordOut

router = APIRouter()

PAGE_SIZE = 50
MAX_PAGE_SIZE = 100


def _item_type_or_422(item_type: str) -> str:
    value = (item_type or "").strip().lower()
    if value not in ("phrase", "word"):
        raise HTTPException(status_code=422, detail="item_type 必须是 phrase 或 word")
    return value


def _require_item(db: Session, item_type: str, item_id: int):
    model = Phrase if item_type == "phrase" else Word
    item = db.query(model).filter(model.id == item_id).first()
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


# --- 查词生词：路径含 /dict，必须注册在通配 DELETE /{item_type}/{item_id} 之前 ---

@router.post("/dict")
async def add_dict_favorite(
    word: str = Query(..., min_length=1, max_length=40),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """收藏一个查到的单词（按词形幂等；词条不存在时现场查上游并落库）。"""
    w = normalize_word(word)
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
async def remove_dict_favorite(
    word: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """取消收藏查词生词（幂等；词条缓存保留）。"""
    entry = db.query(DictWord).filter(DictWord.word == normalize_word(word)).first()
    if entry:
        record = (
            db.query(Favorite)
            .filter(Favorite.openid == user.openid, Favorite.dict_word_id == entry.id)
            .first()
        )
        if record:
            db.delete(record)
            db.commit()
    return {"ok": True, "favorited": False}


@router.post("")
async def add_favorite(
    item_type: str = Query(..., alias="item_type"),
    item_id: int = Query(..., alias="item_id"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """收藏一个单词或短语（幂等）。"""
    item_type = _item_type_or_422(item_type)
    _require_item(db, item_type, item_id)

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
async def remove_favorite(
    item_type: str,
    item_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """取消收藏（幂等）。"""
    item_type = _item_type_or_422(item_type)
    record = _find_favorite(db, user.openid, item_type, item_id)
    if record:
        db.delete(record)
        db.commit()
    return {"ok": True, "favorited": False}


@router.get("/ids")
async def favorite_ids(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """当前账号全部收藏的 id 集合（前端星标初始状态用）。

    查词生词没有稳定的数字 id 语义（与内容词可能撞号），按单词文本返回。
    """
    rows = (
        db.query(Favorite)
        .filter(Favorite.openid == user.openid)
        .options(joinedload(Favorite.dict_word))
        .all()
    )
    phrases = [row.phrase_id for row in rows if row.phrase_id]
    words = [row.word_id for row in rows if row.word_id]
    dict_words = [row.dict_word.word for row in rows if row.dict_word_id and row.dict_word]
    return {"phrases": phrases, "words": words, "dict_words": dict_words}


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
async def list_favorites(
    type: str = Query("phrase"),
    page: int = Query(1, ge=1),
    size: int = Query(PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """生词本列表（按收藏时间倒序），条目带完整解析；type=word 合并查词生词。"""
    item_type = _item_type_or_422(type)
    query = db.query(Favorite).filter(Favorite.openid == user.openid)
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
