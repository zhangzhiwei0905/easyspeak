"""Daily content API - browse today's and historical content."""
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from app.utils import image_gen, oss
from app.utils.image_gen import IMAGE_NAME
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo
from typing import Optional
from jose import jwt
from app.config import get_settings
from app.database import get_db
from app.models.daily import DailyContent
from app.models.content_revision import ContentRevision
from app.models.user import User
from app.utils.spaced_repetition import today_review_cutoff
from datetime import timezone
from app.utils.publication import PUBLIC_STATUSES, public_progress, release_time
from app.utils.learning_progress import course_learning_progress
from app.schemas.daily import DailyContentOut, DailyContentListItem, PaginatedResponse, TodayResponse, CalendarResponse, CalendarItem, TomorrowInfo
router = APIRouter()
settings = get_settings()

CATEGORY_LABELS = {
    "life": "生活场景",
    "travel": "旅行出行",
    "work": "职场商务",
    "social": "社交关系",
    "shopping": "购物消费",
    "health": "医疗健康",
    "education": "学习教育",
    "communication": "电话邮件",
    "emergency": "紧急情况",
    "entertainment": "文化娱乐",
}


def _build_content_list_item(c):
    return DailyContentListItem(
        id=c.id,
        date=c.date,
        theme_zh=c.theme_zh,
        theme_en=c.theme_en,
        category=c.category,
        category_zh=c.category_zh,
        phrase_count=len(c.phrases),
        word_count=len(c.words),
        image_url=c.image_url,
    )


def _today_shanghai():
    """Return today's date in China timezone so daily content switches at local midnight."""
    return datetime.now(ZoneInfo("Asia/Shanghai")).date()


def _now_shanghai():
    return datetime.now(ZoneInfo("Asia/Shanghai"))


def _visible_before_date():
    """Return the latest date visible in content library.

    Simulates a 9:00 AM daily push: before 9 AM, today's content is hidden;
    at/after 9 AM, today's content becomes visible.
    """
    now = _now_shanghai()
    return now.date() if now.hour >= 9 else now.date() - timedelta(days=1)


def _visible_content_filter(query):
    """Hide disabled content AND future/unpushed content.

    Content with date > visible_before_date is not yet "pushed" and should
    not appear in library listings or search results.
    """
    visible_before = _visible_before_date()
    filters = [DailyContent.date <= visible_before]
    if hasattr(DailyContent, "status"):
        filters.append(DailyContent.status.in_(PUBLIC_STATUSES))
    return query.filter(*filters)


async def get_optional_user(
    authorization: Optional[str] = Header(None, alias="Authorization"),
    db: Session = Depends(get_db),
) -> Optional[User]:
    """Return the current user when a valid token is present; allow anonymous reads."""
    if not authorization:
        return None

    token = authorization.replace("Bearer ", "") if authorization.startswith("Bearer ") else authorization
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        openid = payload.get("sub")
    except Exception:
        return None

    if not openid:
        return None
    return db.query(User).filter(User.openid == openid).first()


