"""Admin API for reviewed speaking categories and question candidates."""
from datetime import datetime, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.categories import CATEGORY_LABELS, CATEGORY_ORDER, SPEAKING_CATEGORY_DESCRIPTIONS
from app.database import get_db
from app.models.speaking import SpeakingGenerationJob, SpeakingPrompt, SpeakingScene
from app.routers.admin import verify_admin
from app.schemas.admin_speaking import (
    SpeakingBatchReviewRequest,
    SpeakingGenerateRequest,
    SpeakingQuestionUpdate,
    SpeakingRejectRequest,
)
from app.utils.provider import resolve_provider
from app.utils.speaking_gen_jobs import get_job, start_generation_job
from app.utils.speaking_text import (
    QUESTION_STATUSES,
    REQUIRED_QUESTIONS,
    normalize_chinese,
)


router = APIRouter()


def _safe_error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code, "message": message})


def _iso(value: Optional[datetime]) -> Optional[str]:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


def _category_query(db: Session, key: str) -> SpeakingScene:
    scene = db.query(SpeakingScene).filter(SpeakingScene.slug == key).first()
    if scene is None or key not in CATEGORY_LABELS:
        raise _safe_error(404, "category_not_found", "口语分类不存在")
    return scene


def _question_query(db: Session):
    return db.query(SpeakingPrompt, SpeakingScene).join(
        SpeakingScene,
        SpeakingScene.id == SpeakingPrompt.scene_id,
    )


def _question_item(prompt: SpeakingPrompt, scene: SpeakingScene) -> dict:
    return {
        "id": prompt.id,
        "category": {
            "id": scene.id,
            "key": scene.slug,
            "title": scene.title,
        },
        "sequence": prompt.sequence,
        "chinese_text": prompt.chinese_text,
        "communicative_intent": prompt.communicative_intent,
        "reference_answers": list(prompt.reference_answers_json or []),
        "key_language": list(prompt.key_language_json or []),
        "difficulty": prompt.difficulty,
        "subscene_tags": list(prompt.subscene_tags_json or []),
        "register": prompt.register,
        "status": prompt.status,
        "source": prompt.source,
        "source_job_id": prompt.source_job_id,
        "version": prompt.version,
        "rejection_reason": prompt.rejection_reason,
        "reviewed_at": _iso(prompt.reviewed_at),
        "published_at": _iso(prompt.published_at),
        "created_at": _iso(prompt.created_at),
        "updated_at": _iso(prompt.updated_at),
    }


def _normalize_update(payload: SpeakingQuestionUpdate) -> dict:
    return {
        "chinese_text": payload.chinese_text.strip(),
        "communicative_intent": payload.communicative_intent.strip(),
        "reference_answers_json": payload.reference_answers,
        "key_language_json": payload.key_language,
        "difficulty": payload.difficulty,
        "subscene_tags_json": payload.subscene_tags,
        "register": payload.register,
        "normalized_chinese": normalize_chinese(payload.chinese_text),
    }


def _ensure_unique_text(
    db: Session,
    *,
    category_id: int,
    normalized: str,
    exclude_id: Optional[int] = None,
) -> None:
    query = db.query(SpeakingPrompt.id).filter(
        SpeakingPrompt.scene_id == category_id,
        SpeakingPrompt.normalized_chinese == normalized,
    )
    if exclude_id is not None:
        query = query.filter(SpeakingPrompt.id != exclude_id)
    if query.first() is not None:
        raise _safe_error(409, "duplicate_question", "这个分类里已经有一道相同的中文题")


def _get_question(db: Session, question_id: int) -> tuple[SpeakingPrompt, SpeakingScene]:
    row = _question_query(db).filter(SpeakingPrompt.id == question_id).first()
    if row is None:
        raise HTTPException(status_code=404, detail="question not found")
    return row


def _bump_category_version(scene: SpeakingScene) -> None:
    scene.version = int(scene.version or 0) + 1
    scene.updated_at = datetime.now(timezone.utc)


