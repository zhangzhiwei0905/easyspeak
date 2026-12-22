"""Publication is approval AND the Shanghai release time, never generation."""
import hashlib
import json
import os
import threading
import time as py_time
import uuid
from datetime import date, datetime, time, timedelta, timezone
from typing import Optional

from fastapi import Depends, HTTPException
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from app.database import get_db
from app.models.content_revision import ContentRevision, ContentRevisionAudit, GenerationJob
from app.models.daily import DailyContent
from app.models.favorite import Favorite
from app.models.phrase import Phrase
from app.models.quiz import QuizRecord
from app.models.review_log import ReviewLog
from app.models.user import UserProgress
from app.models.word import Word
from app.schemas.daily import ContentImport, DailyContentOut
from app.utils.activity import (
    LATE_NIGHT_CUTOFF_HOUR,
    SHANGHAI_TZ,
    _as_utc_datetime,
    study_business_date as _activity_study_business_date,
    utc_iso,
)
from app.utils.difficulty import cefr_for_difficulty, normalize_difficulty

PUBLIC_STATUSES = ("published", "scheduled")  # scheduled is pre-migration legacy content

_NO_DUE_CACHE_TTL = 30.0
_no_due_cache: dict[tuple[int, str], float] = {}
_no_due_cache_lock = threading.Lock()


def invalidate_publication_cache(bind=None) -> None:
    """Clear the no-due-content probe cache when revisions are staged/approved/released."""
    with _no_due_cache_lock:
        if bind is None:
            _no_due_cache.clear()
        else:
            bind_id = id(bind)
            for key in [k for k in _no_due_cache if k[0] == bind_id]:
                _no_due_cache.pop(key, None)


def release_time(day):
    return datetime.combine(day, time(9), tzinfo=SHANGHAI_TZ).astimezone(timezone.utc)


def checkin_deadline(day):
    return datetime.combine(day + timedelta(days=1), time(LATE_NIGHT_CUTOFF_HOUR), tzinfo=SHANGHAI_TZ).astimezone(timezone.utc)


def study_business_date(now=None):
    return _activity_study_business_date(now or datetime.now(timezone.utc))


def visible_before(now=None):
    local = _as_utc_datetime(now or datetime.now(timezone.utc)).astimezone(SHANGHAI_TZ)
    return local.date() if local.hour >= 9 else local.date() - timedelta(days=1)


def public_filters(now=None):
    return (DailyContent.status.in_(PUBLIC_STATUSES), DailyContent.date <= visible_before(now))


def publication_state_expression(now=None):
    approved = select(ContentRevision.id).where(
        ContentRevision.target_date == DailyContent.date,
        ContentRevision.difficulty == DailyContent.difficulty,
        ContentRevision.status == "approved",
    ).correlate(DailyContent).exists()
    latest = select(ContentRevision.status).where(
        ContentRevision.target_date == DailyContent.date,
        ContentRevision.difficulty == DailyContent.difficulty,
    ).order_by(ContentRevision.created_at.desc(), ContentRevision.id.desc()).limit(1).correlate(DailyContent).scalar_subquery()
    return case(
        (and_(*public_filters(now)), "published"),
        (approved, "approved"),
        (latest == "pending", "pending"),
        (latest == "rejected", "rejected"),
        (DailyContent.status == "scheduled", "pending"),
        else_="hidden",
    )


def content_publication_metadata(db: Session, contents_and_states) -> dict:
    if not contents_and_states:
        return {}
    dates = {content.date for content, _ in contents_and_states}
    revisions = {}
    for row in db.query(ContentRevision).filter(ContentRevision.target_date.in_(dates)).order_by(
        ContentRevision.created_at.desc(), ContentRevision.id.desc(),
    ).all():
        diff = normalize_difficulty(getattr(row, "difficulty", None))
        revisions.setdefault((row.target_date, diff, row.status), row)
    result = {}
    for content, state in contents_and_states:
        revision_status = "released" if state == "published" else state
        diff = normalize_difficulty(getattr(content, "difficulty", None))
        revision = revisions.get((content.date, diff, revision_status))
        result[content.id] = {
            "publication_state": state,
            "approval_revision_id": revision.id if revision else None,
            "reviewed_at": utc_iso(revision.reviewed_at) if revision else None,
            "release_at": utc_iso(release_time(content.date)),
        }
    return result