def _build_today_response(content, target_date=None, db=None, openid=None):
    """Build TodayResponse from a single DailyContent."""
    progress = {}
    review = {}
    tomorrow = None
    today = _today_shanghai()
    before_release = bool(
        target_date == today and _now_shanghai().hour < 9
    )
    availability = (
        "available" if content
        else "before_release" if before_release
        else "unavailable"
    )

    if db and openid and content:
        learning = course_learning_progress(db, openid, content)
        progress = {
            key: learning[key] for key in (
                "phrases_learned", "phrases_total", "words_learned", "words_total",
            )
        }

    if openid:
        from app.models.user import UserProgress
        from sqlalchemy import func

        due_rows = db.query(UserProgress.phrase_id, UserProgress.word_id).filter(
            UserProgress.openid == openid,
            UserProgress.next_review <= today_review_cutoff(datetime.now(timezone.utc)),
            public_progress(),
        ).all()
        due_count = len({(row.phrase_id, row.word_id) for row in due_rows})
        review = {"due_count": due_count}

    # Fetch tomorrow's theme
    if db and target_date:
        tomorrow_date = target_date + timedelta(days=1)
        tomorrow_content = (
            db.query(DailyContent)
            .filter(DailyContent.date == tomorrow_date, DailyContent.status.in_(PUBLIC_STATUSES))
            .first()
        )
        if tomorrow_content:
            tomorrow = TomorrowInfo(
                theme_zh=tomorrow_content.theme_zh,
                theme_en=tomorrow_content.theme_en or "",
                category_zh=tomorrow_content.category_zh or "",
            )

    return TodayResponse(
        content=content,
        progress=progress,
        review=review,
        tomorrow=tomorrow,
        availability=availability,
        release_at=release_time(target_date) if target_date else None,
    )


@router.get("/today", response_model=TodayResponse)
async def get_today(
    target_date: date = Query(None, description="日期，默认今天"),
    user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    """Get today's push content."""
    target = target_date or _today_shanghai()
    query = (
        db.query(DailyContent)
        .options(joinedload(DailyContent.phrases), joinedload(DailyContent.words))
        .filter(DailyContent.date == target)
    )
    content = _visible_content_filter(query).first()
    return _build_today_response(content, target_date=target, db=db, openid=user.openid if user else None)


@router.get("/date/{target_date}", response_model=TodayResponse)
async def get_by_date(target_date: date, db: Session = Depends(get_db)):
    """Get content for a specific date."""
    query = (
        db.query(DailyContent)
        .options(joinedload(DailyContent.phrases), joinedload(DailyContent.words))
        .filter(DailyContent.date == target_date)
    )
    content = _visible_content_filter(query).first()
    if not content:
        raise HTTPException(status_code=404, detail=f"No content found for {target_date}")
    return _build_today_response(content, target_date=target_date, db=db)


@router.get("/list", response_model=PaginatedResponse)
async def get_list(
    page: int = Query(1, ge=1),
    size: int = Query(10, ge=1, le=50),
    category: Optional[str] = Query(None, description="主题类型"),
    db: Session = Depends(get_db),
):
    """Paginated list of all daily content."""
    query = _visible_content_filter(db.query(DailyContent)).order_by(DailyContent.date.desc())

    if category:
        query = query.filter(DailyContent.category == category)

    total = query.count()
    contents = query.offset((page - 1) * size).limit(size).all()

    items = [_build_content_list_item(c) for c in contents]

    return PaginatedResponse(
        items=items,
        total=total,
        page=page,
        size=size,
        pages=(total + size - 1) // size,
    )


@router.get("/calendar", response_model=CalendarResponse)
async def get_calendar(
    year: int = Query(..., ge=2000),
    month: int = Query(..., ge=1, le=12),
    db: Session = Depends(get_db),
):
    """Get calendar data with themes for a specific year and month."""
    from sqlalchemy import and_
    import datetime
    import calendar

    _, last_day = calendar.monthrange(year, month)
    start_date = datetime.date(year, month, 1)
    end_date = datetime.date(year, month, last_day)

    # Don't show future dates beyond today's push
    visible_before = _visible_before_date()
    if end_date > visible_before:
        end_date = visible_before

    if start_date > end_date:
        # Entire month is in the future
        return CalendarResponse(year=year, month=month, items=[])

    contents = (
        _visible_content_filter(db.query(DailyContent.date, DailyContent.theme_zh))
        .filter(and_(DailyContent.date >= start_date, DailyContent.date <= end_date))
        .order_by(DailyContent.date.asc())
        .all()
    )

    items_dict = {}
    for c in contents:
        if c.date not in items_dict:
            items_dict[c.date] = CalendarItem(date=c.date, theme_zh=c.theme_zh, has_content=True)

    return CalendarResponse(
        year=year,
        month=month,
        items=list(items_dict.values())
    )


@router.get("/themes", response_model=list[str])
async def get_themes(db: Session = Depends(get_db)):
    """Get all unique themes for search/filter (only visible content)."""
    visible_before = _visible_before_date()
    themes = (
        _visible_content_filter(db.query(DailyContent.theme_zh))
        .filter(DailyContent.date <= visible_before)
        .group_by(DailyContent.theme_zh)
        .order_by(func.max(DailyContent.date).desc())
        .all()
    )
    return [t[0] for t in themes]


@router.get("/categories")
async def get_categories():
    """Get all supported theme categories."""
    return [{"key": key, "label": label} for key, label in CATEGORY_LABELS.items()]


@router.get("/content/{content_id}", response_model=DailyContentOut)
async def get_content(content_id: int, db: Session = Depends(get_db)):
    """Get full content for a specific push (phrases + words)."""
    content = (
        _visible_content_filter(db.query(DailyContent))
        .options(joinedload(DailyContent.phrases), joinedload(DailyContent.words))
        .filter(DailyContent.id == content_id)
        .first()
    )
    if not content:
        raise HTTPException(status_code=404, detail="Content not found")
    return content


async def _oss_image_bytes(key: str) -> tuple[bytes, str]:
    """读取 OSS 对象字节（短时签名 URL，不跳转、不泄露凭证）。

    直接回源图片字节而不是 302 到签名 URL：图片 URL 稳定（内容寻址），
    客户端可用长缓存，二次访问零请求；签名 URL 每次变化则无法缓存。
    """
    url = oss.oss_get_url(key, expires_sec=300)
    try:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=False) as client:
            async with client.stream("GET", url) as response:
                if response.status_code != 200:
                    raise HTTPException(status_code=404, detail="Image not found")
                chunks, size = [], 0
                async for chunk in response.aiter_bytes():
                    size += len(chunk)
                    if size > image_gen.MAX_IMAGE_BYTES:
                        raise HTTPException(status_code=502, detail="Image too large")
                    chunks.append(chunk)
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Image fetch failed") from None
    data = b"".join(chunks)
    media_type = image_gen.sniff_image_type(data)
    if not media_type:
        raise HTTPException(status_code=502, detail="Invalid image payload")
    return data, media_type