@router.get("/speaking/categories")
def speaking_categories(
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    scenes = {
        scene.slug: scene
        for scene in db.query(SpeakingScene).filter(
            SpeakingScene.slug.in_(CATEGORY_LABELS),
        ).all()
    }
    scene_ids = [scene.id for scene in scenes.values()]
    counts_by_scene: dict[int, dict[str, int]] = {}
    if scene_ids:
        for scene_id, status, cnt in (
            db.query(SpeakingPrompt.scene_id, SpeakingPrompt.status, func.count(SpeakingPrompt.id))
            .filter(SpeakingPrompt.scene_id.in_(scene_ids))
            .group_by(SpeakingPrompt.scene_id, SpeakingPrompt.status)
            .all()
        ):
            counts_by_scene.setdefault(scene_id, {})[status] = cnt

    items = []
    for key in sorted(CATEGORY_LABELS, key=lambda item: CATEGORY_ORDER[item]):
        scene = scenes.get(key)
        counts = counts_by_scene.get(scene.id, {}) if scene is not None else {}
        published = counts.get("published", 0)
        items.append({
            "id": scene.id if scene is not None else None,
            "key": key,
            "title": scene.title if scene is not None else CATEGORY_LABELS[key],
            "description": (
                scene.description if scene is not None
                else SPEAKING_CATEGORY_DESCRIPTIONS[key]
            ),
            "version": scene.version if scene is not None else 0,
            "enabled": bool(scene.enabled) if scene is not None else False,
            "pending_count": counts.get("pending", 0),
            "published_count": published,
            "rejected_count": counts.get("rejected", 0),
            "disabled_count": counts.get("disabled", 0),
            "legacy_count": counts.get("legacy", 0),
            "required_count": REQUIRED_QUESTIONS,
            "ready": published >= REQUIRED_QUESTIONS,
        })
    return {"categories": items}


@router.get("/speaking/questions")
def speaking_questions(
    category: Optional[str] = Query(default=None, max_length=40),
    status: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1),
    size: int = Query(default=10, ge=1, le=50),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    if category and category not in CATEGORY_LABELS:
        raise _safe_error(404, "category_not_found", "口语分类不存在")
    if status and status not in QUESTION_STATUSES:
        raise _safe_error(422, "invalid_status", "题目状态无效")

    query = _question_query(db)
    if category:
        query = query.filter(SpeakingScene.slug == category)
    if status:
        query = query.filter(SpeakingPrompt.status == status)
    if q and q.strip():
        escaped = (
            q.strip()
            .replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
        )
        pattern = f"%{escaped}%"
        query = query.filter(or_(
            SpeakingPrompt.chinese_text.ilike(pattern, escape="\\"),
            SpeakingPrompt.communicative_intent.ilike(pattern, escape="\\"),
        ))

    query = query.order_by(
        SpeakingPrompt.updated_at.desc(),
        SpeakingPrompt.id.desc(),
    )
    total = query.count()
    pages = max(1, (total + size - 1) // size)
    page = min(page, pages)
    rows = query.offset((page - 1) * size).limit(size).all()
    return {
        "items": [_question_item(prompt, scene) for prompt, scene in rows],
        "total": total,
        "page": page,
        "pages": pages,
        "size": size,
    }


@router.put("/speaking/questions/{question_id}")
def update_speaking_question(
    question_id: int,
    payload: SpeakingQuestionUpdate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    prompt, scene = _get_question(db, question_id)
    if prompt.status in {"legacy", "disabled"}:
        raise _safe_error(409, "question_not_editable", "这个状态的题目不能编辑")
    values = _normalize_update(payload)
    _ensure_unique_text(
        db,
        category_id=prompt.scene_id,
        normalized=values["normalized_chinese"],
        exclude_id=prompt.id,
    )

    was_published = prompt.status == "published"
    for key, value in values.items():
        setattr(prompt, key, value)
    if prompt.status in {"published", "rejected"}:
        prompt.status = "pending"
        prompt.reviewed_at = None
        prompt.rejection_reason = None
    prompt.version = int(prompt.version or 0) + 1
    prompt.updated_at = datetime.now(timezone.utc)
    if was_published:
        _bump_category_version(scene)
    db.commit()
    db.refresh(prompt)
    return _question_item(prompt, scene)


@router.post("/speaking/questions/{question_id}/publish")
def publish_speaking_question(
    question_id: int,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    prompt, scene = _get_question(db, question_id)
    if prompt.status != "pending":
        raise _safe_error(409, "invalid_question_status", "只有待审核题目可以发布")
    now = datetime.now(timezone.utc)
    prompt.status = "published"
    prompt.reviewed_at = now
    prompt.published_at = now
    prompt.rejection_reason = None
    prompt.updated_at = now
    _bump_category_version(scene)
    db.commit()
    db.refresh(prompt)
    return _question_item(prompt, scene)


@router.post("/speaking/questions/batch-review")
def batch_review_speaking_questions(
    payload: SpeakingBatchReviewRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    rows = _question_query(db).filter(
        SpeakingPrompt.id.in_(payload.ids),
    ).with_for_update().all()
    found = {prompt.id for prompt, _scene in rows}
    missing = [question_id for question_id in payload.ids if question_id not in found]
    if missing:
        raise _safe_error(
            404,
            "question_not_found",
            f"题目不存在：{', '.join(str(item) for item in missing)}",
        )
    invalid = [
        prompt.id for prompt, _scene in rows
        if prompt.status != "pending"
    ]
    if invalid:
        raise _safe_error(
            409,
            "invalid_question_status",
            f"只有待审核题目可以批量处理：{', '.join(str(item) for item in invalid)}",
        )

    now = datetime.now(timezone.utc)
    scenes = {scene.id: scene for _prompt, scene in rows}
    for prompt, _scene in rows:
        prompt.reviewed_at = now
        prompt.updated_at = now
        if payload.action == "publish":
            prompt.status = "published"
            prompt.published_at = now
            prompt.rejection_reason = None
        else:
            prompt.status = "rejected"
            prompt.rejection_reason = (payload.reason or "").strip()
    if payload.action == "publish":
        for scene in scenes.values():
            _bump_category_version(scene)
    db.commit()
    return {
        "action": payload.action,
        "updated_count": len(rows),
        "question_ids": payload.ids,
    }


@router.post("/speaking/questions/{question_id}/reject")
def reject_speaking_question(
    question_id: int,
    payload: SpeakingRejectRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    prompt, scene = _get_question(db, question_id)
    if prompt.status != "pending":
        raise _safe_error(409, "invalid_question_status", "只有待审核题目可以驳回")
    now = datetime.now(timezone.utc)
    prompt.status = "rejected"
    prompt.reviewed_at = now
    prompt.rejection_reason = payload.reason.strip()
    prompt.updated_at = now
    db.commit()
    db.refresh(prompt)
    return _question_item(prompt, scene)


@router.post("/speaking/questions/{question_id}/disable")
def disable_speaking_question(
    question_id: int,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    prompt, scene = _get_question(db, question_id)
    if prompt.status == "legacy":
        raise _safe_error(409, "question_not_editable", "历史题目不能停用")
    if prompt.status == "disabled":
        return _question_item(prompt, scene)
    was_published = prompt.status == "published"
    prompt.status = "disabled"
    prompt.reviewed_at = datetime.now(timezone.utc)
    prompt.updated_at = datetime.now(timezone.utc)
    if was_published:
        _bump_category_version(scene)
    db.commit()
    db.refresh(prompt)
    return _question_item(prompt, scene)


@router.post("/speaking/categories/{key}/generate")
def generate_speaking_questions(
    key: str,
    payload: SpeakingGenerateRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    scene = _category_query(db, key)
    if not resolve_provider(db).api_key:
        raise _safe_error(503, "text_llm_unavailable", "文本 LLM 暂不可用")
    try:
        job = start_generation_job(
            scene.id,
            payload.focus or "",
            db=db,
        )
    except ValueError as exc:
        raise _safe_error(404, "category_not_found", "口语分类不存在") from exc
    return {"job": job}


@router.get("/speaking/generate/jobs/{job_id}")
def speaking_generation_job(
    job_id: str,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    job = get_job(job_id, db)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")
    return job


@router.post("/speaking/generate/jobs/{job_id}/retry")
def retry_speaking_generation_job(
    job_id: str,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    previous = get_job(job_id, db)
    if previous is None:
        raise HTTPException(status_code=404, detail="job not found")
    if previous.get("status") != "failed":
        raise _safe_error(409, "job_not_retryable", "只有失败的补题任务可以重试")
    if not resolve_provider(db).api_key:
        raise _safe_error(503, "text_llm_unavailable", "文本 LLM 暂不可用")
    category_id = previous.get("category_id")
    if not isinstance(category_id, int):
        raise _safe_error(409, "job_not_retryable", "补题任务缺少分类信息")
    try:
        job = start_generation_job(
            category_id,
            previous.get("focus") or "",
            retry_of=job_id,
            db=db,
        )
    except ValueError as exc:
        raise _safe_error(404, "category_not_found", "口语分类不存在") from exc
    return {"job": job}