def public_item(model):
    return model.content.has(and_(*public_filters()))


def public_progress():
    return or_(
        UserProgress.phrase_id.in_(select(Phrase.id).where(public_item(Phrase))),
        UserProgress.word_id.in_(select(Word.id).where(public_item(Word))),
    )


def content_payload(content: DailyContent) -> dict:
    return ContentImport.model_validate(
        DailyContentOut.model_validate(content).model_dump(mode="json")
    ).model_dump(mode="json")


def content_hash(db: Session, target, difficulty: str = "intermediate") -> str:
    diff = normalize_difficulty(difficulty)
    content = db.query(DailyContent).filter_by(date=target, difficulty=diff).first()
    if not content:
        return "absent"
    return hashlib.sha256(json.dumps(content_payload(content), sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def stage_content(
    db: Session,
    data: ContentImport,
    base_hash=None,
    *,
    inherit_sibling_image: bool = True,
    commit: bool = True,
) -> ContentRevision:
    # Generated status fields never grant publication rights.
    from app.utils.image_gen import _find_sibling_daily_image

    diff = normalize_difficulty(getattr(data, "difficulty", None))
    cefr = (getattr(data, "cefr_level", None) or "").strip() or cefr_for_difficulty(diff)
    sibling_image = (
        _find_sibling_daily_image(
            db,
            data.date,
            (data.theme_zh.strip(), data.theme_en.strip(), data.category),
        )
        if inherit_sibling_image
        else None
    )
    payload = data.model_copy(update={
        "status": "published",
        "difficulty": diff,
        "cefr_level": cefr,
    })
    revision = ContentRevision(
        id=uuid.uuid4().hex,
        target_date=data.date,
        difficulty=diff,
        cefr_level=cefr,
        payload_json=payload.model_dump_json(),
        base_hash=base_hash if base_hash is not None else content_hash(db, data.date, diff),
        status="pending",
        image_path=sibling_image,
    )
    db.add(revision)
    if commit:
        db.commit()
        db.refresh(revision)
    else:
        db.flush()
    return revision


def supersede_sibling_active_revisions(
    db: Session,
    target,
    difficulty: str,
    keep_revision_id: str,
    reason: str = "已被同日同难度最新版本替代",
    *,
    inherit_image: bool = True,
) -> Optional[str]:
    """Retire any other pending/approved revisions for `(target, difficulty)` so only one active row remains."""
    diff = normalize_difficulty(difficulty)
    siblings = (
        db.query(ContentRevision)
        .filter(
            ContentRevision.target_date == target,
            ContentRevision.difficulty == diff,
            ContentRevision.id != keep_revision_id,
            ContentRevision.status.in_(("pending", "approved")),
        )
        .with_for_update()
        .all()
    )
    if not siblings:
        return None
    inherited_image = next((s.image_path for s in siblings if s.image_path), None)
    if inherit_image:
        kept = db.get(ContentRevision, keep_revision_id)
        if kept is not None and not kept.image_path and inherited_image:
            kept.image_path = inherited_image
    now = datetime.now(timezone.utc)
    clean_reason = (reason or "已被同日同难度最新版本替代").strip()[:1000]
    for sibling in siblings:
        sibling.status = "rejected"
        sibling.scheduled_date = None
        sibling.reviewed_at = now
        sibling.rejection_reason = clean_reason
    db.flush()
    invalidate_publication_cache(db.get_bind())
    return inherited_image if inherit_image else None


def consolidate_duplicate_active_revisions(db: Session) -> int:
    """Ensure every `(target_date, difficulty)` has at most one active (`pending`|`approved`) revision."""
    dup_pairs = (
        db.query(ContentRevision.target_date, ContentRevision.difficulty)
        .filter(ContentRevision.status.in_(("pending", "approved")))
        .group_by(ContentRevision.target_date, ContentRevision.difficulty)
        .having(func.count(ContentRevision.id) > 1)
        .all()
    )
    if not dup_pairs:
        return 0
    consolidated = 0
    for target_date, diff in dup_pairs:
        rows = (
            db.query(ContentRevision)
            .filter(
                ContentRevision.target_date == target_date,
                ContentRevision.difficulty == diff,
                ContentRevision.status.in_(("pending", "approved")),
            )
            .with_for_update()
            .all()
        )
        if len(rows) <= 1:
            continue
        row_ids = [r.id for r in rows]
        latest_audits: dict[str, datetime] = {}
        for rev_id, created_at in (
            db.query(ContentRevisionAudit.revision_id, func.max(ContentRevisionAudit.created_at))
            .filter(ContentRevisionAudit.revision_id.in_(row_ids))
            .group_by(ContentRevisionAudit.revision_id)
            .all()
        ):
            if created_at is not None:
                latest_audits[rev_id] = _as_utc_datetime(created_at)

        def _activity_key(row: ContentRevision):
            created_ts = _as_utc_datetime(row.created_at)
            candidates = [created_ts]
            if row.status == "approved" and row.reviewed_at is not None:
                candidates.append(_as_utc_datetime(row.reviewed_at))
            audit_ts = latest_audits.get(row.id)
            if audit_ts is not None:
                candidates.append(audit_ts)
            return (max(candidates), created_ts, row.id)

        winner = max(rows, key=_activity_key)
        supersede_sibling_active_revisions(
            db,
            target_date,
            diff,
            winner.id,
            reason="已自动合并：保留同日同难度最新审核版本",
        )
        consolidated += 1
    if consolidated:
        db.commit()
    return consolidated


def revision_out(
    revision: ContentRevision,
    *,
    include_payload=False,
    job=None,
    cover_job=None,
    original_stored_at=None,
    audit: Optional[ContentRevisionAudit] = None,
) -> dict:
    from app.utils.content_audit import audit_out, compute_payload_hash

    payload = json.loads(revision.payload_json)
    payload_hash = compute_payload_hash(payload)
    diff = normalize_difficulty(getattr(revision, "difficulty", None) or payload.get("difficulty"))
    cefr = (getattr(revision, "cefr_level", None) or payload.get("cefr_level") or "").strip() or cefr_for_difficulty(diff)
    category = payload.get("category", "")
    cover_image_url = (
        f"/api/v1/daily/revision-image/{revision.id}/{revision.image_path}"
        if revision.image_path else None
    )
    active_audit = audit if (audit is not None and audit.payload_hash_after == payload_hash) else None
    phrases_preview = [
        {
            "index": idx,
            "phrase": str(p.get("phrase") or ""),
            "meaning": str(p.get("meaning") or ""),
            "source": str(p.get("source") or ""),
        }
        for idx, p in enumerate(payload.get("phrases") or [])
        if isinstance(p, dict)
    ]
    words_preview = [
        {
            "index": idx,
            "word": str(w.get("word") or ""),
            "part_of_speech": str(w.get("part_of_speech") or ""),
            "phonetic": str(w.get("phonetic") or ""),
            "meaning": str(w.get("meaning") or ""),
        }
        for idx, w in enumerate(payload.get("words") or [])
        if isinstance(w, dict)
    ]
    result = {
        "id": revision.id, "date": str(revision.target_date), "status": revision.status,
        "difficulty": diff,
        "cefr_level": cefr,
        "theme_zh": payload.get("theme_zh", ""),
        "theme_en": payload.get("theme_en", ""),
        "category": category,
        "category_zh": payload.get("category_zh", ""),
        "introduction": str(payload.get("introduction") or ""),
        "practice_tips": str(payload.get("practice_tips") or ""),
        "phrase_count": len(payload.get("phrases") or []),
        "word_count": len(payload.get("words") or []),
        "phrases_preview": phrases_preview,
        "words_preview": words_preview,
        "created_at": utc_iso(revision.created_at), "reviewed_at": utc_iso(revision.reviewed_at),
        "released_at": utc_iso(revision.released_at),
        "release_at": utc_iso(release_time(revision.target_date)),
        "rejection_reason": revision.rejection_reason, "content_id": revision.content_id,
        "generation_started_at": job.get("started_at") if job else None,
        "generation_finished_at": job.get("finished_at") if job else None,
        "generation_duration_ms": job.get("duration_ms") if job else None,
        "generation_model": job.get("model") if job else None,
        "generation_kind": job.get("kind") if job else None,
        "generation_status": job.get("status") if job else None,
        "cover_status": (
            cover_job.get("status")
            if cover_job
            else "done" if revision.image_path else "not_generated"
        ),
        "cover_started_at": cover_job.get("started_at") if cover_job else None,
        "cover_finished_at": cover_job.get("finished_at") if cover_job else None,
        "cover_duration_ms": cover_job.get("duration_ms") if cover_job else None,
        "cover_model": cover_job.get("model") if cover_job else None,
        "cover_error": cover_job.get("error") if cover_job else None,
        "cover_image_url": cover_image_url,
        "effective_cover_url": cover_image_url or (
            f"/api/v1/daily/category-image/{category}" if category else None
        ),
        "original_stored_at": utc_iso(original_stored_at),
        "generation_time_source": "generation_job" if job else "legacy_content" if original_stored_at else "unknown",
        "payload_hash": payload_hash,
        "audit_status": active_audit.verdict if active_audit is not None else "unaudited",
        "audit": audit_out(active_audit, include_report=include_payload) if active_audit is not None else None,
    }
    if include_payload:
        payload.setdefault("difficulty", diff)
        payload.setdefault("cefr_level", cefr)
        result["content"] = payload
    return result


def revision_outputs(db: Session, revisions: list[ContentRevision], *, include_payload=False) -> list[dict]:
    if not revisions:
        return []
    ids = [revision.id for revision in revisions]
    jobs = {}
    cover_jobs = {}
    for row in db.query(GenerationJob).filter(GenerationJob.revision_id.in_(ids)).order_by(
        GenerationJob.started_at.desc(),
        GenerationJob.id.desc(),
    ).all():
        job = json.loads(row.snapshot_json)
        if job.get("kind") == "revision_image":
            cover_jobs.setdefault(row.revision_id, job)
        elif job.get("kind") in ("preview", "regenerate", "autofill", "replace_theme"):
            jobs.setdefault(row.revision_id, job)
    audits: dict[str, ContentRevisionAudit] = {}
    for row in db.query(ContentRevisionAudit).filter(ContentRevisionAudit.revision_id.in_(ids)).order_by(
        ContentRevisionAudit.created_at.desc(),
        ContentRevisionAudit.id.desc(),
    ).all():
        audits.setdefault(row.revision_id, row)
    original_ids = {revision.content_id for revision in revisions if revision.content_id and revision.id not in jobs}
    originals = dict(db.query(DailyContent.id, DailyContent.created_at).filter(
        DailyContent.id.in_(original_ids),
    ).all()) if original_ids else {}
    return [
        revision_out(
            revision, include_payload=include_payload, job=jobs.get(revision.id),
            cover_job=cover_jobs.get(revision.id),
            original_stored_at=originals.get(revision.content_id) if revision.id not in jobs else None,
            audit=audits.get(revision.id),
        )
        for revision in revisions
    ]


def _referenced(db, row, kind):
    from app.models.memory import MemoryState, MemoryAssessment, MemoryEvent
    field = "phrase_id" if kind == "phrase" else "word_id"
    return (
        any(db.query(model.id).filter(model.item_type == kind, model.item_id == row.id).first()
            for model in (MemoryState, MemoryAssessment, MemoryEvent))
        or db.query(UserProgress.id).filter(getattr(UserProgress, field) == row.id).first()
        or db.query(Favorite.id).filter(getattr(Favorite, field) == row.id).first()
        or db.query(ReviewLog.id).filter(ReviewLog.item_type == kind, ReviewLog.item_id == row.id).first()
        or db.query(QuizRecord.id).filter(
            QuizRecord.question_id == row.id,
            QuizRecord.quiz_type.in_(
                ["phrase_meaning_choice", "phrase_fill_input", "phrase_listening_choice", "meaning_to_phrase_choice", "phrase_reorder"]
                if kind == "phrase" else
                ["word_meaning_choice", "word_phonetic_choice", "meaning_to_word_choice", "word_context_choice"]
            ),
        ).first()
    )


_PHRASE_QUIZ_TYPES = ("phrase_meaning_choice", "phrase_fill_input", "phrase_listening_choice", "meaning_to_phrase_choice", "phrase_reorder")
_WORD_QUIZ_TYPES = ("word_meaning_choice", "word_phonetic_choice", "meaning_to_word_choice", "word_context_choice")


def day_theme_replace_guard(db: Session, target: date) -> tuple[bool, Optional[str], dict]:
    """Allow whole-day theme replacement only when no learner records reference the target date."""
    from app.models.learn_session import LearnSession, LearnSessionDraft
    from app.models.memory import MemoryAssessment, MemoryEvent, MemoryState

    content_ids = [row[0] for row in db.query(DailyContent.id).filter(DailyContent.date == target).all()]
    stats = {
        "live_tiers": len(content_ids),
        "learn_sessions": 0,
        "learn_drafts": 0,
        "referenced_items": 0,
    }
    if not content_ids:
        return True, None, stats

    stats["learn_sessions"] = db.query(LearnSession.id).filter(LearnSession.content_id.in_(content_ids)).count()
    stats["learn_drafts"] = db.query(LearnSessionDraft.id).filter(LearnSessionDraft.content_id.in_(content_ids)).count()

    phrase_ids = [row[0] for row in db.query(Phrase.id).filter(Phrase.content_id.in_(content_ids)).all()]
    word_ids = [row[0] for row in db.query(Word.id).filter(Word.content_id.in_(content_ids)).all()]

    ref_hits = 0
    for kind, ids, field, quiz_types in (
        ("phrase", phrase_ids, "phrase_id", _PHRASE_QUIZ_TYPES),
        ("word", word_ids, "word_id", _WORD_QUIZ_TYPES),
    ):
        if not ids:
            continue
        for model in (MemoryState, MemoryAssessment, MemoryEvent):
            if db.query(model.id).filter(model.item_type == kind, model.item_id.in_(ids)).first():
                ref_hits += 1
        if db.query(UserProgress.id).filter(getattr(UserProgress, field).in_(ids)).first():
            ref_hits += 1
        if db.query(Favorite.id).filter(getattr(Favorite, field).in_(ids)).first():
            ref_hits += 1
        if db.query(ReviewLog.id).filter(ReviewLog.item_type == kind, ReviewLog.item_id.in_(ids)).first():
            ref_hits += 1
        if db.query(QuizRecord.id).filter(QuizRecord.question_id.in_(ids), QuizRecord.quiz_type.in_(quiz_types)).first():
            ref_hits += 1

    stats["referenced_items"] = ref_hits
    if stats["learn_sessions"] > 0 or stats["learn_drafts"] > 0 or ref_hits > 0:
        return (
            False,
            "该日期课程已有学员学习、收藏或测验记录，为保护学习数据不支持整日替换主题",
            stats,
        )
    return True, None, stats


def apply_revision(db: Session, revision: ContentRevision, now: datetime) -> None:
    data = ContentImport.model_validate_json(revision.payload_json)
    diff = normalize_difficulty(getattr(revision, "difficulty", None) or getattr(data, "difficulty", None))
    cefr = (getattr(revision, "cefr_level", None) or getattr(data, "cefr_level", None) or "").strip() or cefr_for_difficulty(diff)
    content = db.query(DailyContent).filter_by(date=data.date, difficulty=diff).with_for_update().first()
    if content_hash(db, data.date, diff) != revision.base_hash:
        raise HTTPException(409, "原内容已变更，请重新生成或整理草稿后审核")
    if not content:
        content = DailyContent(
            date=data.date, theme_zh=data.theme_zh, theme_en=data.theme_en,
            category=data.category, category_zh=data.category_zh,
            difficulty=diff, cefr_level=cefr,
        )
        db.add(content)
        db.flush()
    theme_changed = (content.theme_zh, content.theme_en, content.category) != (
        data.theme_zh, data.theme_en, data.category,
    )
    for name in ("theme_zh", "theme_en", "category", "category_zh", "introduction", "practice_tips"):
        setattr(content, name, getattr(data, name))
    content.difficulty = diff
    content.cefr_level = cefr
    if revision.image_path:
        content.image_path = revision.image_path
    elif theme_changed:
        content.image_path = None
    if not content.image_path:
        sibling = (
            db.query(DailyContent)
            .filter(
                DailyContent.date == data.date,
                DailyContent.theme_zh == data.theme_zh,
                DailyContent.theme_en == data.theme_en,
                DailyContent.category == data.category,
                DailyContent.image_path.isnot(None),
            )
            .first()
        )
        if sibling and sibling.image_path:
            content.image_path = sibling.image_path
    content.status = "published"
    for kind, model, incoming, text_field in (
        ("phrase", Phrase, data.phrases, "phrase"), ("word", Word, data.words, "word"),
    ):
        old = db.query(model).filter_by(content_id=content.id).all()
        unused = list(old)
        for index, item in enumerate(incoming):
            key = getattr(item, text_field).strip().lower()
            row = next((r for r in unused if getattr(r, text_field).strip().lower() == key), None)
            if row is not None:
                unused.remove(row)
            else:
                row = model(content_id=content.id)
                db.add(row)
            fields = item.model_dump()
            if kind == "phrase":
                examples = fields.pop("examples")
                for i in range(3):
                    fields[f"example_{i + 1}"] = examples[i]["en"] if i < len(examples) else None
                    fields[f"example_{i + 1}_cn"] = examples[i]["cn"] if i < len(examples) else None
            else:
                fields["context_meanings"] = json.dumps(fields["context_meanings"], ensure_ascii=False)
            for name, value in fields.items():
                setattr(row, name, value)
            row.sort_order = index
        for row in unused:
            if _referenced(db, row, kind):
                raise HTTPException(409, "替换将删除已有学习或收藏记录对应的词条，请保留这些词条后重新审核")
            db.delete(row)
    db.flush()
    revision.status = "released"
    revision.content_id = content.id
    revision.released_at = now
    revision.scheduled_date = None


def review_revision(db: Session, revision_id: str, action: str, reason="") -> dict:
    # Lock the revision before touching its associated lesson.
    revision = db.query(ContentRevision).filter_by(id=revision_id).with_for_update().first()
    if not revision:
        raise HTTPException(404, "草稿不存在")
    if action == "publish" and revision.status in ("approved", "released"):
        return revision_outputs(db, [revision])[0]
    if revision.status != "pending" and not (action == "reject" and revision.status == "approved"):
        raise HTTPException(409, "该草稿已审核，请刷新后查看")
    now = datetime.now(timezone.utc)
    diff = normalize_difficulty(getattr(revision, "difficulty", None))
    if action == "reject":
        if not reason.strip():
            raise HTTPException(422, "请填写驳回原因")
        revision.status = "rejected"
        revision.scheduled_date = None
        revision.rejection_reason = reason.strip()[:1000]
    else:
        if content_hash(db, revision.target_date, diff) != revision.base_hash:
            raise HTTPException(409, "原内容已变更，请重新整理草稿后审核")
        revision.scheduled_date = revision.target_date
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "该日期该难度已有待发布版本，请先处理该版本")
        revision.status = "approved"
        if release_time(revision.target_date) <= now:
            apply_revision(db, revision, now)
    revision.reviewed_at = now
    db.commit()
    invalidate_publication_cache(db.get_bind())
    return revision_outputs(db, [revision])[0]


def release_due_content(db: Session, now=None):
    now = now or datetime.now(timezone.utc)
    cutoff = visible_before(now)
    cache_key = (id(db.get_bind()), str(cutoff))
    use_cache = not os.environ.get("PYTEST_CURRENT_TEST")
    if use_cache:
        with _no_due_cache_lock:
            cached_at = _no_due_cache.get(cache_key)
        if cached_at is not None and (py_time.monotonic() - cached_at) < _NO_DUE_CACHE_TTL:
            return

    has_due = (
        db.query(ContentRevision.id)
        .filter(ContentRevision.status == "approved", ContentRevision.target_date <= cutoff)
        .first()
    )
    if not has_due:
        if use_cache:
            with _no_due_cache_lock:
                _no_due_cache[cache_key] = py_time.monotonic()
        return

    revisions = db.query(ContentRevision).filter(
        ContentRevision.status == "approved", ContentRevision.target_date <= cutoff,
    ).order_by(ContentRevision.created_at).with_for_update().all()
    for revision in revisions:
        try:
            with db.begin_nested():
                apply_revision(db, revision, now)
        except HTTPException as exc:
            # A stale or unsafe replacement must preserve the live version.
            revision.status = "rejected"
            revision.scheduled_date = None
            revision.rejection_reason = str(exc.detail)
    if revisions:
        db.commit()
        invalidate_publication_cache(db.get_bind())
        _prewarm_released_distractors(db, revisions)
        _prewarm_released_tts(revisions)
    elif use_cache:
        with _no_due_cache_lock:
            _no_due_cache[cache_key] = py_time.monotonic()


def _prewarm_released_distractors(db: Session, revisions: list[ContentRevision]) -> None:
    """开放兜底：发布时的干扰项预热失败或替换稿新条目未预热时，这里补跑。

    覆盖率完整的课直接跳过，不重复调用付费 AI；未配置文本模型 Key 时
    预热无意义，直接返回（也让本地/测试环境零副作用）。惰性导入避免与
    gen_jobs（导入本模块）形成导入环。
    """
    from app.utils.provider import resolve_provider

    if not resolve_provider(db).api_key:
        return
    from app.utils import gen_jobs
    from app.routers.quiz import distractor_coverage

    for revision in revisions:
        if revision.status != "released" or not revision.content_id:
            continue
        try:
            ready, total = distractor_coverage(db, revision.content_id)
        except Exception:  # noqa: BLE001 — 兜底路径失败不影响开放本身
            continue
        if total and ready < total:
            gen_jobs.start_distractor_prewarm_job(revision.content_id, revision.target_date)


def _prewarm_released_tts(revisions: list[ContentRevision]) -> None:
    """开放兜底：仅当 TTS_PREWARM_ON_PUBLISH 开启时异步预热固定课程音频。"""
    from app.utils import tts_prewarm

    for revision in revisions:
        if revision.status != "released" or not revision.content_id:
            continue
        try:
            tts_prewarm.start_tts_prewarm_job(revision.content_id)
        except Exception:  # noqa: BLE001 — 兜底路径失败不影响开放本身
            continue


def prepare_public_content(db: Session = Depends(get_db)):
    release_due_content(db)


def bootstrap_publication(db: Session):
    """One-time, fail-closed adoption of legacy future lessons."""
    from app.utils.provider import get_setting, set_setting
    key = "publication.legacy_migrated.v1"
    if get_setting(db, key):
        return
    for content in db.query(DailyContent).filter(DailyContent.status.in_(PUBLIC_STATUSES)).all():
        if content.date <= visible_before():
            content.status = "published"
        else:
            data = ContentImport.model_validate(content_payload(content))
            # Preserve legacy listing behavior; older detail APIs still need a
            # compatibility patch before any backend rollback is safe.
            content.status = "hidden"
            db.flush()
            revision = stage_content(db, data)
            revision.content_id = content.id
    set_setting(db, key, "1")
    db.commit()