@router.get("/image/{content_id}/{filename}")
async def get_content_image(content_id: int, filename: str, db: Session = Depends(get_db)):
    """当前课程封面字节。不做发布过滤：文件名是 sha256 内容寻址（不可枚举），
    且必须与该课的 image_path 精确一致——未来课的文字内容仍由列表/详情端点保护，
    但管理端 <img> 预览（无法携带鉴权头）需要生成后立即可见。"""
    content = db.get(DailyContent, content_id)
    if not content or content.image_path != filename or not IMAGE_NAME.fullmatch(filename):
        raise HTTPException(status_code=404, detail="Image not found")
    return await _daily_image_response(filename)


@router.get("/revision-image/{revision_id}/{filename}")
async def get_revision_image(revision_id: str, filename: str, db: Session = Depends(get_db)):
    """Draft artwork uses the same unguessable filename and exact-association guard."""
    revision = db.get(ContentRevision, revision_id)
    if not revision or revision.image_path != filename or not IMAGE_NAME.fullmatch(filename):
        raise HTTPException(status_code=404, detail="Image not found")
    return await _daily_image_response(filename)


async def _daily_image_response(filename: str):
    image_root = Path(settings.DAILY_IMAGE_DIR).resolve()
    image_path = (image_root / filename).resolve()
    if image_root not in image_path.parents or not image_path.is_file():
        if not oss.oss_configured():
            raise HTTPException(status_code=404, detail="Image not found")
        data, media_type = await _oss_image_bytes(oss.daily_key(filename))
        return Response(
            content=data,
            media_type=media_type,
            headers={"Cache-Control": "public, max-age=31536000, immutable"},
        )
    return FileResponse(
        image_path,
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


@router.get("/category-image/{category}")
async def get_category_image(category: str):
    """大类默认封面（无每日配图时的兜底）。通用素材，公开可读；本地优先，OSS 回源字节。

    探测（本地 stat / OSS 同步 HEAD）放线程池：同步网络调用在事件循环上会冻结整个
    单进程服务（封面素材页会并发拉取全部大类图）。
    """
    if category not in CATEGORY_LABELS:
        raise HTTPException(status_code=404, detail="Category not found")
    found = await run_in_threadpool(image_gen.find_category_image, category)
    if not found:
        raise HTTPException(status_code=404, detail="Image not found")
    source, location = found
    if source == "local":
        return FileResponse(location, headers={"Cache-Control": "public, max-age=31536000"})
    # 大类图重新生成会覆盖同一 URL，不能 immutable；10 分钟缓存兼顾更新与复用
    for filename in image_gen.category_image_filenames(category):
        try:
            data, media_type = await _oss_image_bytes(oss.category_key(filename))
        except HTTPException as exc:
            if exc.status_code == 404:
                continue
            raise
        return Response(
            content=data,
            media_type=media_type,
            headers={"Cache-Control": "public, max-age=600"},
        )
    raise HTTPException(status_code=404, detail="Image not found")


@router.get("/search")
async def search(
    q: str = Query(..., min_length=1),
    category: Optional[str] = Query(None, description="主题类型"),
    db: Session = Depends(get_db),
):
    """Full-text search across phrases, words, and themes."""
    from app.models.phrase import Phrase
    from app.models.word import Word

    keyword = f"%{q}%"
    visible_before = _visible_before_date()

    base_filters = [
        DailyContent.date <= visible_before,
        DailyContent.status.in_(PUBLIC_STATUSES),
    ]

    phrase_query = (
        db.query(Phrase)
        .join(DailyContent)
        .filter(
            (Phrase.phrase.like(keyword) | Phrase.meaning.like(keyword)),
            *base_filters,
        )
    )
    word_query = (
        db.query(Word)
        .join(DailyContent)
        .filter(
            (Word.word.like(keyword) | Word.meaning.like(keyword)),
            *base_filters,
        )
    )
    theme_query = (
        db.query(DailyContent)
        .filter(
            DailyContent.theme_zh.like(keyword) | DailyContent.theme_en.like(keyword),
            *base_filters,
        )
        .order_by(DailyContent.date.desc())
    )

    if category:
        phrase_query = phrase_query.filter(DailyContent.category == category)
        word_query = word_query.filter(DailyContent.category == category)
        theme_query = theme_query.filter(DailyContent.category == category)

    phrase_results = phrase_query.limit(20).all()
    word_results = word_query.limit(20).all()
    theme_results = theme_query.limit(20).all()

    return {
        "query": q,
        "themes": [
            {
                "id": t.id,
                "content_id": t.id,
                "theme_zh": t.theme_zh,
                "theme_en": t.theme_en,
                "date": str(t.date),
                "category": t.category,
                "category_zh": t.category_zh,
            }
            for t in theme_results
        ],
        "phrases": [
            {
                "id": p.id,
                "content_id": p.content_id,
                "phrase": p.phrase,
                "meaning": p.meaning or "",
                "theme": p.content.theme_zh,
                "date": str(p.content.date),
                "category": p.content.category,
            }
            for p in phrase_results
        ],
        "words": [
            {
                "id": w.id,
                "content_id": w.content_id,
                "word": w.word,
                "phonetic": w.phonetic,
                "meaning": w.meaning,
                "theme": w.content.theme_zh,
                "date": str(w.content.date),
                "category": w.content.category,
            }
            for w in word_results
        ],
    }
