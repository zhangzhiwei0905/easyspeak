"""Daily content API - browse today's and historical content."""
import json
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.orm import Session, aliased, contains_eager, joinedload
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from typing import Optional
from jose import jwt

from app.categories import CATEGORY_LABELS
from app.config import get_settings
from app.database import get_db
from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.models.learn_session import LearnSessionDraft
from app.models.user import User
from app.schemas.daily import (
    CalendarItem, CalendarResponse, DailyContentListItem, DailyContentOut,
    PaginatedResponse, PreviousContentInfo, TodayResponse, TomorrowInfo,
)
from app.utils import image_gen, oss
from app.utils.difficulty import (
    DEFAULT_DIFFICULTY,
    cefr_for_difficulty,
    effective_difficulty_for_date,
    normalize_difficulty,
)
from app.utils.image_gen import IMAGE_NAME
from app.utils.learning_progress import course_learning_progress
from app.utils.memory_projection import memory_enabled, public_memory
from app.utils.publication import (
    LATE_NIGHT_CUTOFF_HOUR,
    PUBLIC_STATUSES,
    checkin_deadline,
    public_progress,
    release_time,
)
from app.utils.spaced_repetition import today_review_cutoff

router = APIRouter()
settings = get_settings()


def _build_content_list_item(
    c,
    *,
    phrase_count: Optional[int] = None,
    word_count: Optional[int] = None,
):
    diff = normalize_difficulty(getattr(c, "difficulty", None)) or DEFAULT_DIFFICULTY
    cefr = getattr(c, "cefr_level", None) or cefr_for_difficulty(diff)
    return DailyContentListItem(
        id=c.id,
        date=c.date,
        theme_zh=c.theme_zh,
        theme_en=c.theme_en,
        category=c.category,
        category_zh=c.category_zh,
        difficulty=diff,
        cefr_level=cefr,
        phrase_count=phrase_count if phrase_count is not None else len(c.phrases),
        word_count=word_count if word_count is not None else len(c.words),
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


def _study_business_date():
    """Return the active study business date with a 04:00 Asia/Shanghai cutoff."""
    now = _now_shanghai()
    return now.date() if now.hour >= LATE_NIGHT_CUTOFF_HOUR else now.date() - timedelta(days=1)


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


def get_optional_user(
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


def _resolve_difficulty(requested: Optional[str], user: Optional[User], target_date: Optional[date] = None) -> str:
    if requested is not None and requested.strip() != "":
        try:
            return normalize_difficulty(requested) or DEFAULT_DIFFICULTY
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    if user is not None:
        try:
            return effective_difficulty_for_date(user, target_date or _visible_before_date())
        except ValueError:
            return DEFAULT_DIFFICULTY
    return DEFAULT_DIFFICULTY


def _preferred_with_fallback_filter(preferred: str):
    """Prefer `preferred` tier per date; fall back to `intermediate`, then any visible tier."""
    sibling = aliased(DailyContent)
    has_preferred = exists().where(
        sibling.date == DailyContent.date,
        sibling.difficulty == preferred,
        sibling.status.in_(PUBLIC_STATUSES),
    )
    any_fallback = (
        select(func.min(sibling.id))
        .where(sibling.date == DailyContent.date, sibling.status.in_(PUBLIC_STATUSES))
        .correlate(DailyContent)
        .scalar_subquery()
    )
    if preferred == DEFAULT_DIFFICULTY:
        return or_(
            DailyContent.difficulty == preferred,
            and_(~has_preferred, DailyContent.id == any_fallback),
        )

    sibling_inter = aliased(DailyContent)
    has_inter = exists().where(
        sibling_inter.date == DailyContent.date,
        sibling_inter.difficulty == DEFAULT_DIFFICULTY,
        sibling_inter.status.in_(PUBLIC_STATUSES),
    )
    return or_(
        DailyContent.difficulty == preferred,
        and_(DailyContent.difficulty == DEFAULT_DIFFICULTY, ~has_preferred),
        and_(~has_preferred, ~has_inter, DailyContent.id == any_fallback),
    )


def _fetch_date_content(
    db: Session,
    target_date: date,
    preferred_diff: str,
    *,
    eager: bool = True,
) -> tuple[Optional[DailyContent], Optional[str]]:
    """Fetch visible lesson for target_date in preferred_diff, falling back to intermediate or any tier."""
    base = db.query(DailyContent)
    if eager:
        base = base.options(joinedload(DailyContent.phrases), joinedload(DailyContent.words))
    base = _visible_content_filter(base).filter(DailyContent.date == target_date)

    content = base.filter(DailyContent.difficulty == preferred_diff).first()
    if content is not None:
        return content, None

    if preferred_diff != DEFAULT_DIFFICULTY:
        fallback = base.filter(DailyContent.difficulty == DEFAULT_DIFFICULTY).first()
        if fallback is not None:
            return fallback, preferred_diff

    any_tier = base.order_by(DailyContent.id.asc()).first()
    if any_tier is not None:
        return any_tier, preferred_diff

    return None, None


def _fetch_theme_preview(
    db: Session,
    target_date: date,
    preferred_diff: str,
) -> Optional[TomorrowInfo]:
    """Return safe theme-level preview metadata (never phrases/words) for target_date."""
    pub_rows = (
        db.query(DailyContent)
        .filter(
            DailyContent.date == target_date,
            DailyContent.status.in_(PUBLIC_STATUSES),
        )
        .order_by(DailyContent.id.asc())
        .all()
    )
    if pub_rows:
        chosen = next(
            (r for r in pub_rows if normalize_difficulty(getattr(r, "difficulty", None)) == preferred_diff),
            None,
        )
        if chosen is None and preferred_diff != DEFAULT_DIFFICULTY:
            chosen = next(
                (r for r in pub_rows if normalize_difficulty(getattr(r, "difficulty", None)) == DEFAULT_DIFFICULTY),
                None,
            )
        if chosen is None:
            chosen = pub_rows[0]
        theme_zh = (chosen.theme_zh or "").strip()
        if theme_zh:
            diff = normalize_difficulty(getattr(chosen, "difficulty", None)) or preferred_diff
            return TomorrowInfo(
                theme_zh=theme_zh,
                theme_en=(chosen.theme_en or "").strip(),
                category_zh=(chosen.category_zh or "").strip(),
                difficulty=diff,
                cefr_level=getattr(chosen, "cefr_level", None) or cefr_for_difficulty(diff),
            )

    rev_rows = (
        db.query(ContentRevision)
        .filter(
            ContentRevision.target_date == target_date,
            ContentRevision.status == "approved",
        )
        .order_by(ContentRevision.created_at.desc(), ContentRevision.id.desc())
        .all()
    )
    if not rev_rows:
        return None

    parsed_candidates: list[tuple[str, dict, ContentRevision]] = []
    for rev in rev_rows:
        try:
            payload = json.loads(rev.payload_json or "{}")
        except (TypeError, ValueError):
            continue
        if not isinstance(payload, dict) or not str(payload.get("theme_zh") or "").strip():
            continue
        try:
            diff = normalize_difficulty(getattr(rev, "difficulty", None) or payload.get("difficulty")) or DEFAULT_DIFFICULTY
        except ValueError:
            diff = DEFAULT_DIFFICULTY
        parsed_candidates.append((diff, payload, rev))

    if not parsed_candidates:
        return None

    chosen_tuple = next((item for item in parsed_candidates if item[0] == preferred_diff), None)
    if chosen_tuple is None and preferred_diff != DEFAULT_DIFFICULTY:
        chosen_tuple = next((item for item in parsed_candidates if item[0] == DEFAULT_DIFFICULTY), None)
    if chosen_tuple is None:
        chosen_tuple = parsed_candidates[0]

    diff, payload, rev = chosen_tuple
    cefr = (getattr(rev, "cefr_level", None) or payload.get("cefr_level") or "").strip() or cefr_for_difficulty(diff)
    return TomorrowInfo(
        theme_zh=str(payload.get("theme_zh") or "").strip(),
        theme_en=str(payload.get("theme_en") or "").strip(),
        category_zh=str(payload.get("category_zh") or "").strip(),
        difficulty=diff,
        cefr_level=cefr,
    )


def _build_today_response(
    content,
    target_date=None,
    db=None,
    openid=None,
    *,
    preferred_diff: str = DEFAULT_DIFFICULTY,
    fallback_from_difficulty: Optional[str] = None,
    user: Optional[User] = None,
):
    """Build TodayResponse from a single DailyContent."""
    progress = {}
    review = {}
    tomorrow = None
    today_preview = None
    previous_content = None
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
        cutoff_ms = int(datetime.now(timezone.utc).timestamp() * 1000) - 24 * 60 * 60 * 1000
        draft_rows = (
            db.query(LearnSessionDraft.learn_type, LearnSessionDraft.client_saved_at_ms)
            .filter(
                LearnSessionDraft.openid == openid,
                LearnSessionDraft.content_id == content.id,
                LearnSessionDraft.client_saved_at_ms >= cutoff_ms,
            )
            .order_by(LearnSessionDraft.client_saved_at_ms.desc())
            .all()
        )
        for draft_type, draft_ts in draft_rows:
            if draft_type in ("phrase", "word") and not learning.get(f"{draft_type}_completed"):
                progress["active_draft_type"] = draft_type
                progress["active_draft_updated_at"] = int(draft_ts)
                break

    if db and openid:
        from app.models.user import UserProgress

        now_utc = _now_shanghai().astimezone(timezone.utc)
        if memory_enabled(db):
            due_count = public_memory(db, openid, now_utc).counts["due"]
        else:
            due_rows = db.query(UserProgress.phrase_id, UserProgress.word_id).filter(
                UserProgress.openid == openid,
                UserProgress.next_review.isnot(None),
                UserProgress.review_excluded == False,
                UserProgress.next_review <= today_review_cutoff(now_utc),
                public_progress(),
            ).all()
            due_count = len({(row.phrase_id, row.word_id) for row in due_rows})
        review = {"due_count": due_count}

    if before_release and db and target_date:
        today_preview = _fetch_theme_preview(db, target_date, preferred_diff)
        prev_date = (
            _visible_content_filter(db.query(func.max(DailyContent.date)))
            .filter(DailyContent.date < target_date)
            .scalar()
        )
        if prev_date is not None:
            prev_row, _ = _fetch_date_content(db, prev_date, preferred_diff, eager=False)
            if prev_row is not None:
                previous_content = PreviousContentInfo(
                    id=prev_row.id,
                    date=prev_row.date,
                    theme_zh=prev_row.theme_zh,
                    theme_en=prev_row.theme_en or "",
                    category_zh=prev_row.category_zh or "",
                )

    # Fetch tomorrow's theme (respecting any scheduled next-day difficulty change)
    if db and target_date:
        tomorrow_date = target_date + timedelta(days=1)
        tomorrow_pref = effective_difficulty_for_date(user, tomorrow_date) if user is not None else preferred_diff
        tomorrow_q = db.query(DailyContent).filter(
            DailyContent.date == tomorrow_date,
            DailyContent.status.in_(PUBLIC_STATUSES),
        )
        tomorrow_content = tomorrow_q.filter(DailyContent.difficulty == tomorrow_pref).first()
        if tomorrow_content is None and tomorrow_pref != DEFAULT_DIFFICULTY:
            tomorrow_content = tomorrow_q.filter(DailyContent.difficulty == DEFAULT_DIFFICULTY).first()
        if tomorrow_content is None:
            tomorrow_content = tomorrow_q.order_by(DailyContent.id.asc()).first()
        if tomorrow_content:
            t_diff = normalize_difficulty(getattr(tomorrow_content, "difficulty", None)) or tomorrow_pref
            tomorrow = TomorrowInfo(
                theme_zh=tomorrow_content.theme_zh,
                theme_en=tomorrow_content.theme_en or "",
                category_zh=tomorrow_content.category_zh or "",
                difficulty=t_diff,
                cefr_level=getattr(tomorrow_content, "cefr_level", None) or cefr_for_difficulty(t_diff),
            )

    actual_diff = (
        normalize_difficulty(getattr(content, "difficulty", None))
        if content is not None else preferred_diff
    ) or preferred_diff
    actual_cefr = (
        getattr(content, "cefr_level", None)
        if content is not None else None
    ) or cefr_for_difficulty(actual_diff)

    return TodayResponse(
        content=content,
        progress=progress,
        review=review,
        tomorrow=tomorrow,
        today_preview=today_preview,
        availability=availability,
        release_at=release_time(target_date) if target_date else None,
        business_date=target_date,
        checkin_deadline_at=checkin_deadline(target_date) if (target_date and content is not None) else None,
        previous_content=previous_content,
        difficulty=actual_diff,
        cefr_level=actual_cefr,
        fallback_from_difficulty=fallback_from_difficulty,
    )


@router.get("/today", response_model=TodayResponse)
def get_today(
    target_date: date = Query(None, description="日期，默认今天"),
    difficulty: Optional[str] = Query(None, description="难度档位：beginner/intermediate/advanced"),
    user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    """Get today's push content for user's effective difficulty preference (or explicit query)."""
    target = target_date or _study_business_date()
    preferred = _resolve_difficulty(difficulty, user, target_date=target)
    content, fallback_from = _fetch_date_content(db, target, preferred, eager=True)
    return _build_today_response(
        content,
        target_date=target,
        db=db,
        openid=user.openid if user else None,
        preferred_diff=preferred,
        fallback_from_difficulty=fallback_from,
        user=user,
    )


@router.get("/date/{target_date}", response_model=TodayResponse)
def get_by_date(
    target_date: date,
    difficulty: Optional[str] = Query(None, description="难度档位：beginner/intermediate/advanced"),
    user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    """Get content for a specific date."""
    preferred = _resolve_difficulty(difficulty, user, target_date=target_date)
    content, fallback_from = _fetch_date_content(db, target_date, preferred, eager=True)
    if not content:
        raise HTTPException(status_code=404, detail=f"No content found for {target_date}")
    return _build_today_response(
        content,
        target_date=target_date,
        db=db,
        openid=user.openid if user else None,
        preferred_diff=preferred,
        fallback_from_difficulty=fallback_from,
        user=user,
    )


@router.get("/list", response_model=PaginatedResponse)
def get_list(
    page: int = Query(1, ge=1),
    size: int = Query(10, ge=1, le=50),
    category: Optional[str] = Query(None, description="主题类型"),
    difficulty: Optional[str] = Query(None, description="难度筛选：all 或 beginner/intermediate/advanced"),
    user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    """Paginated list of daily content (filtered by difficulty preference or explicit tier)."""
    from app.models.phrase import Phrase
    from app.models.word import Word

    query = _visible_content_filter(db.query(DailyContent))

    if difficulty == "all":
        pass
    elif difficulty is not None and difficulty.strip() != "":
        explicit = _resolve_difficulty(difficulty, user)
        query = query.filter(DailyContent.difficulty == explicit)
    else:
        preferred = _resolve_difficulty(None, user, target_date=_visible_before_date())
        query = query.filter(_preferred_with_fallback_filter(preferred))

    if category:
        query = query.filter(DailyContent.category == category)

    query = query.order_by(DailyContent.date.desc(), DailyContent.id.desc())
    total = query.count()
    contents = query.offset((page - 1) * size).limit(size).all()

    content_ids = [c.id for c in contents]
    phrase_counts = dict(
        db.query(Phrase.content_id, func.count(Phrase.id))
        .filter(Phrase.content_id.in_(content_ids))
        .group_by(Phrase.content_id)
        .all()
    ) if content_ids else {}
    word_counts = dict(
        db.query(Word.content_id, func.count(Word.id))
        .filter(Word.content_id.in_(content_ids))
        .group_by(Word.content_id)
        .all()
    ) if content_ids else {}

    items = [
        _build_content_list_item(
            c,
            phrase_count=phrase_counts.get(c.id, 0),
            word_count=word_counts.get(c.id, 0),
        )
        for c in contents
    ]

    return PaginatedResponse(
        items=items,
        total=total,
        page=page,
        size=size,
        pages=(total + size - 1) // size,
    )


@router.get("/calendar", response_model=CalendarResponse)
def get_calendar(
    year: int = Query(..., ge=2000),
    month: int = Query(..., ge=1, le=12),
    difficulty: Optional[str] = Query(None, description="难度档位"),
    user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    """Get calendar data with themes for a specific year and month."""
    import datetime
    import calendar

    _, last_day = calendar.monthrange(year, month)
    start_date = datetime.date(year, month, 1)
    end_date = datetime.date(year, month, last_day)

    visible_before = _visible_before_date()
    if end_date > visible_before:
        end_date = visible_before

    if start_date > end_date:
        return CalendarResponse(year=year, month=month, items=[])

    preferred = _resolve_difficulty(difficulty, user)
    contents = (
        _visible_content_filter(db.query(DailyContent.date, DailyContent.theme_zh, DailyContent.difficulty))
        .filter(
            and_(DailyContent.date >= start_date, DailyContent.date <= end_date),
            _preferred_with_fallback_filter(preferred),
        )
        .order_by(DailyContent.date.asc())
        .all()
    )

    items_dict = {}
    for c in contents:
        if c.date not in items_dict or c.difficulty == preferred:
            items_dict[c.date] = CalendarItem(date=c.date, theme_zh=c.theme_zh, has_content=True)

    return CalendarResponse(
        year=year,
        month=month,
        items=list(items_dict.values())
    )


@router.get("/themes", response_model=list[str])
def get_themes(
    difficulty: Optional[str] = Query(None, description="难度档位"),
    user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    """Get all unique themes for search/filter (only visible content)."""
    visible_before = _visible_before_date()
    preferred = _resolve_difficulty(difficulty, user)
    themes = (
        _visible_content_filter(db.query(DailyContent.theme_zh))
        .filter(
            DailyContent.date <= visible_before,
            _preferred_with_fallback_filter(preferred),
        )
        .group_by(DailyContent.theme_zh)
        .order_by(func.max(DailyContent.date).desc())
        .all()
    )
    return [t[0] for t in themes]


@router.get("/categories")
def get_categories():
    """Get all supported theme categories."""
    return [{"key": key, "label": label} for key, label in CATEGORY_LABELS.items()]


@router.get("/content/{content_id}", response_model=DailyContentOut)
def get_content(content_id: int, db: Session = Depends(get_db)):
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
    """读取 OSS 对象字节（短时签名 URL，不跳转、不泄露凭证）。"""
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
    """当前课程封面字节。"""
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
    """大类默认封面（无每日配图时的兜底）。"""
    if category not in CATEGORY_LABELS:
        raise HTTPException(status_code=404, detail="Category not found")
    found = await run_in_threadpool(image_gen.find_category_image, category)
    if not found:
        raise HTTPException(status_code=404, detail="Image not found")
    source, location = found
    if source == "local":
        return FileResponse(location, headers={"Cache-Control": "public, max-age=31536000"})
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
def search(
    q: str = Query(..., min_length=1),
    category: Optional[str] = Query(None, description="主题类型"),
    difficulty: Optional[str] = Query(None, description="难度筛选：all 或 beginner/intermediate/advanced"),
    user: Optional[User] = Depends(get_optional_user),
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
    if difficulty == "all":
        pass
    elif difficulty is not None and difficulty.strip() != "":
        base_filters.append(DailyContent.difficulty == _resolve_difficulty(difficulty, user))
    else:
        base_filters.append(_preferred_with_fallback_filter(_resolve_difficulty(None, user)))

    phrase_query = (
        db.query(Phrase)
        .join(DailyContent)
        .options(contains_eager(Phrase.content))
        .filter(
            (Phrase.phrase.like(keyword) | Phrase.meaning.like(keyword)),
            *base_filters,
        )
    )
    word_query = (
        db.query(Word)
        .join(DailyContent)
        .options(contains_eager(Word.content))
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
                "difficulty": normalize_difficulty(getattr(t, "difficulty", None)),
                "cefr_level": getattr(t, "cefr_level", None) or cefr_for_difficulty(getattr(t, "difficulty", None)),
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
                "difficulty": normalize_difficulty(getattr(p.content, "difficulty", None)),
                "cefr_level": getattr(p.content, "cefr_level", None) or cefr_for_difficulty(getattr(p.content, "difficulty", None)),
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
                "difficulty": normalize_difficulty(getattr(w.content, "difficulty", None)),
                "cefr_level": getattr(w.content, "cefr_level", None) or cefr_for_difficulty(getattr(w.content, "difficulty", None)),
            }
            for w in word_results
        ],
    }
