"""Admin API - content import, AI provider config, content CRUD, distractor cache."""
import json
import hashlib
import hmac
import logging
import math
import re
import secrets
import uuid
from typing import Literal, Optional
from datetime import date, datetime, timedelta, timezone
from app.utils.activity import shanghai_today, utc_iso
from fastapi import Response, APIRouter, Depends, File, HTTPException, Header, Query, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from sqlalchemy import and_, case, cast, func, or_, select, String, text
from app.database import get_db
from app.models.daily import DailyContent
from app.models.distractor_cache import DistractorCache
from app.models.phrase import Phrase
from app.models.word import Word
from app.models.content_revision import ContentRevision, ContentRevisionAudit, GenerationJob
from app.models.ai_provider import AIProvider
from app.models.quota import RedeemCode
from app.utils.content_audit import (
    _resolve_day_tiers,
    apply_revision_audit,
    build_audit_queue,
    build_day_audit_batch,
    get_day_audit_preview,
    revert_revision_audit,
)
from app.utils.content_gen import DYNAMIC_THEME_PLACEHOLDERS, resolve_content_provider
from app.utils.publication import (
    consolidate_duplicate_active_revisions,
    content_payload,
    content_publication_metadata,
    day_theme_replace_guard,
    public_filters,
    publication_state_expression,
    release_due_content,
    review_revision,
    revision_outputs,
    stage_content,
    supersede_sibling_active_revisions,
    visible_before,
)
from app.utils.rotation import EPOCH, rotation_for
from app.schemas.admin import (
    AITestRequest, AITestResult, AIConfigOut, AIConfigUpdate, AIImageConfigOut, AIImageTestRequest,
    AIProviderCreate, AIProviderModelsRequest, AIProviderModelsResult, AIProviderOut,
    AIProviderTestRequest, AIProviderUpdate,
    AutofillUpdate, DayAIAuditRequest, DayApplyRequest,
    DistractorUpdate, DayMetaUpdate, GenerateDayResult, PhraseCreate, PhraseUpdate, PromptModelBindingOut, PromptOut,
    SceneModelBindingOut, SceneRouteOut,
    WordCreate, WordUpdate,
    AdminAccountDeletionItem, AdminAccountDeletionListResponse, AdminAccountDeletionSummary,
    AdminActivityBreakdown, AdminDailyMetricPoint, AdminQuotaBuckets, AdminRetentionCohortRow,
    AdminStreakBreakdown, AdminSurveySummary, AdminUserList, AdminUserNotificationItem,
    AdminUserOut, AdminUserReminderPrefs, AdminUsersAnalyticsResponse, AdminUsersDashboard,
    AdminUsersNewSummary, AdminVersionHealth,
    AdminQuotaAdjustRequest, AdminQuotaAdjustResponse, RevisionAuditSubmitRequest,
)
from app.schemas.daily import ContentImport, ContentImportBatch
from app.config import get_settings
from app.utils.conversation_provider import ConversationProvider, MAX_GEMINI_PROMPT_CHARS
from app.utils.provider import (
    ProviderConfig, ProviderError, ImageProviderConfig, SUPPORTED_PROTOCOLS,
    all_provider_secrets, chat_completion, cleanup_provider_references,
    clear_stale_default_prompt_bindings, ensure_enabled_default_provider,
    fetch_provider_models, list_ai_providers, mask_secret, normalize_base_url,
    normalize_models_list, parse_provider_models, prompt_defaults,
    resolve_image_provider, resolve_prompt_binding_info, resolve_provider,
    resolve_scene_binding_info, SCENE_ROUTING_SPECS,
    save_prompt_model_bindings, save_scene_model_bindings, serialize_ai_provider, set_setting,
    API_KEY_KEY, BASE_URL_KEY, MODEL_KEY, TEMPERATURE_KEY,
    IMAGE_API_KEY_KEY, IMAGE_BASE_URL_KEY, IMAGE_ENABLED_KEY, IMAGE_MODEL_KEY,
    IMAGE_PROVIDER_ID_KEY, IMAGE_SIZE_KEY,
)
from app.utils.image_gen import (
    MAX_IMAGE_BYTES, ImageGenerationError, apply_category_cover, sniff_image_type,
    cached_category_cover_info, category_cover_url, generate_image,
    schedule_category_cache_warm, store_image,
)
from app.utils.ai_call_log import ai_call_scene
from app.utils.ai_client import reset_config_cache
from app.utils.oss import OssError
from app.utils import gen_jobs
from app.routers.auth import mask_openid
from app.routers.daily import CATEGORY_LABELS
from app.utils.content_gen import PROMPT_KEY as DAILY_PROMPT_KEY
from app.models.user_exception import UserExceptionLog
from app.schemas.user_exceptions import (
    UserExceptionDetail,
    UserExceptionHealth,
    UserExceptionList,
    UserExceptionOut,
    UserExceptionSummaryContext,
    UserExceptionSummaryGroup,
    UserExceptionSummaryResponse,
)
from app.utils.user_exception_events import sanitize_metadata
from app.utils.user_exceptions import get_collector_health, retention_cutoff
from app.utils.user_identity import admin_user_identity
from app.utils.difficulty import (
    CURRENT_SURVEY_VERSION,
    DIFFICULTIES,
    LEARNING_SCENARIOS,
    cefr_for_difficulty,
    normalize_difficulty,
    parse_learning_scenarios,
)

router = APIRouter()
settings = get_settings()
logger = logging.getLogger("easyspeak.admin")


def verify_admin(api_key: str = Header(..., alias="X-API-Key")) -> str:
    """Verify admin API key."""
    if api_key != settings.ADMIN_API_KEY:
        raise HTTPException(status_code=403, detail="Invalid API key")
    return api_key


def _upsert_content(db: Session, data: ContentImport):
    """Imports are drafts too; publication requires an explicit review action."""
    diff = normalize_difficulty(getattr(data, "difficulty", None))
    revision = stage_content(db, data)
    content = db.query(DailyContent).filter_by(date=data.date, difficulty=diff).first()
    return {
        "status": "pending_review", "content_id": content.id if content else None,
        "revision_id": revision.id, "date": str(data.date),
        "difficulty": diff, "cefr_level": cefr_for_difficulty(diff),
        "category": data.category,
        "phrases": len(data.phrases), "words": len(data.words),
    }


@router.post("/content/import")
def import_content(
    data: ContentImport,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """Import daily content from Hermes cron job. Upserts by date."""
    return _upsert_content(db, data)


@router.post("/content/import-batch")
def import_content_batch(
    payload: ContentImportBatch,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """Batch import pre-generated daily content. Each item upserts by date."""
    if not payload.items:
        raise HTTPException(status_code=400, detail="items cannot be empty")

    results = []
    success = 0
    failed = 0
    for item in payload.items:
        try:
            result = _upsert_content(db, item)
            success += 1
            results.append({
                "date": str(item.date),
                "category": item.category,
                "status": "ok",
                "content_id": result["content_id"],
            })
        except Exception as exc:
            db.rollback()
            failed += 1
            results.append({
                "date": str(item.date),
                "category": item.category,
                "status": "failed",
                "error": str(exc),
            })

    return {
        "status": "ok" if failed == 0 else "partial",
        "batch_id": payload.batch_id,
        "total": len(payload.items),
        "success": success,
        "failed": failed,
        "items": results,
    }


@router.get("/content/inventory")
def content_inventory(
    from_date: date = Query(None, alias="from"),
    days: int = Query(14, ge=1, le=90),
    difficulty: str = Query("intermediate", pattern="^(beginner|intermediate|advanced)$"),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """Check future dated content stock for the requested date range and difficulty."""
    start = from_date or shanghai_today()
    expected_dates = [start + timedelta(days=i) for i in range(days)]
    end = expected_dates[-1]

    contents = (
        db.query(DailyContent)
        .filter(
            DailyContent.date >= start,
            DailyContent.date <= end,
            DailyContent.difficulty == difficulty,
        )
        .order_by(DailyContent.date.asc())
        .all()
    )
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

    by_date = {c.date: c for c in contents}
    drafts = {}
    for revision in db.query(ContentRevision).filter(
        ContentRevision.target_date >= start,
        ContentRevision.target_date <= end,
        ContentRevision.difficulty == difficulty,
        ContentRevision.status.in_(("pending", "approved")),
    ).order_by(ContentRevision.created_at.desc()).all():
        drafts.setdefault(revision.target_date, revision)
    items = []
    missing = []
    for d in expected_dates:
        c = by_date.get(d)
        revision = drafts.get(d)
        if not c and not revision:
            missing.append(str(d))
            items.append({"date": str(d), "difficulty": difficulty, "cefr_level": cefr_for_difficulty(difficulty), "has_content": False})
        elif not c:
            draft = ContentImport.model_validate_json(revision.payload_json)
            items.append({
                "date": str(d), "has_content": False, "has_draft": True,
                "difficulty": difficulty, "cefr_level": cefr_for_difficulty(difficulty),
                "revision_id": revision.id, "status": revision.status,
                "theme_zh": draft.theme_zh, "theme_en": draft.theme_en,
                "category_zh": draft.category_zh,
                "phrases_count": len(draft.phrases), "words_count": len(draft.words),
            })
        else:
            items.append({
                "date": str(d),
                "has_content": True,
                "content_id": c.id,
                "difficulty": normalize_difficulty(getattr(c, "difficulty", None)),
                "cefr_level": getattr(c, "cefr_level", None) or cefr_for_difficulty(difficulty),
                "theme_zh": c.theme_zh,
                "theme_en": c.theme_en,
                "category": c.category,
                "category_zh": c.category_zh,
                "status": getattr(c, "status", "scheduled"),
                "phrases_count": phrase_counts.get(c.id, 0),
                "words_count": word_counts.get(c.id, 0),
            })

    return {
        "from": str(start),
        "to": str(end),
        "days": days,
        "difficulty": difficulty,
        "available_count": len(set(by_date) | set(drafts)),
        "pending_review_count": sum(r.status == "pending" for r in drafts.values()),
        "missing_count": len(missing),
        "missing_dates": missing,
        "items": items,
    }


@router.get("/content/all")
def list_all_content(
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """Admin: list all content (for management)."""
    contents = (
        db.query(DailyContent)
        .order_by(DailyContent.date.desc(), DailyContent.id.desc())
        .all()
    )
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
    return [
        {
            "id": c.id,
            "date": str(c.date),
            "difficulty": normalize_difficulty(getattr(c, "difficulty", None)),
            "cefr_level": getattr(c, "cefr_level", None) or cefr_for_difficulty(getattr(c, "difficulty", None)),
            "theme_zh": c.theme_zh,
            "theme_en": c.theme_en,
            "category": c.category,
            "category_zh": c.category_zh,
            "status": getattr(c, "status", "scheduled"),
            "phrase_count": phrase_counts.get(c.id, 0),
            "word_count": word_counts.get(c.id, 0),
        }
        for c in contents
    ]


@router.get("/content/categories")
def content_categories(_: str = Depends(verify_admin)):
    return [{"key": key, "label": label} for key, label in CATEGORY_LABELS.items()]


_TIER_RANK = {"beginner": 0, "intermediate": 1, "advanced": 2}


def _daily_difficulty_order():
    return case(
        (DailyContent.difficulty == "beginner", 0),
        (DailyContent.difficulty == "intermediate", 1),
        (DailyContent.difficulty == "advanced", 2),
        else_=3,
    )


def _apply_library_filters(
    query,
    *,
    q: str = "",
    category: Optional[str] = None,
    difficulty: Optional[str] = None,
    state: Optional[str] = None,
    publication_state: Optional[str] = None,
    lifecycle=None,
):
    if category:
        query = query.filter(DailyContent.category == category)
    if difficulty:
        query = query.filter(DailyContent.difficulty == difficulty)
    if state:
        visible = and_(*public_filters())
        query = query.filter(visible if state == "public" else ~visible)
    if publication_state and lifecycle is not None:
        query = query.filter(lifecycle == publication_state)
    keyword = (q or "").strip()
    if keyword:
        pattern = "%" + keyword.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        query = query.filter(or_(
            DailyContent.theme_zh.ilike(pattern, escape="\\"),
            DailyContent.theme_en.ilike(pattern, escape="\\"),
            cast(DailyContent.date, String).like(pattern, escape="\\"),
            DailyContent.phrases.any(or_(
                Phrase.phrase.ilike(pattern, escape="\\"), Phrase.meaning.ilike(pattern, escape="\\"),
            )),
            DailyContent.words.any(or_(
                Word.word.ilike(pattern, escape="\\"), Word.meaning.ilike(pattern, escape="\\"),
            )),
        ))
    return query


@router.get("/content/library")
def content_library(
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    q: str = Query("", max_length=200),
    category: str = Query(None),
    difficulty: Optional[str] = Query(None, pattern="^(beginner|intermediate|advanced)$"),
    state: str = Query(None, pattern="^(public|hidden)$"),
    publication_state: str = Query(None, pattern="^(pending|approved|published|rejected|hidden)$"),
    db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    release_due_content(db)
    lifecycle = publication_state_expression()
    query = _apply_library_filters(
        db.query(DailyContent),
        q=q,
        category=category,
        difficulty=difficulty,
        state=state,
        publication_state=publication_state,
        lifecycle=lifecycle,
    )
    total = query.count()
    pages = max(1, (total + size - 1) // size)
    page = min(page, pages)
    phrase_count = db.query(func.count(Phrase.id)).filter(Phrase.content_id == DailyContent.id).correlate(DailyContent).scalar_subquery()
    word_count = db.query(func.count(Word.id)).filter(Word.content_id == DailyContent.id).correlate(DailyContent).scalar_subquery()
    rows = query.add_columns(phrase_count, word_count, lifecycle).order_by(
        DailyContent.date.desc(), DailyContent.id.desc(),
    ).offset((page - 1) * size).limit(size).all()
    cutoff = visible_before()
    metadata = content_publication_metadata(db, [(content, lifecycle_state) for content, _, _, lifecycle_state in rows])
    return {
        "items": [{
            "id": content.id, "date": str(content.date), "theme_zh": content.theme_zh,
            "theme_en": content.theme_en, "category": content.category,
            "category_zh": CATEGORY_LABELS.get(content.category, content.category_zh),
            "difficulty": normalize_difficulty(getattr(content, "difficulty", None)),
            "cefr_level": getattr(content, "cefr_level", None) or cefr_for_difficulty(getattr(content, "difficulty", None)),
            "state": "public" if content.status in ("published", "scheduled") and content.date <= cutoff else "hidden",
            "phrase_count": phrases, "word_count": words,
            **metadata[content.id],
        } for content, phrases, words, _ in rows],
        "total": total, "page": page, "size": size, "pages": pages,
    }


@router.get("/content/library/days")
def content_library_days(
    page: int = Query(1, ge=1),
    size: int = Query(10, ge=1, le=50),
    q: str = Query("", max_length=200),
    category: str = Query(None),
    difficulty: Optional[str] = Query(None, pattern="^(beginner|intermediate|advanced)$"),
    state: str = Query(None, pattern="^(public|hidden)$"),
    publication_state: str = Query(None, pattern="^(pending|approved|published|rejected|hidden)$"),
    db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    release_due_content(db)
    lifecycle = publication_state_expression()
    filtered_query = _apply_library_filters(
        db.query(DailyContent),
        q=q,
        category=category,
        difficulty=difficulty,
        state=state,
        publication_state=publication_state,
        lifecycle=lifecycle,
    )
    total_items = filtered_query.count()
    distinct_dates_subq = filtered_query.with_entities(DailyContent.date).distinct().subquery()
    total_days = db.query(func.count()).select_from(distinct_dates_subq).scalar() or 0
    pages = max(1, (total_days + size - 1) // size)
    page = min(page, pages)
    page_dates = [
        row[0]
        for row in db.query(distinct_dates_subq.c.date)
        .order_by(distinct_dates_subq.c.date.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    ]
    if not page_dates:
        return {
            "items": [],
            "total": 0,
            "total_items": 0,
            "page": 1,
            "size": size,
            "pages": 1,
        }

    matched_ids = (
        {
            row[0]
            for row in filtered_query.filter(DailyContent.date.in_(page_dates))
            .with_entities(DailyContent.id)
            .all()
        }
        if q.strip()
        else None
    )

    structural_query = _apply_library_filters(
        db.query(DailyContent),
        category=category,
        difficulty=difficulty,
        state=state,
        publication_state=publication_state,
        lifecycle=lifecycle,
    ).filter(DailyContent.date.in_(page_dates))

    rows = (
        structural_query.add_columns(lifecycle)
        .order_by(
            DailyContent.date.desc(),
            _daily_difficulty_order().asc(),
            DailyContent.id.desc(),
        )
        .all()
    )
    contents = [content for content, _ in rows]
    content_ids = [content.id for content in contents]

    phrases_by_cid: dict[int, list[dict]] = {}
    words_by_cid: dict[int, list[dict]] = {}
    if content_ids:
        for cid, phrase_text, meaning in (
            db.query(Phrase.content_id, Phrase.phrase, Phrase.meaning)
            .filter(Phrase.content_id.in_(content_ids))
            .order_by(Phrase.sort_order.asc(), Phrase.id.asc())
            .all()
        ):
            phrases_by_cid.setdefault(cid, []).append({
                "phrase": phrase_text or "",
                "meaning": meaning or "",
            })
        for cid, word_text, pos, meaning in (
            db.query(Word.content_id, Word.word, Word.part_of_speech, Word.meaning)
            .filter(Word.content_id.in_(content_ids))
            .order_by(Word.sort_order.asc(), Word.id.asc())
            .all()
        ):
            words_by_cid.setdefault(cid, []).append({
                "word": word_text or "",
                "part_of_speech": pos or "",
                "meaning": meaning or "",
            })

    cutoff = visible_before()
    metadata = content_publication_metadata(db, rows)
    grouped: dict[str, list[DailyContent]] = {}
    for content in contents:
        grouped.setdefault(str(content.date), []).append(content)

    day_items = []
    for target_date in page_dates:
        date_str = str(target_date)
        day_contents = grouped.get(date_str, [])
        if not day_contents:
            continue
        lead = next(
            (c for c in day_contents if normalize_difficulty(getattr(c, "difficulty", None)) == "intermediate"),
            day_contents[0],
        )
        custom_image = next((c.image_url for c in day_contents if c.image_url), None)
        lead_category = lead.category or ""
        tiers = []
        total_phrases = 0
        total_words = 0
        for content in day_contents:
            diff = normalize_difficulty(getattr(content, "difficulty", None))
            cefr = getattr(content, "cefr_level", None) or cefr_for_difficulty(diff)
            p_list = phrases_by_cid.get(content.id, [])
            w_list = words_by_cid.get(content.id, [])
            total_phrases += len(p_list)
            total_words += len(w_list)
            tiers.append({
                "id": content.id,
                "difficulty": diff,
                "cefr_level": cefr,
                "theme_zh": content.theme_zh,
                "theme_en": content.theme_en,
                "introduction": content.introduction or "",
                "state": "public" if content.status in ("published", "scheduled") and content.date <= cutoff else "hidden",
                "phrase_count": len(p_list),
                "word_count": len(w_list),
                "matched": matched_ids is None or content.id in matched_ids,
                "phrases_preview": p_list,
                "words_preview": w_list,
                **metadata[content.id],
            })
        day_items.append({
            "date": date_str,
            "theme_zh": lead.theme_zh,
            "theme_en": lead.theme_en,
            "category": lead_category,
            "category_zh": CATEGORY_LABELS.get(lead_category, lead.category_zh),
            "introduction": lead.introduction or "",
            "image_url": custom_image,
            "effective_image_url": custom_image or category_cover_url(lead_category),
            "tier_count": len(tiers),
            "total_phrases": total_phrases,
            "total_words": total_words,
            "tiers": tiers,
        })

    return {
        "items": day_items,
        "total": total_days,
        "total_items": total_items,
        "page": page,
        "size": size,
        "pages": pages,
    }


# ==================== AI 配置 / 测试连接 ====================

@router.get("/ai/config", response_model=AIConfigOut)
def get_ai_config(
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """当前生效的供应商配置（key 打码）+ 可编辑提示词。"""
    from app.models.app_setting import AppSetting

    cfg = resolve_provider(db)
    img = resolve_image_provider(db)
    defaults = prompt_defaults()
    stored_map = {
        row.key: (row.value or "").strip()
        for row in db.query(AppSetting).filter(AppSetting.key.in_(list(defaults.keys()))).all()
    }
    prompts = []
    for key, default in defaults.items():
        stored = stored_map.get(key, "")
        binding = resolve_prompt_binding_info(db, key)
        prompts.append(PromptOut(
            key=key,
            value=stored or default,
            default=default,
            is_default=not stored,
            model_binding=PromptModelBindingOut(**binding) if binding else None,
        ))
    providers = [AIProviderOut(**serialize_ai_provider(row)) for row in list_ai_providers(db)]
    scene_routes = []
    for spec in SCENE_ROUTING_SPECS:
        s_binding = resolve_scene_binding_info(db, spec["scene_key"])
        scene_routes.append(SceneRouteOut(
            scene_key=spec["scene_key"],
            label=spec["label"],
            group=spec["group"],
            recommended_fast=spec["recommended_fast"],
            description=spec["description"],
            binding=SceneModelBindingOut(**s_binding) if s_binding else None,
        ))
    default_provider = next((p for p in providers if p.is_default and p.enabled), None)
    default_provider_id = default_provider.id if default_provider else None
    default_provider_name = default_provider.name if default_provider else (cfg.provider_name or "")
    return AIConfigOut(
        base_url=cfg.base_url,
        model=cfg.model,
        temperature=cfg.temperature,
        api_key_set=bool(cfg.api_key),
        api_key_preview=mask_secret(cfg.api_key),
        sources=cfg.sources,
        prompts=prompts,
        image=AIImageConfigOut(
            base_url=img.base_url,
            model=img.model,
            size=img.size,
            api_key_set=bool(img.api_key),
            api_key_preview=mask_secret(img.api_key),
            enabled=img.enabled,
            sources=img.sources,
            provider_id=img.provider_id,
            provider_name=img.provider_name,
            protocol=img.protocol,
        ),
        providers=providers,
        scene_routes=scene_routes,
        default_provider_id=default_provider_id,
        default_provider_name=default_provider_name,
    )


@router.put("/ai/config", response_model=AIConfigOut)
def update_ai_config(
    payload: AIConfigUpdate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """保存供应商配置 / 提示词。空串表示清除覆盖、回退 env / 默认（图像项回退继承文本模型）。"""
    if payload.text_provider_id is not None:
        clean_pid = payload.text_provider_id.strip()
        if clean_pid:
            text_row = db.get(AIProvider, clean_pid)
            if text_row is None:
                raise HTTPException(status_code=400, detail="未知文本模型供应商 ID")
            if not text_row.enabled:
                raise HTTPException(status_code=400, detail=f"模型供应商「{text_row.name}」已停用，请先开启后再选择")
            db.query(AIProvider).filter(AIProvider.id != text_row.id).update({"is_default": False})
            text_row.is_default = True
            existing_models = parse_provider_models(text_row.models_json)
            next_model = payload.text_model if payload.text_model is not None else payload.model
            if next_model is not None and next_model.strip():
                models, default_model = normalize_models_list(existing_models, next_model.strip())
                text_row.models_json = json.dumps(models, ensure_ascii=False)
                text_row.default_model = default_model
            else:
                models = existing_models
                default_model = (text_row.default_model or "").strip() or (models[0] if models else "")
            if payload.temperature is not None:
                text_row.temperature = payload.temperature
            text_row.updated_at = datetime.now(timezone.utc)
            clear_stale_default_prompt_bindings(db, models, default_model)
        else:
            if payload.base_url is not None:
                set_setting(db, BASE_URL_KEY, normalize_base_url(payload.base_url))
            if payload.api_key is not None:
                set_setting(db, API_KEY_KEY, payload.api_key.strip())
            if payload.model is not None:
                set_setting(db, MODEL_KEY, payload.model.strip())
            if payload.temperature is not None:
                set_setting(db, TEMPERATURE_KEY, str(payload.temperature))
    else:
        if payload.base_url is not None:
            set_setting(db, BASE_URL_KEY, normalize_base_url(payload.base_url))
        if payload.api_key is not None:
            set_setting(db, API_KEY_KEY, payload.api_key.strip())
        if payload.model is not None:
            set_setting(db, MODEL_KEY, payload.model.strip())
        if payload.temperature is not None:
            set_setting(db, TEMPERATURE_KEY, str(payload.temperature))

    if payload.image_provider_id is not None:
        clean_img_pid = payload.image_provider_id.strip()
        if clean_img_pid:
            img_row = db.get(AIProvider, clean_img_pid)
            if img_row is None:
                raise HTTPException(status_code=400, detail="未知生图模型供应商 ID")
            if not img_row.enabled:
                raise HTTPException(status_code=400, detail=f"生图供应商「{img_row.name}」已停用，请先开启后再选择")
            set_setting(db, IMAGE_PROVIDER_ID_KEY, clean_img_pid)
            if payload.image_base_url is None:
                set_setting(db, IMAGE_BASE_URL_KEY, None)
            if payload.image_api_key is None:
                set_setting(db, IMAGE_API_KEY_KEY, None)
        else:
            set_setting(db, IMAGE_PROVIDER_ID_KEY, None)
            if payload.image_base_url is None:
                set_setting(db, IMAGE_BASE_URL_KEY, None)
            if payload.image_api_key is None:
                set_setting(db, IMAGE_API_KEY_KEY, None)

    if payload.image_base_url is not None:
        set_setting(db, IMAGE_BASE_URL_KEY, normalize_base_url(payload.image_base_url))
    if payload.image_api_key is not None:
        set_setting(db, IMAGE_API_KEY_KEY, payload.image_api_key.strip())
    if payload.image_model is not None:
        set_setting(db, IMAGE_MODEL_KEY, payload.image_model.strip())
    if payload.image_size is not None:
        set_setting(db, IMAGE_SIZE_KEY, payload.image_size.strip())
    if payload.image_enabled is not None:
        set_setting(db, IMAGE_ENABLED_KEY, "true" if payload.image_enabled else "false")
    if payload.prompts is not None:
        known = prompt_defaults()
        for key, value in payload.prompts.items():
            if key not in known:
                raise HTTPException(status_code=400, detail=f"未知提示词 key：{key}")
            set_setting(db, key, value)
    if payload.prompt_models is not None:
        updates = {
            key: (binding.model_dump() if binding is not None else None)
            for key, binding in payload.prompt_models.items()
        }
        try:
            save_prompt_model_bindings(db, updates)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if payload.scene_models is not None:
        scene_updates = {
            key: (binding.model_dump() if binding is not None else None)
            for key, binding in payload.scene_models.items()
        }
        try:
            save_scene_model_bindings(db, scene_updates)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.commit()
    reset_config_cache()
    return get_ai_config(db=db, _=_)


@router.get("/ai/providers")
def list_admin_ai_providers(
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """列出已配置的模型供应商（Key 打码）。"""
    return {"items": [AIProviderOut(**serialize_ai_provider(row)) for row in list_ai_providers(db)]}


@router.post("/ai/providers", response_model=AIProviderOut)
def create_admin_ai_provider(
    payload: AIProviderCreate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """新增模型供应商配置。"""
    models, default_model = normalize_models_list(payload.models, payload.default_model)
    has_enabled_default = (
        db.query(AIProvider)
        .filter(AIProvider.is_default.is_(True), AIProvider.enabled.is_(True))
        .first()
        is not None
    )
    effective_is_default = bool(payload.is_default) or (bool(payload.enabled) and not has_enabled_default)
    if effective_is_default:
        db.query(AIProvider).update({"is_default": False})
    now = datetime.now(timezone.utc)
    row = AIProvider(
        id=uuid.uuid4().hex[:16],
        name=payload.name.strip(),
        protocol=payload.protocol,
        base_url=normalize_base_url(payload.base_url, payload.protocol).rstrip("/"),
        api_key=(payload.api_key or "").strip(),
        models_json=json.dumps(models, ensure_ascii=False),
        default_model=default_model,
        temperature=payload.temperature,
        thinking_enabled=payload.thinking_enabled,
        enabled=payload.enabled,
        is_default=effective_is_default,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    if effective_is_default and payload.enabled:
        clear_stale_default_prompt_bindings(db, models, default_model)
    db.commit()
    db.refresh(row)
    reset_config_cache()
    return AIProviderOut(**serialize_ai_provider(row))


@router.put("/ai/providers/{provider_id}", response_model=AIProviderOut)
def update_admin_ai_provider(
    provider_id: str,
    payload: AIProviderUpdate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """更新模型供应商配置；api_key 留空则保留原 Key。"""
    row = db.get(AIProvider, provider_id)
    if row is None:
        raise HTTPException(status_code=404, detail="模型供应商不存在")

    protocol = payload.protocol or row.protocol or "openai_compatible"
    if payload.name is not None:
        row.name = payload.name.strip()
    if payload.protocol is not None:
        row.protocol = payload.protocol
    if payload.base_url is not None:
        row.base_url = normalize_base_url(payload.base_url, protocol).rstrip("/")
    else:
        row.base_url = normalize_base_url(row.base_url, protocol).rstrip("/")
    if payload.api_key is not None and payload.api_key.strip():
        row.api_key = payload.api_key.strip()

    existing_models = parse_provider_models(row.models_json)
    next_models = payload.models if payload.models is not None else existing_models
    if payload.default_model is not None:
        next_default = payload.default_model
    elif payload.models is not None and row.default_model not in payload.models:
        next_default = payload.models[0] if payload.models else ""
    else:
        next_default = row.default_model
    models, default_model = normalize_models_list(next_models, next_default)
    row.models_json = json.dumps(models, ensure_ascii=False)
    row.default_model = default_model

    if payload.temperature is not None:
        row.temperature = payload.temperature
    if payload.thinking_enabled is not None:
        row.thinking_enabled = payload.thinking_enabled
    if payload.enabled is not None:
        row.enabled = payload.enabled
    if payload.is_default is True:
        if payload.enabled is None:
            row.enabled = True
        db.query(AIProvider).filter(AIProvider.id != provider_id).update({"is_default": False})
        row.is_default = True
    elif payload.is_default is False:
        row.is_default = False

    if not row.enabled and row.is_default:
        row.is_default = False

    if row.enabled and row.is_default:
        clear_stale_default_prompt_bindings(db, models, default_model)
    elif row.enabled and payload.is_default is not False:
        promoted = ensure_enabled_default_provider(db)
        if promoted is not None and promoted.id == row.id:
            clear_stale_default_prompt_bindings(db, models, default_model)
    elif not row.enabled:
        promoted = ensure_enabled_default_provider(db, exclude_id=provider_id)
        if promoted is not None:
            clear_stale_default_prompt_bindings(
                db,
                parse_provider_models(promoted.models_json),
                promoted.default_model or "",
            )

    row.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(row)
    reset_config_cache()
    return AIProviderOut(**serialize_ai_provider(row))


@router.delete("/ai/providers/{provider_id}")
def delete_admin_ai_provider(
    provider_id: str,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """删除模型供应商并自动清理关联的提示词绑定与图像供应商引用。"""
    row = db.get(AIProvider, provider_id)
    if row is None:
        raise HTTPException(status_code=404, detail="模型供应商不存在")
    was_default = bool(row.is_default)
    cleanup_provider_references(db, provider_id)
    db.delete(row)
    db.flush()
    if was_default:
        promoted = ensure_enabled_default_provider(db, exclude_id=provider_id)
        if promoted is not None:
            clear_stale_default_prompt_bindings(
                db,
                parse_provider_models(promoted.models_json),
                promoted.default_model or "",
            )
    db.commit()
    reset_config_cache()
    return {"status": "deleted", "id": provider_id}


@router.post("/ai/providers/models", response_model=AIProviderModelsResult)
async def fetch_admin_ai_provider_models(
    payload: AIProviderModelsRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """按指定协议读取供应商 /models 列表（支持已保存或弹窗临时填写的地址与密钥）。"""
    saved_row: Optional[AIProvider] = None
    if payload.provider_id:
        saved_row = db.get(AIProvider, payload.provider_id.strip())
        if saved_row is None:
            return AIProviderModelsResult(
                ok=False,
                protocol=payload.protocol or "openai_compatible",
                error="指定的模型供应商不存在",
            )
    protocol = (
        payload.protocol
        or (saved_row.protocol if saved_row and saved_row.protocol in SUPPORTED_PROTOCOLS else "openai_compatible")
    )
    raw_base_url = (
        payload.base_url
        if payload.base_url is not None and payload.base_url.strip()
        else (saved_row.base_url if saved_row else "")
    )
    base_url = normalize_base_url(raw_base_url, protocol).rstrip("/")
    api_key = (payload.api_key or "").strip() or ((saved_row.api_key or "").strip() if saved_row else "")
    if not base_url:
        return AIProviderModelsResult(ok=False, protocol=protocol, error="请先填写 Base URL")
    if not api_key:
        return AIProviderModelsResult(ok=False, protocol=protocol, error="请先填写 API Key")
    try:
        models = await fetch_provider_models(base_url, api_key, protocol)
    except Exception as exc:  # noqa: BLE001
        msg = str(exc).replace(api_key, "[redacted]") if api_key else str(exc)
        return AIProviderModelsResult(ok=False, protocol=protocol, models=[], error=msg)
    return AIProviderModelsResult(
        ok=True,
        protocol=protocol,
        models=models,
        error="" if models else "接口未返回模型列表，可手动添加模型",
    )


@router.post("/ai/providers/test", response_model=AITestResult)
async def test_admin_ai_provider(
    payload: AIProviderTestRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """按指定协议测试任意已保存或表单临时编辑的供应商与模型。"""
    base_cfg: Optional[ProviderConfig] = None
    saved_row: Optional[AIProvider] = None
    if payload.provider_id:
        clean_pid = payload.provider_id.strip()
        if clean_pid == "default":
            try:
                base_cfg = resolve_provider(db, provider_id=clean_pid, model=payload.model)
            except ProviderError as exc:
                return AITestResult(
                    ok=False,
                    latency_ms=0,
                    model=(payload.model or "").strip(),
                    protocol=payload.protocol or "openai_compatible",
                    error=str(exc),
                )
        else:
            saved_row = db.get(AIProvider, clean_pid)
            if saved_row is None:
                return AITestResult(
                    ok=False,
                    latency_ms=0,
                    model=(payload.model or "").strip(),
                    protocol=payload.protocol or "openai_compatible",
                    error="指定的模型供应商不存在",
                )
    protocol = (
        payload.protocol
        or (saved_row.protocol if saved_row and saved_row.protocol in SUPPORTED_PROTOCOLS else None)
        or (getattr(base_cfg, "protocol", "openai_compatible") if base_cfg else "openai_compatible")
    )
    fallback_url = saved_row.base_url if saved_row else (base_cfg.base_url if base_cfg else "")
    fallback_key = (saved_row.api_key or "").strip() if saved_row else (base_cfg.api_key if base_cfg else "")
    saved_models = parse_provider_models(saved_row.models_json) if saved_row else []
    fallback_model = (
        ((saved_row.default_model or "").strip() or (saved_models[0] if saved_models else ""))
        if saved_row
        else (base_cfg.model if base_cfg else "")
    )
    fallback_temp = (
        float(saved_row.temperature if saved_row.temperature is not None else 0.8)
        if saved_row
        else (base_cfg.temperature if base_cfg else 0.8)
    )
    base_url = normalize_base_url(
        payload.base_url if payload.base_url is not None else fallback_url,
        protocol,
    ).rstrip("/")
    api_key = (payload.api_key or "").strip() or fallback_key
    model = (payload.model or fallback_model).strip()
    temperature = payload.temperature if payload.temperature is not None else fallback_temp
    fallback_thinking = (
        (True if getattr(saved_row, "thinking_enabled", None) is None else bool(saved_row.thinking_enabled))
        if saved_row
        else (getattr(base_cfg, "thinking_enabled", True) if base_cfg else True)
    )
    thinking_enabled = payload.thinking_enabled if payload.thinking_enabled is not None else fallback_thinking
    if not base_url:
        return AITestResult(ok=False, latency_ms=0, model=model, protocol=protocol, error="请填写 Base URL")
    if not api_key:
        return AITestResult(ok=False, latency_ms=0, model=model, protocol=protocol, error="请填写 API Key")
    if not model:
        return AITestResult(ok=False, latency_ms=0, model=model, protocol=protocol, error="请填写待测试的模型名")

    cfg = ProviderConfig(
        base_url=base_url,
        api_key=api_key,
        model=model,
        temperature=temperature,
        protocol=protocol,
        thinking_enabled=thinking_enabled,
    )
    started = datetime.now()
    try:
        with ai_call_scene("admin_test"):
            reply = await chat_completion(
                cfg,
                [{"role": "user", "content": "Reply with exactly: pong"}],
                max_tokens=None,
                timeout=60.0,
            )
    except Exception as exc:  # noqa: BLE001
        return AITestResult(
            ok=False,
            latency_ms=int((datetime.now() - started).total_seconds() * 1000),
            model=model,
            protocol=protocol,
            error=str(exc),
        )
    return AITestResult(
        ok=True,
        latency_ms=int((datetime.now() - started).total_seconds() * 1000),
        model=model,
        protocol=protocol,
        reply=reply[:120],
    )


@router.post("/ai/image-test", response_model=AITestResult)
async def test_image_connection(
    payload: AIImageTestRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """用已保存（或请求里临时指定）的图像配置真实生成一张小图，验证连通性。

    注意：这是付费操作（一张图费用）。"""
    saved = resolve_image_provider(db)
    selected_row: Optional[AIProvider] = None
    if payload.provider_id and payload.provider_id.strip():
        selected_row = db.get(AIProvider, payload.provider_id.strip())
        if selected_row is None:
            return AITestResult(
                ok=False,
                latency_ms=0,
                model=(payload.model or saved.model or "").strip(),
                error="指定的生图供应商不存在",
            )
    if selected_row is not None:
        protocol = selected_row.protocol if selected_row.protocol in SUPPORTED_PROTOCOLS else "openai_compatible"
    elif payload.base_url:
        protocol = "gemini" if "generativelanguage.googleapis.com" in payload.base_url.lower() else "openai_compatible"
    else:
        protocol = getattr(saved, "protocol", None) or "openai_compatible"
    cfg = ImageProviderConfig(
        base_url=normalize_base_url(
            payload.base_url
            or (selected_row.base_url if selected_row is not None else saved.base_url),
            protocol,
        ),
        api_key=(
            (payload.api_key or "").strip()
            or ((selected_row.api_key or "").strip() if selected_row is not None else saved.api_key)
        ),
        model=(payload.model or saved.model).strip(),
        size=(payload.size if payload.size is not None else saved.size).replace("*", "x"),
        enabled=True,
        protocol=protocol,
        provider_id=selected_row.id if selected_row is not None else getattr(saved, "provider_id", None),
        provider_name=selected_row.name if selected_row is not None else (getattr(saved, "provider_name", "") or ""),
    )
    started = datetime.now()
    try:
        data, media_type = await generate_image(
            "A tiny flat cut-paper icon of a coffee cup on a mint background, "
            "simple geometric shapes, no text",
            cfg,
        )
    except Exception as exc:  # noqa: BLE001 — 测试接口把错误原样带给管理页
        return AITestResult(ok=False, latency_ms=int((datetime.now() - started).total_seconds() * 1000),
                            model=cfg.model, protocol=protocol, error=str(exc))
    return AITestResult(ok=True, latency_ms=int((datetime.now() - started).total_seconds() * 1000),
                        model=cfg.model, protocol=protocol, reply=f"{len(data) // 1024}KB {media_type}")


@router.post("/ai/test", response_model=AITestResult)
async def test_ai_connection(
    payload: AITestRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """用已保存（或请求里临时指定）的配置发一条最小消息，验证连通性。"""
    if payload.provider_id:
        try:
            saved = resolve_provider(db, provider_id=payload.provider_id, model=payload.model)
        except ProviderError as exc:
            return AITestResult(
                ok=False,
                latency_ms=0,
                model=(payload.model or "").strip(),
                protocol=payload.protocol or "openai_compatible",
                error=str(exc),
            )
    else:
        saved = resolve_provider(db)
    protocol = payload.protocol or getattr(saved, "protocol", "openai_compatible") or "openai_compatible"
    base_url = normalize_base_url(payload.base_url or saved.base_url, protocol)
    model = (payload.model or saved.model).strip()
    api_key = (payload.api_key or "").strip() or saved.api_key
    cfg = ProviderConfig(
        base_url=base_url,
        api_key=api_key,
        model=model,
        temperature=saved.temperature,
        protocol=protocol,
        thinking_enabled=getattr(saved, "thinking_enabled", True),
    )
    started = datetime.now()
    try:
        with ai_call_scene("admin_test"):
            reply = await chat_completion(
                cfg,
                [{"role": "user", "content": "Reply with exactly: pong"}],
                # 不限 max_tokens：推理模型的思考过程会先吃掉小额预算，导致正文为空
                max_tokens=None, timeout=60.0,
            )
    except Exception as exc:  # noqa: BLE001 — 测试接口把错误原样带给管理页
        return AITestResult(
            ok=False,
            latency_ms=int((datetime.now() - started).total_seconds() * 1000),
            model=model,
            protocol=protocol,
            error=str(exc),
        )
    return AITestResult(
        ok=True,
        latency_ms=int((datetime.now() - started).total_seconds() * 1000),
        model=model,
        protocol=protocol,
        reply=reply[:120],
    )


# ==================== AI 按日生成 ====================

@router.post("/generate/day/{target}")
def generate_day(
    target: date,
    difficulty: str = Query("intermediate", pattern="^(beginner|intermediate|advanced)$"),
    _: str = Depends(verify_admin),
):
    """覆盖式重新生成（后台任务，立即返回 job_id，前端轮询结果）。"""
    job = gen_jobs.start_regenerate_job(target, difficulty=difficulty)
    return {"job_id": job["id"], "status": job["status"]}


@router.post("/generate/day/{target}/preview")
def preview_day(
    target: date,
    difficulty: str = Query("intermediate", pattern="^(beginner|intermediate|advanced)$"),
    _: str = Depends(verify_admin),
):
    """生成替换草稿，不落库（后台任务，立即返回 job_id，前端轮询结果）。"""
    job = gen_jobs.start_preview_job(target, difficulty=difficulty)
    return {"job_id": job["id"], "status": job["status"]}


@router.post("/content/day/{target}/image")
def generate_day_image(
    target: date,
    difficulty: str = Query("intermediate", pattern="^(beginner|intermediate|advanced)$"),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    content = _content_or_404(db, target, difficulty=difficulty)
    job = gen_jobs.start_image_job(content.id, target)
    if not job:
        raise HTTPException(status_code=503, detail="主题配图未启用：请在后台「AI 设置」打开图像生成开关")
    return {"job_id": job["id"], "status": job["status"]}


async def _read_upload_image(file: UploadFile) -> tuple[bytes, str]:
    """校验并读取上传图片（类型白名单 + 魔数一致 + 10MiB 上限）。"""
    data = await file.read()
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="图片超过 10MiB 上限")
    media_type = (file.content_type or "").split(";")[0].strip().lower()
    if media_type == "image/jpg":
        media_type = "image/jpeg"
    if media_type not in ("image/png", "image/jpeg", "image/webp"):
        raise HTTPException(status_code=415, detail="仅支持 PNG / JPEG / WebP")
    if sniff_image_type(data) != media_type:
        raise HTTPException(status_code=415, detail="图片内容与声明类型不一致")
    return data, media_type


@router.post("/content/day/{target}/image/upload")
async def upload_day_image(
    target: date,
    difficulty: str = Query("intermediate", pattern="^(beginner|intermediate|advanced)$"),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """上传自定义封面图（人工意图明确，同步共享到同日同主题无自定义封面的其余难度）。"""
    content = _content_or_404(db, target, difficulty=difficulty)
    data, media_type = await _read_upload_image(file)
    try:
        # PIL 重编码是秒级纯 CPU，放线程池避免冻结事件循环
        filename = await run_in_threadpool(store_image, data, media_type, kind="daily")
    except (ImageGenerationError, OssError) as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    old_image = content.image_path
    content.image_path = filename
    for sibling in db.query(DailyContent).filter(
        DailyContent.date == target,
        DailyContent.id != content.id,
        DailyContent.theme_zh == content.theme_zh,
        DailyContent.theme_en == content.theme_en,
        DailyContent.category == content.category,
    ).all():
        if sibling.image_path in (None, old_image):
            sibling.image_path = filename
    db.commit()
    return {"status": "ok", "filename": filename, "image_url": content.image_url}


@router.post("/content/day/{target}/image/category")
def apply_day_category_image(
    target: date,
    difficulty: str = Query("intermediate", pattern="^(beginner|intermediate|advanced)$"),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """把当天内容套用所属大类的默认封面（纯复制，无生图费用）。"""
    content = _content_or_404(db, target, difficulty=difficulty)
    if content.image_path:
        return {"status": "kept", "image_url": content.image_url}
    applied = apply_category_cover(db, content)
    db.refresh(content)
    if not applied:
        raise HTTPException(status_code=409, detail="该大类还没有默认封面，请先在「封面素材」生成")
    if content.image_path:
        db.query(DailyContent).filter(
            DailyContent.date == target,
            DailyContent.id != content.id,
            DailyContent.theme_zh == content.theme_zh,
            DailyContent.theme_en == content.theme_en,
            DailyContent.category == content.category,
            DailyContent.image_path.is_(None),
        ).update({DailyContent.image_path: content.image_path}, synchronize_session=False)
        db.commit()
    return {"status": "ok", "image_url": content.image_url}


# ==================== 封面素材（大类默认图 / 每日封面） ====================


def _cover_categories() -> list[dict]:
    # 冷缓存只登记后台探测；本次响应使用 loading 快照，避免封面页等待 OSS HEAD。
    schedule_category_cache_warm(CATEGORY_LABELS.keys())
    items = []
    for key, label in CATEGORY_LABELS.items():
        cached, info = cached_category_cover_info(key)
        if cached and info:
            ready: Optional[bool] = True
            status = "ready"
            source = info[0]
            url = f"/api/v1/daily/category-image/{key}?v={info[2]}"
        elif cached:
            ready = False
            status = "missing"
            source = None
            url = None
        else:
            ready = None
            status = "loading"
            source = None
            url = f"/api/v1/daily/category-image/{key}"
        items.append({
            "key": key,
            "label": label,
            "ready": ready,
            "status": status,
            "source": source,
            "url": url,
        })
    return items


@router.get("/covers")
def list_covers(
    limit: int = Query(60, ge=1, le=200),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """封面素材总览：大类默认图状态 + 最近/未来内容的封面。

    def 端点：主体是同步 DB + 缓存快照读取，放线程池执行。冷缓存时只登记
    后台预热并立即返回 loading 三态，不让页面等待本地 stat / OSS HEAD。
    """
    categories = _cover_categories()
    category_urls = {item["key"]: item["url"] for item in categories}
    rows = db.query(DailyContent).order_by(DailyContent.date.desc()).limit(limit).all()
    states = {}
    if rows:
        state_rows = db.query(DailyContent.id, publication_state_expression()).filter(
            DailyContent.id.in_([content.id for content in rows]),
        ).all()
        states = {row[0]: row[1] for row in state_rows}
    days = []
    for content in rows:
        effective = content.image_url or category_urls.get(content.category)
        diff = normalize_difficulty(getattr(content, "difficulty", None))
        days.append({
            "date": str(content.date),
            "difficulty": diff,
            "cefr_level": getattr(content, "cefr_level", None) or cefr_for_difficulty(diff),
            "theme_zh": content.theme_zh,
            "theme_en": content.theme_en,
            "category": content.category,
            "category_zh": content.category_zh,
            "publication_state": states.get(content.id),
            "has_cover": bool(content.image_path),
            "image_url": content.image_url,
            "effective_url": effective,
        })
    return {"categories": categories, "days": days}


@router.post("/covers/apply-category-defaults")
def apply_category_defaults(
    db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    """为缺少封面的已发布/已排期内容批量套用大类默认图（幂等，不覆盖个性化封面）。

    def 端点：逐行做 OSS/本地读取 + PIL 重编码（每行秒级），放线程池执行。
    """
    rows = db.query(DailyContent).filter(
        DailyContent.image_path.is_(None),
        DailyContent.status.in_(("published", "scheduled")),
    ).all()
    applied = skipped = failed = 0
    for content in rows:
        try:
            if apply_category_cover(db, content):
                applied += 1
            else:
                skipped += 1
        except Exception:  # noqa: BLE001 — 单条失败不阻断其余内容
            db.rollback()
            failed += 1
            logger.warning("apply category cover failed for content %s", content.id)
    return {"status": "ok", "total": len(rows), "applied": applied,
            "skipped": skipped, "failed": failed}


@router.post("/covers/category/{category}/generate")
def generate_category_cover(
    category: str, db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    """重新生成大类默认封面（付费，后台任务）。"""
    if category not in CATEGORY_LABELS:
        raise HTTPException(status_code=404, detail="未知大类")
    job = gen_jobs.start_category_image_job(category)
    if not job:
        raise HTTPException(status_code=503, detail="图像生成未启用：请在「AI 设置」打开开关")
    return {"job_id": job["id"], "status": job["status"]}


@router.post("/covers/category/{category}/upload")
async def upload_category_cover(
    category: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """上传替换大类默认封面（压缩后覆盖，旧后缀变体自动清理）。"""
    if category not in CATEGORY_LABELS:
        raise HTTPException(status_code=404, detail="未知大类")
    data, media_type = await _read_upload_image(file)
    try:
        # PIL 重编码是秒级纯 CPU，放线程池避免冻结事件循环
        filename = await run_in_threadpool(store_image, data, media_type, kind="category", name=category)
    except (ImageGenerationError, OssError) as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return {"status": "ok", "filename": filename, "url": category_cover_url(category)}


@router.get("/generate/job/{job_id}")
def get_gen_job(
    job_id: str,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """查询生成任务状态；done 时 result 即草稿/入库结果。"""
    job = gen_jobs.get_job(job_id, db=db)
    if not job:
        raise HTTPException(status_code=404, detail="任务不存在")
    return job


@router.get("/generate/jobs")
def list_gen_jobs(
    limit: int = Query(10, ge=1, le=30),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """近期生成记录（含手动预览/重新生成/自动补货）。"""
    return {"items": gen_jobs.list_jobs(limit, db=db)}

@router.get("/generate/issues")
def generation_issues(
    page: int = Query(1, ge=1), size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    from app.utils.content_gen import resolve_content_provider

    result = gen_jobs.list_issues(db, page=page, size=size)
    secrets = [*all_provider_secrets(db), settings.ADMIN_API_KEY, settings.JWT_SECRET_KEY]
    for item in result["items"]:
        for secret in secrets:
            if secret and len(secret) > 6 and item.get("error"):
                item["error"] = item["error"].replace(secret, "[redacted]")
    active_models: dict[str, dict[str, str]] = {}
    for diff in DIFFICULTIES:
        cfg = resolve_content_provider(db, diff)
        active_models[diff] = {
            "provider_name": cfg.provider_name or "",
            "model": cfg.model or "",
        }
    default_active = active_models.get("intermediate") or {}
    result["active_provider_name"] = default_active.get("provider_name", "")
    result["active_model"] = default_active.get("model", "")
    result["active_models"] = active_models
    return result


@router.post("/generate/job/{job_id}/retry")
def retry_generation(
    job_id: str, db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    previous = gen_jobs.get_job(job_id, db=db)
    if previous is None:
        raise HTTPException(404, "生成任务不存在")
    if previous["kind"] == "distractor":
        if previous["status"] != "failed":
            raise HTTPException(409, "只有失败的预热任务可以重试")
        content_id = previous.get("content_id")
        if not content_id:
            raise HTTPException(422, "任务缺少内容信息，请在单日管理里手动预热")
        try:
            target = date.fromisoformat(previous.get("date") or "")
        except ValueError:
            target = None
        job = gen_jobs.start_distractor_prewarm_job(content_id, target)
        return {
            "job_id": job["id"],
            "status": job["status"],
            "model": job.get("model") or "",
            "provider_name": job.get("provider_name") or "",
        }
    if previous["status"] != "failed" or previous["kind"] not in ("preview", "regenerate", "autofill"):
        raise HTTPException(409, "只有失败的内容生成任务可以重试")
    try:
        target = date.fromisoformat(previous["date"])
    except ValueError:
        raise HTTPException(422, "生成任务的课程日期无效")
    diff = previous.get("difficulty") or "intermediate"
    job = gen_jobs.start_regenerate_job(target, retry_of=job_id, difficulty=diff)
    return {
        "job_id": job["id"],
        "status": job["status"],
        "model": job.get("model") or "",
        "provider_name": job.get("provider_name") or "",
    }


@router.post("/content/{content_id}/distractors/prewarm")
def prewarm_day_distractors(
    content_id: int, db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    """手动预热/补齐一门课的 AI 干扰项缓存（后台任务，前端轮询 job 结果）。"""
    content = db.query(DailyContent).filter(DailyContent.id == content_id).first()
    if not content:
        raise HTTPException(status_code=404, detail="内容不存在")
    job = gen_jobs.start_distractor_prewarm_job(content_id, content.date)
    if not job:
        raise HTTPException(status_code=503, detail="未配置文本模型 API Key（后台「AI 设置」），无法预热干扰项")
    return {"job_id": job["id"], "status": job["status"]}


def _revision_canonical_rank(rev: ContentRevision) -> tuple[int, float, str]:
    is_active = 1 if rev.status in ("pending", "approved") else 0
    created = rev.created_at
    if created is not None:
        if created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        ts = created.timestamp()
    else:
        ts = 0.0
    return (is_active, ts, rev.id)


def _build_revision_day_summaries(db: Session, page_outputs: list[dict]) -> dict[str, dict]:
    if not page_outputs:
        return {}
    page_dates: list[date] = []
    seen_dates: set[str] = set()
    for item in page_outputs:
        d_str = item.get("date")
        if not d_str or d_str in seen_dates:
            continue
        seen_dates.add(d_str)
        page_dates.append(date.fromisoformat(d_str))

    if not page_dates:
        return {}

    revs = (
        db.query(ContentRevision)
        .filter(
            ContentRevision.target_date.in_(page_dates),
            ContentRevision.status.in_(("pending", "approved", "released")),
        )
        .all()
    )
    canonical_rev: dict[tuple[str, str], ContentRevision] = {}
    for rev in revs:
        diff = normalize_difficulty(getattr(rev, "difficulty", None)) or "intermediate"
        key = (str(rev.target_date), diff)
        prev = canonical_rev.get(key)
        if prev is None or _revision_canonical_rank(rev) > _revision_canonical_rank(prev):
            canonical_rev[key] = rev

    live_tiers_by_date: dict[str, set[str]] = {}
    for d_val, diff_val in (
        db.query(DailyContent.date, DailyContent.difficulty)
        .filter(DailyContent.date.in_(page_dates))
        .all()
    ):
        diff = normalize_difficulty(diff_val) or "intermediate"
        live_tiers_by_date.setdefault(str(d_val), set()).add(diff)

    running_by_date: dict[str, set[str]] = {}
    with gen_jobs._lock:
        memory_jobs = list(gen_jobs._jobs.values())
    for job in memory_jobs:
        if job.get("status") == "running" and job.get("date") in seen_dates:
            kind = job.get("kind")
            if kind == "replace_theme":
                running_by_date.setdefault(job["date"], set()).update(
                    ("beginner", "intermediate", "advanced")
                )
            elif kind in ("preview", "regenerate", "autofill"):
                diff = normalize_difficulty(job.get("difficulty")) or "intermediate"
                running_by_date.setdefault(job["date"], set()).add(diff)
    for (snap,) in (
        db.query(GenerationJob.snapshot_json)
        .filter(GenerationJob.revision_id.is_(None))
        .order_by(GenerationJob.started_at.desc(), GenerationJob.id.desc())
        .limit(50)
        .all()
    ):
        try:
            job = json.loads(snap)
        except ValueError:
            continue
        if job.get("status") == "running" and job.get("date") in seen_dates:
            kind = job.get("kind")
            if kind == "replace_theme":
                running_by_date.setdefault(job["date"], set()).update(
                    ("beginner", "intermediate", "advanced")
                )
            elif kind in ("preview", "regenerate", "autofill"):
                diff = normalize_difficulty(job.get("difficulty")) or "intermediate"
                running_by_date.setdefault(job["date"], set()).add(diff)

    outputs_by_id = {item["id"]: item for item in page_outputs if item.get("id")}
    missing_revs = [rev for rev in canonical_rev.values() if rev.id not in outputs_by_id]
    if missing_revs:
        for extra in revision_outputs(db, missing_revs):
            outputs_by_id[extra["id"]] = extra

    canonical_by_date: dict[str, dict[str, dict]] = {}
    for (d_str, diff), rev in canonical_rev.items():
        rev_dict = outputs_by_id.get(rev.id)
        if rev_dict is not None:
            canonical_by_date.setdefault(d_str, {})[diff] = rev_dict

    summaries: dict[str, dict] = {}
    for target_d in page_dates:
        d_str = str(target_d)
        canon_map = canonical_by_date.get(d_str, {})
        gen_tiers = sorted(
            set(canon_map.keys()) | live_tiers_by_date.get(d_str, set()),
            key=lambda tier: _TIER_RANK.get(tier, 9),
        )
        audited_count = 0
        ai_pass_count = 0
        ai_revised_count = 0
        ai_flag_count = 0
        replaced_total = 0
        scores: list[int] = []
        pending_count = 0
        approved_count = 0
        released_count = 0
        for rev_dict in canon_map.values():
            st = rev_dict.get("status")
            if st == "pending":
                pending_count += 1
            elif st == "approved":
                approved_count += 1
            elif st == "released":
                released_count += 1
            audit_status = rev_dict.get("audit_status") or "unaudited"
            audit = rev_dict.get("audit")
            if audit_status in ("pass", "revised", "flag"):
                audited_count += 1
                if audit_status in ("pass", "revised"):
                    ai_pass_count += 1
                if audit_status == "revised":
                    ai_revised_count += 1
                if audit_status == "flag":
                    ai_flag_count += 1
                if audit:
                    replaced_total += (audit.get("replaced_phrase_count") or 0) + (audit.get("replaced_word_count") or 0)
                    score = audit.get("post_revision_score")
                    if score is None:
                        score = audit.get("overall_score")
                    if score is not None:
                        scores.append(int(score))
        summaries[d_str] = {
            "date": d_str,
            "total_tiers": 3,
            "generated_tiers": gen_tiers,
            "generated_count": len(gen_tiers),
            "generating_count": len(running_by_date.get(d_str, set())),
            "audited_count": audited_count,
            "ai_pass_count": ai_pass_count,
            "ai_revised_count": ai_revised_count,
            "ai_flag_count": ai_flag_count,
            "replaced_total": replaced_total,
            "avg_score": round(sum(scores) / len(scores)) if scores else None,
            "pending_count": pending_count,
            "approved_count": approved_count,
            "released_count": released_count,
        }
    return summaries


@router.get("/content/revisions")
def list_content_revisions(
    limit: int = Query(50, ge=1, le=200),
    page: int = Query(1, ge=1),
    status: str = Query(None, pattern="^(active|pending|approved|released|rejected)$"),
    difficulty: Optional[str] = Query(None, pattern="^(beginner|intermediate|advanced)$"),
    audit_state: Optional[str] = Query(None, pattern="^(unaudited|pending_audit|pass|revised|passed|flag|reverted)$"),
    db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    release_due_content(db)
    if status == "active":
        consolidate_duplicate_active_revisions(db)
    query = db.query(ContentRevision)
    if status == "active":
        query = query.filter(ContentRevision.status.in_(("pending", "approved")))
    elif status:
        query = query.filter(ContentRevision.status == status)
    if difficulty:
        query = query.filter(ContentRevision.difficulty == difficulty)
    if audit_state:
        latest_verdict = (
            select(ContentRevisionAudit.verdict)
            .where(ContentRevisionAudit.revision_id == ContentRevision.id)
            .order_by(ContentRevisionAudit.created_at.desc(), ContentRevisionAudit.id.desc())
            .limit(1)
            .correlate(ContentRevision)
            .scalar_subquery()
        )
        if audit_state == "unaudited":
            query = query.filter(latest_verdict.is_(None))
        elif audit_state == "pending_audit":
            query = query.filter(or_(latest_verdict.is_(None), latest_verdict == "reverted"))
        elif audit_state == "passed":
            query = query.filter(latest_verdict.in_(("pass", "revised")))
        else:
            query = query.filter(latest_verdict == audit_state)
    total = query.count()
    pages = max(1, (total + limit - 1) // limit)
    page = min(page, pages)
    tier_order = case(
        (ContentRevision.difficulty == "beginner", 0),
        (ContentRevision.difficulty == "intermediate", 1),
        (ContentRevision.difficulty == "advanced", 2),
        else_=3,
    )
    rows = query.order_by(
        ContentRevision.target_date.asc(),
        tier_order.asc(),
        ContentRevision.created_at.asc(),
        ContentRevision.id.asc(),
    ).offset((page - 1) * limit).limit(limit).all()
    outputs = revision_outputs(db, rows)
    day_summaries = _build_revision_day_summaries(db, outputs)
    return {"items": outputs, "total": total, "page": page, "day_summaries": day_summaries}


@router.get("/content/revisions/audit-queue")
def get_content_audit_queue(
    limit: int = Query(3, ge=1, le=9),
    revision_id: Optional[str] = Query(None),
    target_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    return build_audit_queue(db, limit=limit, revision_id=revision_id, target_date=target_date)


@router.get("/content/revisions/{revision_id}")
def get_content_revision(
    revision_id: str, db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    row = db.get(ContentRevision, revision_id)
    if row is None:
        raise HTTPException(404, "草稿不存在")
    return revision_outputs(db, [row], include_payload=True)[0]


@router.post("/content/revisions/{revision_id}/audit")
def submit_content_revision_audit(
    revision_id: str,
    payload: RevisionAuditSubmitRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    return apply_revision_audit(db, revision_id, payload)


@router.post("/content/revisions/{revision_id}/audit/revert")
def revert_content_revision_audit(
    revision_id: str,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    return revert_revision_audit(db, revision_id)


@router.get("/content/day/{target}/audit-preview")
def preview_day_ai_audit(
    target: date,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """获取指定日期三档课程的当前审计状态与默认审核模型配置。"""
    return get_day_audit_preview(db, target)


@router.post("/content/day/{target}/ai-audit")
def trigger_day_ai_audit(
    target: date,
    payload: DayAIAuditRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """在后台启动指定日期三档联合 AI 审计，立即返回 job_id 供前端轮询进度与报告。"""
    build_day_audit_batch(db, target, difficulties=payload.difficulties)
    try:
        job = gen_jobs.start_day_audit_job(
            target,
            provider_id=payload.provider_id,
            model=payload.model,
            thinking_enabled=payload.thinking_enabled,
            difficulties=payload.difficulties,
        )
    except (ProviderError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "job_id": job["id"],
        "status": job["status"],
        "date": target.isoformat(),
        "model": job.get("model") or "",
        "provider_name": job.get("provider_name") or "",
        "protocol": job.get("protocol") or "openai_compatible",
    }


class DayReplaceThemeRequest(BaseModel):
    mode: Literal["auto", "custom"] = "auto"
    category: Optional[str] = None
    theme_zh: Optional[str] = Field(default=None, max_length=60)
    theme_en: Optional[str] = Field(default=None, max_length=120)


@router.get("/content/day/{target}/replace-theme-preview")
def preview_replace_day_theme(
    target: date,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """获取指定日期整日换主题的前置校验、三档现状、可用分类与默认生成模型信息。"""
    release_due_content(db)
    can_replace, blocked_reason, guard_stats = day_theme_replace_guard(db, target)
    if target < EPOCH:
        can_replace = False
        blocked_reason = blocked_reason or f"{target} 早于内容库起点 {EPOCH}，不支持生成"

    tiers = _resolve_day_tiers(db, target)
    existing = [t for t in tiers if t["exists"]]
    lead = next((t for t in existing if t["difficulty"] == "intermediate"), existing[0] if existing else None)

    default_cat = ""
    default_cat_zh = ""
    if lead:
        default_cat = str(lead.get("category") or "")
        default_cat_zh = str(lead.get("category_zh") or CATEGORY_LABELS.get(default_cat, ""))
    elif target >= EPOCH:
        idx = (target - EPOCH).days + 1
        _, (_, _, _, rot_cat, rot_cat_zh) = rotation_for(idx)
        default_cat = rot_cat
        default_cat_zh = CATEGORY_LABELS.get(rot_cat, rot_cat_zh)

    try:
        cfg = resolve_content_provider(db, "intermediate")
        resolved = {
            "provider_id": cfg.provider_id or "default",
            "provider_name": cfg.provider_name or "默认配置",
            "model": cfg.model or "",
            "api_key_set": bool(cfg.api_key),
        }
    except ProviderError as exc:
        resolved = {
            "provider_id": "",
            "provider_name": "",
            "model": "",
            "api_key_set": False,
            "error": str(exc),
        }

    running = gen_jobs.find_running_replace_theme(target.isoformat())
    return {
        "date": target.isoformat(),
        "can_replace": can_replace,
        "blocked_reason": blocked_reason,
        "guard_stats": guard_stats,
        "theme_zh": lead["theme_zh"] if lead else "",
        "theme_en": lead["theme_en"] if lead else "",
        "category": default_cat,
        "category_zh": default_cat_zh,
        "tiers": [
            {
                "difficulty": t["difficulty"],
                "cefr_level": t["cefr_level"],
                "exists": t["exists"],
                "source_kind": t["source_kind"],
                "status": t["status"],
                "phrase_count": t["phrase_count"],
                "word_count": t["word_count"],
            }
            for t in tiers
        ],
        "categories": [{"key": k, "label": v} for k, v in CATEGORY_LABELS.items()],
        "resolved_provider": resolved,
        "running_job_id": running["id"] if running else None,
    }


@router.post("/content/day/{target}/replace-theme")
def replace_day_theme(
    target: date,
    payload: DayReplaceThemeRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """整日替换课程主题：AI 换新或管理员指定主题，同步生成三档待评审草稿。"""
    if target < EPOCH:
        raise HTTPException(status_code=400, detail=f"{target} 早于内容库起点 {EPOCH}，无法替换主题")

    release_due_content(db)
    can_replace, blocked_reason, _ = day_theme_replace_guard(db, target)
    if not can_replace:
        raise HTTPException(status_code=409, detail=blocked_reason or "该日期不支持替换主题")

    clean_cat = (payload.category or "").strip()
    if clean_cat and clean_cat not in CATEGORY_LABELS:
        raise HTTPException(status_code=422, detail="所选课程大类无效")

    clean_zh = (payload.theme_zh or "").strip()
    clean_en = (payload.theme_en or "").strip()

    if payload.mode == "custom":
        if not clean_cat:
            raise HTTPException(status_code=422, detail="请选择课程所属大类")
        if not (2 <= len(clean_zh) <= 30):
            raise HTTPException(status_code=422, detail="中文新主题长度须在 2-30 字之间")
        if any(token in clean_zh.lower() for token in DYNAMIC_THEME_PLACEHOLDERS):
            raise HTTPException(status_code=422, detail="中文新主题不能包含占位提示词")
        if clean_en:
            if not (2 <= len(clean_en) <= 80):
                raise HTTPException(status_code=422, detail="英文新主题长度须在 2-80 字符之间")
            if any(token in clean_en.lower() for token in DYNAMIC_THEME_PLACEHOLDERS):
                raise HTTPException(status_code=422, detail="英文新主题不能包含占位提示词")

    try:
        job = gen_jobs.start_replace_theme_job(
            target,
            mode=payload.mode,
            category=clean_cat or None,
            theme_zh=clean_zh or None,
            theme_en=clean_en or None,
        )
    except ProviderError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ValueError as exc:
        msg = str(exc)
        status_code = 409 if ("已有" in msg or "不支持" in msg) else 400
        raise HTTPException(status_code=status_code, detail=msg) from exc

    return {
        "job_id": job["id"],
        "status": job["status"],
        "date": target.isoformat(),
        "mode": payload.mode,
        "model": job.get("model") or "",
        "provider_name": job.get("provider_name") or "",
    }


@router.post("/content/revisions/{revision_id}/image/retry")
def retry_revision_image(
    revision_id: str, db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    revision = db.get(ContentRevision, revision_id)
    if revision is None:
        raise HTTPException(status_code=404, detail="草稿不存在")
    if revision.status == "rejected":
        raise HTTPException(status_code=409, detail="已驳回草稿不能生成封面")
    previous = gen_jobs.latest_revision_image_job(revision_id, db)
    if previous is None or previous.get("status") != "failed":
        raise HTTPException(status_code=409, detail="只有失败的封面任务可以重试")
    job = gen_jobs.start_revision_image_job(revision_id, retry_of=previous["id"])
    if job is None:
        raise HTTPException(status_code=503, detail="主题封面未启用：请在后台「AI 设置」打开图像生成开关")
    return {"job_id": job["id"], "status": job["status"]}


def _try_prewarm_published(db: Session, revision_id: str, date_str=None) -> None:
    """发布时预热干扰项：仅当草稿条目与线上内容一致（首发课）时立即预热。

    替换稿的新条目 id 要等 09:00 应用到线上后才存在，发布时预热只会
    命中旧条目——那种情况交给 release_due_content 的开放兜底。
    """
    revision = db.get(ContentRevision, revision_id)
    if revision is None:
        return
    diff = normalize_difficulty(getattr(revision, "difficulty", None))
    content = db.query(DailyContent).filter(
        DailyContent.date == revision.target_date,
        DailyContent.difficulty == diff,
    ).first()
    if not content:
        return
    payload = json.loads(revision.payload_json)
    live_phrases = sorted(p.strip().lower() for (p,) in
                          db.query(Phrase.phrase).filter(Phrase.content_id == content.id))
    new_phrases = sorted(p.strip().lower() for p in
                         (item.get("phrase", "") for item in payload.get("phrases", [])))
    live_words = sorted(w.strip().lower() for (w,) in
                        db.query(Word.word).filter(Word.content_id == content.id))
    new_words = sorted(w.strip().lower() for w in
                       (item.get("word", "") for item in payload.get("words", [])))
    if (live_phrases, live_words) != (new_phrases, new_words):
        return
    gen_jobs.start_distractor_prewarm_job(content.id, date_str or str(revision.target_date))
    try:
        from app.utils import tts_prewarm
        tts_prewarm.start_tts_prewarm_job(content.id)
    except Exception:
        logger.warning("tts prewarm dispatch failed for content_id=%s", content.id)


class BatchRevisionReviewRequest(BaseModel):
    ids: list[str] = Field(..., min_length=1, max_length=100)
    action: Literal["publish", "reject"]
    reason: str = Field("", max_length=1000)


@router.post("/content/revisions/batch-review")
def batch_review_content_revisions(
    payload: BatchRevisionReviewRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    reason = payload.reason.strip()
    if payload.action == "reject" and not reason:
        raise HTTPException(422, "请填写驳回原因")
    seen: set[str] = set()
    unique_ids: list[str] = []
    for item_id in payload.ids:
        clean = item_id.strip()
        if clean and clean not in seen:
            seen.add(clean)
            unique_ids.append(clean)
    if not unique_ids:
        raise HTTPException(422, "请选择至少一条草稿")

    updated: list[dict] = []
    failed: list[dict] = []
    for revision_id in unique_ids:
        try:
            result = review_revision(db, revision_id, payload.action, reason)
            if payload.action == "publish":
                _try_prewarm_published(db, revision_id, result.get("date"))
            updated.append(result)
        except HTTPException as exc:
            db.rollback()
            failed.append({
                "id": revision_id,
                "status_code": exc.status_code,
                "detail": str(exc.detail),
            })

    return {
        "action": payload.action,
        "updated_count": len(updated),
        "updated": updated,
        "failed_count": len(failed),
        "failed": failed,
    }


@router.post("/content/revisions/{revision_id}/publish")
def publish_content_revision(
    revision_id: str, db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    result = review_revision(db, revision_id, "publish")
    # 首发课：发布即后台预热全部选择题的 AI 干扰项（不阻塞审核请求）
    _try_prewarm_published(db, revision_id, result.get("date"))
    return result


@router.post("/content/revisions/{revision_id}/reject")
def reject_content_revision(
    revision_id: str, reason: str = Query(..., min_length=1, max_length=1000),
    db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    return review_revision(db, revision_id, "reject", reason)


@router.post("/content/day/{target}/apply")
def apply_day_content(
    target: date,
    payload: DayApplyRequest,
    difficulty: str = Query("intermediate", pattern="^(beginner|intermediate|advanced)$"),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """Save the selected replacement as a review draft, never mutate live rows."""
    content = _content_or_404(db, target, difficulty=difficulty)

    old_phrase_ids = {p.id for p in db.query(Phrase.id).filter(Phrase.content_id == content.id)}
    old_word_ids = {w.id for w in db.query(Word.id).filter(Word.content_id == content.id)}
    keep_phrase_ids = [i for i in payload.keep_phrase_ids if i in old_phrase_ids]
    keep_word_ids = [i for i in payload.keep_word_ids if i in old_word_ids]

    if not keep_phrase_ids and not payload.new_phrases and not keep_word_ids and not payload.new_words:
        raise HTTPException(status_code=400, detail="至少保留或采用一条内容")

    draft = content_payload(content)
    draft["phrases"] = [_phrase_dict(p) for p in content.phrases if p.id in keep_phrase_ids] + [
        p.model_dump() for p in payload.new_phrases
    ]
    draft["words"] = [_word_dict(w) for w in content.words if w.id in keep_word_ids] + [
        w.model_dump() for w in payload.new_words
    ]
    for field in ("theme_zh", "theme_en", "introduction", "practice_tips"):
        value = getattr(payload, field)
        if value is not None:
            draft[field] = value
    revision = stage_content(db, ContentImport.model_validate(draft))
    supersede_sibling_active_revisions(
        db,
        target,
        difficulty,
        revision.id,
        reason="已被手动编辑草稿替代",
    )
    db.commit()
    return {
        "status": "pending_review",
        "revision_id": revision.id,
        "date": str(target),
        "kept_phrases": len(keep_phrase_ids),
        "added_phrases": len(payload.new_phrases),
        "kept_words": len(keep_word_ids),
        "added_words": len(payload.new_words),
    }


# ==================== 自动补货 ====================

@router.get("/autofill")
def get_autofill_status(
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """自动补货状态：开关、缺口数、上次运行结果。"""
    from app.utils import autofill
    return autofill.get_status(db)


@router.put("/autofill")
def set_autofill_enabled(
    payload: AutofillUpdate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from app.utils import autofill
    set_setting(db, autofill.ENABLED_KEY, "1" if payload.enabled else "0")
    db.commit()
    return autofill.get_status(db)


@router.post("/autofill/run")
def run_autofill(
    _: str = Depends(verify_admin),
):
    """立即后台补一轮货（不阻塞，前端轮询 GET /admin/autofill 看进度）。"""
    from app.utils import autofill
    started = autofill.start_background_pass()
    return {"started": started}


# ==================== 单日内容详情 / 编辑 ====================

def _phrase_dict(p: Phrase) -> dict:
    examples = []
    for i in range(1, 4):
        en = getattr(p, f"example_{i}")
        if en:
            examples.append({"en": en, "cn": getattr(p, f"example_{i}_cn") or ""})
    return {
        "id": p.id, "content_id": p.content_id, "phrase": p.phrase,
        "meaning": p.meaning, "explanation": p.explanation,
        "examples": examples, "source": p.source, "sort_order": p.sort_order,
    }


def _word_dict(w: Word) -> dict:
    raw = w.context_meanings
    contexts = []
    if raw:
        try:
            parsed = json.loads(raw)
            contexts = parsed if isinstance(parsed, list) else []
        except (ValueError, TypeError):
            contexts = []
    return {
        "id": w.id, "content_id": w.content_id, "word": w.word,
        "phonetic": w.phonetic, "part_of_speech": w.part_of_speech,
        "meaning": w.meaning, "example": w.example, "example_cn": w.example_cn,
        "usage_note": w.usage_note, "context_meanings": contexts,
        "sort_order": w.sort_order,
    }


def _content_or_404(db: Session, target: date, difficulty: str = "intermediate") -> DailyContent:
    diff = normalize_difficulty(difficulty)
    content = db.query(DailyContent).filter(
        DailyContent.date == target,
        DailyContent.difficulty == diff,
    ).first()
    if not content:
        raise HTTPException(status_code=404, detail=f"{target}（{diff}）没有内容")
    return content


@router.get("/content/day/{target}")
def get_day_content(
    target: date,
    difficulty: Optional[str] = Query(None, pattern="^(beginner|intermediate|advanced)$"),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """某天某难度的完整内容（含全部短语/单词字段）。若未传 difficulty 则优先 intermediate，否则取该日首份。"""
    available = [
        normalize_difficulty(row[0])
        for row in db.query(DailyContent.difficulty).filter(DailyContent.date == target).all()
    ]
    if difficulty is not None:
        content = _content_or_404(db, target, difficulty=difficulty)
    else:
        content = db.query(DailyContent).filter(
            DailyContent.date == target,
            DailyContent.difficulty == "intermediate",
        ).first() or db.query(DailyContent).filter(DailyContent.date == target).order_by(DailyContent.id.asc()).first()
        if not content:
            raise HTTPException(status_code=404, detail=f"{target} 没有内容")
    diff = normalize_difficulty(getattr(content, "difficulty", None))
    cefr = getattr(content, "cefr_level", None) or cefr_for_difficulty(diff)
    lifecycle_state = db.query(publication_state_expression()).select_from(DailyContent).filter(
        DailyContent.id == content.id,
    ).scalar()
    metadata = content_publication_metadata(db, [(content, lifecycle_state)])[content.id]
    return {
        "id": content.id,
        "date": str(content.date),
        "difficulty": diff,
        "cefr_level": cefr,
        "available_difficulties": available,
        "theme_zh": content.theme_zh,
        "theme_en": content.theme_en,
        "category": content.category,
        "category_zh": content.category_zh,
        "introduction": content.introduction,
        "practice_tips": content.practice_tips,
        "status": getattr(content, "status", "scheduled"),
        "image_url": content.image_url,
        "effective_image_url": content.image_url or category_cover_url(content.category),
        **metadata,
        "phrases": [_phrase_dict(p) for p in
                    db.query(Phrase).filter(Phrase.content_id == content.id)
                    .order_by(Phrase.sort_order, Phrase.id).all()],
        "words": [_word_dict(w) for w in
                  db.query(Word).filter(Word.content_id == content.id)
                  .order_by(Word.sort_order, Word.id).all()],
    }


@router.put("/content/day/{target}")
def update_day_meta(
    target: date,
    payload: DayMetaUpdate,
    difficulty: str = Query("intermediate", pattern="^(beginner|intermediate|advanced)$"),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """编辑某天某难度的主题信息。"""
    content = _content_or_404(db, target, difficulty=difficulty)
    if payload.status is not None and payload.status not in ("hidden", content.status):
        raise HTTPException(422, "请通过内容审核发布，不能直接修改发布状态")
    old_theme = (content.theme_zh, content.theme_en)
    for field in ("theme_zh", "theme_en", "introduction", "practice_tips", "status", "cefr_level"):
        value = getattr(payload, field)
        if value is not None:
            setattr(content, field, value)
    changed_theme = old_theme != (content.theme_zh, content.theme_en)
    if changed_theme:
        content.image_path = None
    db.commit()
    if changed_theme:
        gen_jobs.start_image_job(content.id, target)
    return {"status": "ok", "date": str(target), "difficulty": difficulty}


def _apply_phrase(row: Phrase, data: PhraseUpdate) -> None:
    row.phrase = data.phrase.strip()
    row.meaning = data.meaning
    row.explanation = data.explanation
    row.source = data.source
    for i in range(3):
        setattr(row, f"example_{i + 1}", data.examples[i].en if i < len(data.examples) else None)
        setattr(row, f"example_{i + 1}_cn", data.examples[i].cn if i < len(data.examples) else None)


@router.put("/phrase/{phrase_id}")
def update_phrase(
    phrase_id: int,
    payload: PhraseUpdate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    row = db.query(Phrase).filter(Phrase.id == phrase_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="phrase not found")
    _apply_phrase(row, payload)
    db.commit()
    return {"status": "ok", "id": phrase_id}


@router.delete("/phrase/{phrase_id}")
def delete_phrase(
    phrase_id: int,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    row = db.query(Phrase).filter(Phrase.id == phrase_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="phrase not found")
    db.delete(row)
    db.commit()
    return {"status": "ok", "id": phrase_id}


@router.post("/content/{content_id}/phrase")
def add_phrase(
    content_id: int,
    payload: PhraseCreate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    content = db.query(DailyContent).filter(DailyContent.id == content_id).first()
    if not content:
        raise HTTPException(status_code=404, detail="content not found")
    max_order = db.query(Phrase).filter(Phrase.content_id == content_id).count()
    row = Phrase(content_id=content_id, sort_order=max_order)
    _apply_phrase(row, payload)
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"status": "ok", "id": row.id}


def _apply_word(row: Word, data: WordUpdate) -> None:
    row.word = data.word.strip()
    row.phonetic = data.phonetic
    row.part_of_speech = data.part_of_speech
    row.meaning = data.meaning
    row.example = data.example
    row.example_cn = data.example_cn
    row.usage_note = data.usage_note
    row.context_meanings = (
        json.dumps(data.context_meanings, ensure_ascii=False) if data.context_meanings else None
    )


@router.put("/word/{word_id}")
def update_word(
    word_id: int,
    payload: WordUpdate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    row = db.query(Word).filter(Word.id == word_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="word not found")
    _apply_word(row, payload)
    db.commit()
    return {"status": "ok", "id": word_id}


@router.delete("/word/{word_id}")
def delete_word(
    word_id: int,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    row = db.query(Word).filter(Word.id == word_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="word not found")
    db.delete(row)
    db.commit()
    return {"status": "ok", "id": word_id}


@router.post("/content/{content_id}/word")
def add_word(
    content_id: int,
    payload: WordCreate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    content = db.query(DailyContent).filter(DailyContent.id == content_id).first()
    if not content:
        raise HTTPException(status_code=404, detail="content not found")
    max_order = db.query(Word).filter(Word.content_id == content_id).count()
    row = Word(content_id=content_id, sort_order=max_order)
    _apply_word(row, payload)
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"status": "ok", "id": row.id}


# ==================== 用户异常 ====================


def _user_exception_out(row: UserExceptionLog) -> UserExceptionOut:
    return UserExceptionOut(
        event_id=row.event_id,
        occurred_at=utc_iso(row.occurred_at),
        received_at=utc_iso(row.received_at),
        user_id=row.user_id,
        authenticated=row.authenticated,
        account_type=row.account_type,
        account_label=row.account_label,
        phone=row.phone,
        source=row.source,
        module=row.module,
        kind=row.kind,
        severity=row.severity,
        error_code=row.error_code,
        reason=row.reason,
        request_id=row.request_id,
        session_id=row.session_id,
        method=row.method,
        route=row.route,
        status_code=row.status_code,
        app_version=row.app_version,
        client_build=row.client_build,
    )


@router.get("/user-exceptions/health", response_model=UserExceptionHealth)
def user_exception_health(
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    cutoff = retention_cutoff()
    retained, oldest = db.query(
        func.count(UserExceptionLog.id), func.min(UserExceptionLog.occurred_at),
    ).filter(UserExceptionLog.occurred_at >= cutoff).one()
    health = get_collector_health()
    return UserExceptionHealth(
        **health,
        retained=retained,
        oldest_retained_at=utc_iso(oldest),
    )


@router.get("/user-exceptions/summary", response_model=UserExceptionSummaryResponse)
def user_exception_summary(
    days: int = Query(7, ge=1, le=30),
    kind: Literal["system", "business", "all"] = Query("system"),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from collections import Counter

    now = datetime.utcnow()
    cutoff = max(retention_cutoff(now), now - timedelta(days=days))
    query = db.query(UserExceptionLog).filter(UserExceptionLog.occurred_at >= cutoff)
    if kind != "all":
        query = query.filter(UserExceptionLog.kind == kind)
    rows = query.all()

    buckets: dict[tuple[str, Optional[str]], dict] = {}
    for row in rows:
        try:
            parsed = json.loads(row.metadata_json or "{}")
            meta = parsed if isinstance(parsed, dict) else {}
        except (TypeError, ValueError):
            meta = {}
        stage_raw = meta.get("stage")
        stage = str(stage_raw).strip() if isinstance(stage_raw, str) and stage_raw.strip() else None
        key = (row.error_code, stage)
        bucket = buckets.get(key)
        if bucket is None:
            bucket = {
                "error_code": row.error_code,
                "stage": stage,
                "module": row.module,
                "severity": row.severity,
                "reason": row.reason,
                "count": 0,
                "users": set(),
                "last_seen": row.occurred_at,
                "offline": 0,
                "muted": 0,
                "platforms": Counter(),
                "versions": Counter(),
            }
            buckets[key] = bucket
        bucket["count"] += 1
        user_key = row.user_id or row.phone or f"anon:{row.event_id}"
        bucket["users"].add(user_key)
        if row.occurred_at and (bucket["last_seen"] is None or row.occurred_at > bucket["last_seen"]):
            bucket["last_seen"] = row.occurred_at
        if meta.get("online") is False:
            bucket["offline"] += 1
        if meta.get("device_muted") is True or row.error_code == "browser.audio.device_muted":
            bucket["muted"] += 1
        plat = meta.get("native_platform") or meta.get("platform")
        if isinstance(plat, str) and plat.strip():
            bucket["platforms"][plat.strip()] += 1
        ver = meta.get("client_version")
        if isinstance(ver, str) and ver.strip():
            bucket["versions"][ver.strip()] += 1

    ordered = sorted(
        buckets.values(),
        key=lambda b: (b["count"], b["last_seen"] or datetime.min),
        reverse=True,
    )
    groups = [
        UserExceptionSummaryGroup(
            error_code=b["error_code"],
            stage=b["stage"],
            module=b["module"],
            severity=b["severity"],
            reason=b["reason"],
            count=b["count"],
            users=len(b["users"]),
            last_seen=utc_iso(b["last_seen"]) or "",
            context=UserExceptionSummaryContext(
                offline=b["offline"],
                muted=b["muted"],
                platforms=dict(b["platforms"]),
                versions=[ver for ver, _ in b["versions"].most_common(3)],
            ),
        )
        for b in ordered
    ]
    return UserExceptionSummaryResponse(days=days, total_events=len(rows), groups=groups)


@router.get("/user-exceptions", response_model=UserExceptionList)
def list_user_exceptions(
    days: int = Query(7, ge=1, le=30),
    kind: Literal["system", "business", "all"] = Query("system"),
    severity: Optional[Literal["error", "warning", "info"]] = Query(None),
    source: Optional[Literal["server", "browser"]] = Query(None),
    module: Optional[str] = Query(None, max_length=32),
    q: Optional[str] = Query(None, max_length=120),
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    now = datetime.utcnow()
    cutoff = max(retention_cutoff(now), now - timedelta(days=days))
    filters = [UserExceptionLog.occurred_at >= cutoff]
    if severity:
        filters.append(UserExceptionLog.severity == severity)
    if source:
        filters.append(UserExceptionLog.source == source)
    if module:
        filters.append(UserExceptionLog.module == module.strip())
    needle = (q or "").strip()
    if needle:
        pattern = f"%{needle.lower()}%"
        filters.append(or_(
            func.lower(UserExceptionLog.user_id).like(pattern),
            func.lower(UserExceptionLog.account_label).like(pattern),
            func.lower(UserExceptionLog.phone).like(pattern),
            func.lower(UserExceptionLog.error_code).like(pattern),
        ))

    grouped = dict(
        db.query(UserExceptionLog.kind, func.count(UserExceptionLog.id))
        .filter(*filters)
        .group_by(UserExceptionLog.kind)
        .all()
    )
    query = db.query(UserExceptionLog).filter(*filters)
    if kind != "all":
        query = query.filter(UserExceptionLog.kind == kind)
    total = query.count()
    rows = (
        query.order_by(UserExceptionLog.occurred_at.desc(), UserExceptionLog.id.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )
    pages = (total + size - 1) // size
    return UserExceptionList(
        total=total,
        page=page,
        pages=pages,
        size=size,
        system_count=grouped.get("system", 0),
        business_count=grouped.get("business", 0),
        items=[_user_exception_out(row) for row in rows],
    )


@router.get("/user-exceptions/{event_id}", response_model=UserExceptionDetail)
def get_user_exception(
    event_id: str,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    row = db.query(UserExceptionLog).filter(
        UserExceptionLog.event_id == event_id,
        UserExceptionLog.occurred_at >= retention_cutoff(),
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="异常记录不存在")
    try:
        parsed = json.loads(row.metadata_json or "{}")
    except (TypeError, ValueError):
        parsed = {}
    metadata = sanitize_metadata(parsed if isinstance(parsed, dict) else {})
    return UserExceptionDetail(**_user_exception_out(row).model_dump(), metadata=metadata)


# ==================== 用户记录 ====================

USERS_LAST_SEEN_KEY = "admin.users.last_seen_at"


def _users_seen_cutoff(db: Session) -> tuple[datetime, Optional[str]]:
    """Return (cutoff_utc, stored_last_seen_iso). Before first visit, defaults to Shanghai today 00:00."""
    from app.models.app_setting import AppSetting
    from app.utils.activity import _as_utc_datetime, _shanghai_day_range

    row = db.query(AppSetting).filter(AppSetting.key == USERS_LAST_SEEN_KEY).first()
    if row and row.value:
        try:
            parsed = _as_utc_datetime(datetime.fromisoformat(row.value))
            return parsed, parsed.isoformat()
        except ValueError:
            pass
    today_start, _ = _shanghai_day_range(shanghai_today())
    return today_start, None


def _count_new_and_today_users(db: Session) -> tuple[int, int, int, Optional[str]]:
    from app.models.user import User
    from app.utils.activity import _as_utc_datetime, _shanghai_day_range

    cutoff, stored_iso = _users_seen_cutoff(db)
    today_start, _ = _shanghai_day_range(shanghai_today())
    created_rows = db.query(User.created_at).all()
    total = len(created_rows)
    new_count = 0
    today_count = 0
    for (created_at,) in created_rows:
        if created_at is None:
            continue
        ts = _as_utc_datetime(created_at)
        if ts > cutoff:
            new_count += 1
        if ts >= today_start:
            today_count += 1
    return total, new_count, today_count, stored_iso


@router.get("/users/new-summary", response_model=AdminUsersNewSummary)
def get_users_new_summary(
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员侧栏徽标：统计自上次查看用户管理以来新增的注册用户数。"""
    response.headers["Cache-Control"] = "no-store"
    total, new_count, today_count, last_seen_at = _count_new_and_today_users(db)
    return AdminUsersNewSummary(
        total=total,
        new_count=new_count,
        today_count=today_count,
        last_seen_at=last_seen_at,
    )


@router.post("/users/mark-seen")
def mark_users_seen(
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员进入用户管理页后推进已读水位，清空新增红点。"""
    from datetime import timezone
    from app.models.user import User
    from app.utils.activity import _as_utc_datetime

    response.headers["Cache-Control"] = "no-store"
    now_utc = datetime.now(timezone.utc)
    latest_created = db.query(func.max(User.created_at)).scalar()
    watermark = now_utc
    if latest_created is not None:
        latest_utc = _as_utc_datetime(latest_created)
        if latest_utc > watermark:
            watermark = latest_utc
    iso = watermark.isoformat()
    set_setting(db, USERS_LAST_SEEN_KEY, iso)
    db.commit()
    return {"last_seen_at": iso, "new_count": 0}


def _admin_users_now() -> datetime:
    """UTC snapshot timestamp for user analytics (overridable in tests)."""
    return datetime.now(timezone.utc)


def _pg_study_business_day_col(ts_col, *, tz_aware: Optional[bool] = None):
    from app.utils.activity import LATE_NIGHT_CUTOFF_HOUR

    is_tz_aware = (
        bool(getattr(getattr(ts_col, "type", None), "timezone", False))
        if tz_aware is None
        else bool(tz_aware)
    )
    local_ts = (
        func.timezone("Asia/Shanghai", ts_col)
        if is_tz_aware
        else func.timezone("Asia/Shanghai", func.timezone("UTC", ts_col))
    )
    return func.date(local_ts - text(f"INTERVAL '{LATE_NIGHT_CUTOFF_HOUR} hours'"))


def _track_last_active(
    bucket: dict[str, datetime],
    openid: str,
    ts: Optional[datetime],
    study_today_end: datetime,
) -> None:
    if ts is None:
        return
    from app.utils.activity import _as_utc_datetime

    utc_dt = _as_utc_datetime(ts)
    if utc_dt >= study_today_end:
        return
    prev = bucket.get(openid)
    if prev is None or utc_dt > _as_utc_datetime(prev):
        bucket[openid] = ts


def _load_activity_aggregates(db: Session, study_today: date, study_today_end: datetime):
    """Load per-user activity summaries across all 7 sources with 04:00-cutoff dates in O(1) queries."""
    from collections import defaultdict

    from sqlalchemy import case, select, union_all

    from app.models.camp import (
        CampAttempt,
        CampDayProgress,
        CampEnrollment,
        CampRoleplaySession,
    )
    from app.models.learn_session import LearnSession
    from app.models.quiz import QuizRecord
    from app.models.quota import ConversationSession
    from app.models.review_log import ReviewLog
    from app.models.speaking import SpeakingAttempt
    from app.utils.activity import (
        _as_utc_datetime,
        camp_progress_active_filter,
        camp_roleplay_active_filter,
        conversation_active_filter,
        conversation_activity_ts_col,
        is_active_conversation_session,
        study_business_date,
    )

    learns: dict[str, tuple[int, int, Optional[datetime]]] = {}
    quizzes: dict[str, tuple[int, Optional[datetime]]] = {}
    reviews: dict[str, int] = {}
    conv_sessions: dict[str, int] = {}
    active_dates_by_user: dict[str, set[date]] = defaultdict(set)
    last_active_at_by_user: dict[str, datetime] = {}

    camp_union = union_all(
        select(
            CampEnrollment.openid.label("openid"),
            CampAttempt.created_at.label("ts"),
        )
        .select_from(CampAttempt)
        .join(CampEnrollment, CampAttempt.enrollment_id == CampEnrollment.id)
        .where(CampAttempt.created_at.isnot(None)),
        select(
            CampEnrollment.openid.label("openid"),
            CampDayProgress.started_at.label("ts"),
        )
        .select_from(CampDayProgress)
        .join(CampEnrollment, CampDayProgress.enrollment_id == CampEnrollment.id)
        .where(camp_progress_active_filter(), CampDayProgress.started_at.isnot(None)),
        select(
            CampEnrollment.openid.label("openid"),
            CampDayProgress.completed_at.label("ts"),
        )
        .select_from(CampDayProgress)
        .join(CampEnrollment, CampDayProgress.enrollment_id == CampEnrollment.id)
        .where(camp_progress_active_filter(), CampDayProgress.completed_at.isnot(None)),
        select(
            CampEnrollment.openid.label("openid"),
            CampRoleplaySession.created_at.label("ts"),
        )
        .select_from(CampRoleplaySession)
        .join(CampEnrollment, CampRoleplaySession.enrollment_id == CampEnrollment.id)
        .where(camp_roleplay_active_filter(), CampRoleplaySession.created_at.isnot(None)),
        select(
            CampEnrollment.openid.label("openid"),
            CampRoleplaySession.ended_at.label("ts"),
        )
        .select_from(CampRoleplaySession)
        .join(CampEnrollment, CampRoleplaySession.enrollment_id == CampEnrollment.id)
        .where(camp_roleplay_active_filter(), CampRoleplaySession.ended_at.isnot(None)),
    ).subquery("camp_activity_union")

    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
    if is_pg:
        learn_day_col = _pg_study_business_day_col(LearnSession.created_at)
        for openid, day, cnt, secs, max_ts in (
            db.query(
                LearnSession.openid,
                learn_day_col,
                func.count(LearnSession.id),
                func.coalesce(func.sum(LearnSession.duration_seconds), 0),
                func.max(LearnSession.created_at),
            )
            .group_by(LearnSession.openid, learn_day_col)
            .all()
        ):
            prev_cnt, prev_secs, prev_max = learns.get(openid, (0, 0, None))
            best_ts = prev_max
            if max_ts is not None and (
                best_ts is None or _as_utc_datetime(max_ts) > _as_utc_datetime(best_ts)
            ):
                best_ts = max_ts
            learns[openid] = (prev_cnt + int(cnt), prev_secs + int(secs or 0), best_ts)
            if day is not None and day <= study_today:
                active_dates_by_user[openid].add(day)
            _track_last_active(last_active_at_by_user, openid, max_ts, study_today_end)

        quiz_day_col = _pg_study_business_day_col(QuizRecord.answered_at)
        for openid, day, cnt, max_ts in (
            db.query(
                QuizRecord.openid,
                quiz_day_col,
                func.count(QuizRecord.id),
                func.max(QuizRecord.answered_at),
            )
            .group_by(QuizRecord.openid, quiz_day_col)
            .all()
        ):
            prev_cnt, prev_max = quizzes.get(openid, (0, None))
            best_ts = prev_max
            if max_ts is not None and (
                best_ts is None or _as_utc_datetime(max_ts) > _as_utc_datetime(best_ts)
            ):
                best_ts = max_ts
            quizzes[openid] = (prev_cnt + int(cnt), best_ts)
            if day is not None and day <= study_today:
                active_dates_by_user[openid].add(day)
            _track_last_active(last_active_at_by_user, openid, max_ts, study_today_end)

        review_day_col = _pg_study_business_day_col(ReviewLog.reviewed_at)
        for openid, day, cnt, max_ts in (
            db.query(
                ReviewLog.openid,
                review_day_col,
                func.count(ReviewLog.id),
                func.max(ReviewLog.reviewed_at),
            )
            .group_by(ReviewLog.openid, review_day_col)
            .all()
        ):
            reviews[openid] = reviews.get(openid, 0) + int(cnt)
            if day is not None and day <= study_today:
                active_dates_by_user[openid].add(day)
            _track_last_active(last_active_at_by_user, openid, max_ts, study_today_end)

        conv_ts_col = conversation_activity_ts_col()
        conv_active = conversation_active_filter()
        conv_day_col = _pg_study_business_day_col(conv_ts_col, tz_aware=False)
        for openid, day, cnt, active_cnt, max_active_ts in (
            db.query(
                ConversationSession.openid,
                conv_day_col,
                func.count(ConversationSession.id),
                func.sum(case((conv_active, 1), else_=0)),
                func.max(case((conv_active, conv_ts_col), else_=None)),
            )
            .filter(ConversationSession.status.in_(("settled", "settled_unverified")))
            .group_by(ConversationSession.openid, conv_day_col)
            .all()
        ):
            conv_sessions[openid] = conv_sessions.get(openid, 0) + int(cnt or 0)
            if int(active_cnt or 0) > 0:
                if day is not None and day <= study_today:
                    active_dates_by_user[openid].add(day)
                _track_last_active(last_active_at_by_user, openid, max_active_ts, study_today_end)

        camp_day_col = _pg_study_business_day_col(camp_union.c.ts, tz_aware=False)
        for openid, day, max_ts in (
            db.query(
                camp_union.c.openid,
                camp_day_col,
                func.max(camp_union.c.ts),
            )
            .group_by(camp_union.c.openid, camp_day_col)
            .all()
        ):
            if day is not None and day <= study_today:
                active_dates_by_user[openid].add(day)
            _track_last_active(last_active_at_by_user, openid, max_ts, study_today_end)

        speaking_day_col = _pg_study_business_day_col(SpeakingAttempt.created_at)
        for openid, day, max_ts in (
            db.query(
                SpeakingAttempt.openid,
                speaking_day_col,
                func.max(SpeakingAttempt.created_at),
            )
            .filter(
                SpeakingAttempt.status == "ready",
                SpeakingAttempt.created_at.isnot(None),
            )
            .group_by(SpeakingAttempt.openid, speaking_day_col)
            .all()
        ):
            if day is not None and day <= study_today:
                active_dates_by_user[openid].add(day)
            _track_last_active(last_active_at_by_user, openid, max_ts, study_today_end)

        return learns, quizzes, reviews, conv_sessions, active_dates_by_user, last_active_at_by_user

    learn_agg: dict[str, list] = {}
    for openid, duration_seconds, created_at in db.query(
        LearnSession.openid, LearnSession.duration_seconds, LearnSession.created_at,
    ).all():
        entry = learn_agg.setdefault(openid, [0, 0, None])
        entry[0] += 1
        entry[1] += int(duration_seconds or 0)
        if created_at is not None:
            utc_dt = _as_utc_datetime(created_at)
            if entry[2] is None or utc_dt > _as_utc_datetime(entry[2]):
                entry[2] = created_at
            if utc_dt < study_today_end:
                active_dates_by_user[openid].add(study_business_date(utc_dt))
                _track_last_active(last_active_at_by_user, openid, created_at, study_today_end)
    learns = {openid: (v[0], v[1], v[2]) for openid, v in learn_agg.items()}

    quiz_agg: dict[str, list] = {}
    for openid, answered_at in db.query(QuizRecord.openid, QuizRecord.answered_at).all():
        entry = quiz_agg.setdefault(openid, [0, None])
        entry[0] += 1
        if answered_at is not None:
            utc_dt = _as_utc_datetime(answered_at)
            if entry[1] is None or utc_dt > _as_utc_datetime(entry[1]):
                entry[1] = answered_at
            if utc_dt < study_today_end:
                active_dates_by_user[openid].add(study_business_date(utc_dt))
                _track_last_active(last_active_at_by_user, openid, answered_at, study_today_end)
    quizzes = {openid: (v[0], v[1]) for openid, v in quiz_agg.items()}

    for openid, reviewed_at in db.query(ReviewLog.openid, ReviewLog.reviewed_at).all():
        reviews[openid] = reviews.get(openid, 0) + 1
        if reviewed_at is not None:
            utc_dt = _as_utc_datetime(reviewed_at)
            if utc_dt < study_today_end:
                active_dates_by_user[openid].add(study_business_date(utc_dt))
                _track_last_active(last_active_at_by_user, openid, reviewed_at, study_today_end)

    for session in (
        db.query(ConversationSession)
        .filter(ConversationSession.status.in_(("settled", "settled_unverified")))
        .all()
    ):
        conv_sessions[session.openid] = conv_sessions.get(session.openid, 0) + 1
        if not is_active_conversation_session(session):
            continue
        ts = (
            session.voice_connected_at
            or session.started_at
            or session.ended_at
            or session.settled_at
            or session.token_issued_at
        )
        if ts is not None:
            utc_dt = _as_utc_datetime(ts)
            if utc_dt < study_today_end:
                active_dates_by_user[session.openid].add(study_business_date(utc_dt))
                _track_last_active(last_active_at_by_user, session.openid, ts, study_today_end)

    for openid, ts in db.query(camp_union.c.openid, camp_union.c.ts).all():
        if ts is not None:
            utc_dt = _as_utc_datetime(ts)
            if utc_dt < study_today_end:
                active_dates_by_user[openid].add(study_business_date(utc_dt))
                _track_last_active(last_active_at_by_user, openid, ts, study_today_end)

    for openid, created_at in (
        db.query(SpeakingAttempt.openid, SpeakingAttempt.created_at)
        .filter(
            SpeakingAttempt.status == "ready",
            SpeakingAttempt.created_at.isnot(None),
        )
        .all()
    ):
        utc_dt = _as_utc_datetime(created_at)
        if utc_dt < study_today_end:
            active_dates_by_user[openid].add(study_business_date(utc_dt))
            _track_last_active(last_active_at_by_user, openid, created_at, study_today_end)

    return learns, quizzes, reviews, conv_sessions, active_dates_by_user, last_active_at_by_user


def _platform_search_tokens(platform: Optional[str]) -> str:
    if platform == "ios":
        return "ios"
    if platform == "android":
        return "android"
    if platform == "web":
        return "web"
    if platform == "wechat":
        return "wechat 小程序"
    return "历史未知 unknown"


def _matches_user_version(
    item: AdminUserOut,
    version_filter: str,
    app_ver: Optional[str],
) -> bool:
    cv = item.client_version
    has_any = bool(cv and (cv.native_version or cv.ota_version or cv.web_version))
    target_web = app_ver or (cv.target_ota_version if cv else None)
    is_out_native = bool(cv and cv.native_latest is False)
    is_out_ota = bool(
        cv and (
            cv.ota_latest is False
            or (
                not cv.native_version
                and not cv.ota_version
                and cv.web_version
                and target_web
                and cv.web_version != target_web
            )
        )
    )
    if version_filter == "outdated_native":
        return is_out_native
    if version_filter == "outdated_ota":
        return is_out_ota
    if version_filter == "pending_report":
        return not has_any
    if version_filter == "latest":
        return has_any and not is_out_native and not is_out_ota
    return True


def _classify_quota_bucket(item: AdminUserOut) -> str:
    if not item.quota_initialized:
        return "uninitialized"
    if item.balance_seconds == 0:
        return "zero"
    if item.balance_seconds < 300:
        return "low"
    if item.balance_seconds < 1800:
        return "mid"
    return "high"


def _compute_retention_cohorts(
    reg_dates_by_user: dict[str, date],
    active_dates_by_user: dict[str, set[date]],
    today: date,
) -> list[AdminRetentionCohortRow]:
    cohorts: list[AdminRetentionCohortRow] = []
    for offset in range(7, 0, -1):
        cohort_day = today - timedelta(days=offset)
        cohort_openids = [oid for oid, rday in reg_dates_by_user.items() if rday == cohort_day]
        size = len(cohort_openids)

        def _window_stats(days_after: int) -> tuple[Optional[int], Optional[int]]:
            target_day = cohort_day + timedelta(days=days_after)
            if target_day > today:
                return None, None
            retained = sum(
                1 for oid in cohort_openids
                if target_day in active_dates_by_user.get(oid, ())
            )
            rate = round((retained * 100) / size) if size > 0 else None
            return retained, rate

        d1_count, d1_rate = _window_stats(1)
        d3_count, d3_rate = _window_stats(3)
        d7_count, d7_rate = _window_stats(7)
        cohorts.append(AdminRetentionCohortRow(
            date=cohort_day.isoformat(),
            size=size,
            d1_count=d1_count,
            d1_rate=d1_rate,
            d3_count=d3_count,
            d3_rate=d3_rate,
            d7_count=d7_count,
            d7_rate=d7_rate,
        ))
    return cohorts


def _filter_admin_users(
    items: list[AdminUserOut],
    *,
    app_ver: Optional[str],
    q: Optional[str] = None,
    only_new: bool = False,
    activity: Optional[str] = None,
    streak: Optional[str] = None,
    platform: Optional[str] = None,
    difficulty: Optional[str] = None,
    version: Optional[str] = None,
    has_conversation: Optional[str] = None,
    quota_bucket: Optional[str] = None,
    reminder: Optional[str] = None,
    survey: Optional[str] = None,
) -> list[AdminUserOut]:
    needle = (q or "").strip().lower()
    result: list[AdminUserOut] = []
    for item in items:
        if only_new and not item.is_new:
            continue
        if activity == "registered_today" and not item.registered_today:
            continue
        if activity == "checked_in_today" and not item.checked_in_today:
            continue
        if activity == "active_today" and not item.active_today:
            continue
        if activity == "active_7d" and not item.active_7d:
            continue
        if activity == "dormant" and item.active_7d:
            continue

        if streak == "0" and item.active_streak_days != 0:
            continue
        if streak == "1" and item.active_streak_days != 1:
            continue
        if streak == "2_6" and not (2 <= item.active_streak_days <= 6):
            continue
        if streak == "2_plus" and item.active_streak_days < 2:
            continue
        if streak == "7_plus" and item.active_streak_days < 7:
            continue

        if platform == "unknown":
            if item.register_platform is not None:
                continue
        elif platform in ("ios", "android", "web", "wechat"):
            if (
                item.register_platform != platform
                and item.last_study_platform != platform
                and platform not in item.study_platforms
            ):
                continue

        if difficulty == "unset":
            if item.difficulty_preference:
                continue
        elif difficulty in DIFFICULTIES:
            if item.difficulty_preference != difficulty:
                continue

        if version and version != "all" and not _matches_user_version(item, version, app_ver):
            continue

        if has_conversation == "yes" and item.conversation_seconds <= 0:
            continue
        if has_conversation == "no" and item.conversation_seconds > 0:
            continue

        if quota_bucket and quota_bucket != "all" and _classify_quota_bucket(item) != quota_bucket:
            continue

        if reminder == "on" and not item.reminder_settings.reminder_enabled:
            continue
        if reminder == "off" and item.reminder_settings.reminder_enabled:
            continue
        if reminder == "denied" and item.reminder_settings.permission_state != "denied":
            continue

        if survey == "completed" and not item.survey_completed:
            continue
        if survey == "skipped" and not item.survey_skipped:
            continue
        if survey == "pending" and (item.survey_completed or item.survey_skipped):
            continue

        if needle:
            cv = item.client_version
            study_tokens = " ".join(_platform_search_tokens(p) for p in item.study_platforms)
            ver_tokens = " ".join(
                tok for tok in (
                    cv.native_version if cv else None,
                    cv.ota_version if cv else None,
                    cv.web_version if cv else None,
                )
                if tok
            )
            haystack = " ".join(
                part for part in (
                    item.phone or "",
                    item.email or "",
                    item.account_label,
                    item.openid,
                    item.nickname,
                    _platform_search_tokens(item.register_platform),
                    study_tokens,
                    ver_tokens,
                )
                if part
            ).lower()
            if needle not in haystack:
                continue

        result.append(item)
    return result


def _sort_admin_users(
    items: list[AdminUserOut],
    sort_by: Optional[str],
    sort_dir: Literal["asc", "desc"],
) -> list[AdminUserOut]:
    if not sort_by:
        return items
    reverse = sort_dir == "desc"

    def _iso_key(val: Optional[str]) -> Optional[str]:
        return val or None

    def _nullable_sort(key_fn):
        present = [item for item in items if key_fn(item) is not None]
        missing = [item for item in items if key_fn(item) is None]
        present.sort(key=key_fn, reverse=reverse)
        return present + missing

    if sort_by == "created_at":
        return _nullable_sort(lambda item: _iso_key(item.created_at))
    if sort_by == "last_active":
        return _nullable_sort(
            lambda item: (
                item.last_active_at
                or (f"{item.last_active_date}T00:00:00Z" if item.last_active_date else None)
                or item.last_learn_at
                or (f"{item.last_study_date}T00:00:00Z" if item.last_study_date else None)
            ),
        )
    if sort_by == "avg_mastery":
        return _nullable_sort(lambda item: item.avg_mastery)
    if sort_by == "difficulty":
        rank_map = {"beginner": 1, "intermediate": 2, "advanced": 3}
        return _nullable_sort(lambda item: rank_map.get(item.difficulty_preference or ""))

    numeric_keys = {
        "active_streak_days": lambda item: item.active_streak_days,
        "learned_items": lambda item: item.learned_items,
        "balance_seconds": lambda item: item.balance_seconds,
        "conversation_seconds": lambda item: item.conversation_seconds,
    }
    key_fn = numeric_keys.get(sort_by)
    if key_fn is None:
        return items
    return sorted(items, key=key_fn, reverse=reverse)


def _build_admin_users_snapshot(
    db: Session,
    *,
    trend_days: int = 14,
    load_notifications: bool = True,
    include_breakdowns: bool = False,
) -> dict:
    """Aggregate per-user metrics and dashboard summaries in O(1) SQL queries."""
    from collections import Counter, defaultdict

    from sqlalchemy import func

    from app.config import get_settings
    from app.models.checkin import LearningCheckIn
    from app.models.quota import ConversationSession, UserQuota
    from app.models.user import User, UserAchievement, UserProgress
    from app.routers.app_release import (
        _load_release_config,
        _parse_semver,
        _semver_gte,
        _semver_lt,
    )
    from app.schemas.admin import AdminUserClientVersion
    from app.utils.activity import (
        _as_utc_datetime,
        _calculate_active_streak_days,
        _shanghai_date,
        _shanghai_day_range,
        _study_business_day_range,
        study_business_date,
    )
    from app.utils.client_platform import normalize_platform, parse_study_platforms
    from app.utils.memory_projection import memory_enabled, public_memory_summaries
    from app.utils.publication import visible_before
    from app.utils.reminder_plan import (
        get_user_reminder_settings,
        load_recent_received_notifications,
    )

    def _effective_target_native(release_cfg, platform_name: Optional[str]) -> tuple[Optional[str], Optional[int]]:
        native_cfg = release_cfg.ios if platform_name == "ios" else release_cfg.android if platform_name == "android" else None
        best_ver = native_cfg.latest_version if native_cfg else None
        best_build = native_cfg.latest_build if native_cfg else None
        if release_cfg.ota is not None:
            ota_min_ver = release_cfg.ota.min_native_version
            ota_min_build = release_cfg.ota.min_native_build
            if best_ver is None or _parse_semver(ota_min_ver) > _parse_semver(best_ver):
                best_ver = ota_min_ver
            if best_build is None or ota_min_build > best_build:
                best_build = ota_min_build
        return best_ver, best_build

    def _is_native_latest(
        ver: Optional[str],
        build: Optional[int],
        target_ver: Optional[str],
        target_build: Optional[int],
    ) -> Optional[bool]:
        if not ver or not target_ver:
            return None
        if _semver_lt(ver, target_ver):
            return False
        if _parse_semver(ver) == _parse_semver(target_ver) and target_build is not None:
            if build is None:
                return None
            return build >= target_build
        return True

    release_cfg = _load_release_config(db)
    app_ver = get_settings().APP_VERSION
    target_ota_version = release_cfg.ota.version if release_cfg.ota is not None else app_ver
    ios_target_ver, ios_target_build = _effective_target_native(release_cfg, "ios")
    android_target_ver, android_target_build = _effective_target_native(release_cfg, "android")
    latest_ios_label = (
        f"{ios_target_ver} ({ios_target_build})" if ios_target_ver and ios_target_build is not None else ios_target_ver
    )
    latest_android_label = (
        f"{android_target_ver} ({android_target_build})" if android_target_ver and android_target_build is not None else android_target_ver
    )

    now = _admin_users_now()
    today = _shanghai_date(now)
    yesterday = today - timedelta(days=1)
    day_7_start = today - timedelta(days=6)
    day_30_start = today - timedelta(days=29)
    trend_start = today - timedelta(days=trend_days - 1)
    _, today_end = _shanghai_day_range(today)

    study_today = study_business_date(now)
    study_yesterday = study_today - timedelta(days=1)
    study_7_start = study_today - timedelta(days=6)
    _, study_today_end = _study_business_day_range(study_today)

    checkin_today = visible_before(now)
    checkin_yesterday = checkin_today - timedelta(days=1)
    checkin_7_start = checkin_today - timedelta(days=6)

    cutoff, stored_iso = _users_seen_cutoff(db)
    users = db.query(User).order_by(User.created_at.desc()).all()
    user_identities = [(u.openid, u.email) for u in users]

    difficulty_counts = {tier: 0 for tier in DIFFICULTIES}
    scenario_counts = {key: 0 for key in LEARNING_SCENARIOS}

    if not users:
        daily_trend = [
            AdminDailyMetricPoint(date=(today - timedelta(days=offset)).isoformat())
            for offset in range(trend_days - 1, -1, -1)
        ]
        return {
            "now": now,
            "app_ver": app_ver,
            "total": 0,
            "user_identities": [],
            "new_count": 0,
            "today_count": 0,
            "last_seen_at": stored_iso,
            "survey_summary": AdminSurveySummary(
                total_users=0,
                completed_count=0,
                skipped_count=0,
                pending_count=0,
                difficulty_counts=difficulty_counts,
                scenario_counts=scenario_counts,
            ),
            "dashboard": AdminUsersDashboard(
                as_of_date=today.isoformat(),
                checkin_date=checkin_today.isoformat(),
                app_version=app_ver,
                latest_ota_version=target_ota_version,
                latest_ios_native=latest_ios_label,
                latest_android_native=latest_android_label,
                daily_trend=daily_trend,
            ),
            "items": [],
            "retention_cohorts": _compute_retention_cohorts({}, {}, today) if include_breakdowns else [],
            "activity_breakdown": AdminActivityBreakdown(),
            "streak_breakdown": AdminStreakBreakdown(),
            "version_health": AdminVersionHealth(),
            "quota_buckets": AdminQuotaBuckets(),
        }

    if memory_enabled(db):
        # Learning metrics intentionally share PUBLIC course scope; editorial inventory is separate.
        progress = public_memory_summaries(db, now=now)
    else:
        progress = {
            row[0]: row[1:]
            for row in db.query(
                UserProgress.openid, func.count(UserProgress.id), func.avg(UserProgress.mastery),
            ).group_by(UserProgress.openid).all()
        }

    learns, quizzes, reviews, conv_sessions, active_dates_by_user, last_active_at_by_user = (
        _load_activity_aggregates(db, study_today, study_today_end)
    )
    achievements = dict(
        db.query(UserAchievement.openid, func.count(UserAchievement.id))
        .group_by(UserAchievement.openid)
        .all()
    )
    quota_balances: dict[str, int] = {}
    quota_consumed: dict[str, int] = {}
    for openid, balance_seconds, consumed_seconds in (
        db.query(UserQuota.openid, UserQuota.balance_seconds, UserQuota.consumed_seconds).all()
    ):
        quota_balances[openid] = int(balance_seconds or 0)
        quota_consumed[openid] = int(consumed_seconds or 0)

    checkin_dates_by_user: dict[str, set[date]] = defaultdict(set)
    checkins_by_date: Counter[date] = Counter()
    checkin_rows = (
        db.query(LearningCheckIn.openid, LearningCheckIn.local_date, LearningCheckIn.created_at)
        .all()
    )
    for openid, local_date, checkin_created_at in checkin_rows:
        if local_date is not None and local_date <= checkin_today:
            checkin_dates_by_user[openid].add(local_date)
            checkins_by_date[local_date] += 1
        if checkin_created_at is not None:
            utc_dt = _as_utc_datetime(checkin_created_at)
            if utc_dt < study_today_end:
                active_dates_by_user[openid].add(study_business_date(utc_dt))
                _track_last_active(last_active_at_by_user, openid, checkin_created_at, study_today_end)

    def _iso(value):
        return utc_iso(value)

    enabled_openids = [
        u.openid for u in users if bool(getattr(u, "reminder_enabled", False))
    ]
    recent_notifs_by_user = (
        load_recent_received_notifications(db, enabled_openids, now=now, limit_per_user=2)
        if load_notifications
        else {}
    )

    items: list[AdminUserOut] = []
    reg_dates_by_user: dict[str, date] = {}
    new_count = 0
    today_count = 0
    new_yesterday = 0
    new_7d = 0
    new_30d = 0
    checked_in_today = 0
    checked_in_yesterday = 0
    checked_in_7d_users = 0
    total_checkin_users = 0
    active_today = 0
    active_yesterday = 0
    active_7d = 0
    streak_2_plus_users = 0
    streak_3_plus_users = 0
    streak_7_plus_users = 0
    max_active_streak = 0
    new_users_by_date: Counter[date] = Counter()
    active_users_by_date: Counter[date] = Counter()

    completed_count = 0
    skipped_count = 0
    pending_count = 0
    register_platform_counts = {"ios": 0, "android": 0, "web": 0, "unknown": 0}
    study_platform_counts = {"ios": 0, "android": 0, "web": 0}
    total_conversation_seconds = 0
    conversation_users = 0
    outdated_native_users = 0
    outdated_ota_users = 0

    for user in users:
        identity = admin_user_identity(user.openid, email=user.email)
        created_utc = _as_utc_datetime(user.created_at) if user.created_at is not None else None
        is_new = bool(created_utc is not None and created_utc > cutoff)
        if is_new:
            new_count += 1
        registered_today_flag = False
        if created_utc is not None and created_utc < today_end:
            reg_day = _shanghai_date(created_utc)
            reg_dates_by_user[user.openid] = reg_day
            new_users_by_date[reg_day] += 1
            if reg_day == today:
                today_count += 1
                registered_today_flag = True
            if reg_day == yesterday:
                new_yesterday += 1
            if day_7_start <= reg_day <= today:
                new_7d += 1
            if day_30_start <= reg_day <= today:
                new_30d += 1

        user_checkins = checkin_dates_by_user.get(user.openid, set())
        user_checked_in_today = checkin_today in user_checkins
        user_checkin_days = len(user_checkins)
        if user_checked_in_today:
            checked_in_today += 1
        if checkin_yesterday in user_checkins:
            checked_in_yesterday += 1
        if any(checkin_7_start <= day <= checkin_today for day in user_checkins):
            checked_in_7d_users += 1
        if user_checkin_days > 0:
            total_checkin_users += 1

        user_active_dates = active_dates_by_user.get(user.openid, set())
        user_active_streak = _calculate_active_streak_days(user_active_dates, now)
        user_active_today = study_today in user_active_dates
        user_active_7d = any(study_7_start <= day <= study_today for day in user_active_dates)
        if user_active_today:
            active_today += 1
        if study_yesterday in user_active_dates:
            active_yesterday += 1
        if user_active_7d:
            active_7d += 1
        if user_active_streak >= 2:
            streak_2_plus_users += 1
        if user_active_streak >= 3:
            streak_3_plus_users += 1
        if user_active_streak >= 7:
            streak_7_plus_users += 1
        if user_active_streak > max_active_streak:
            max_active_streak = user_active_streak
        for day in user_active_dates:
            if trend_start <= day <= today:
                active_users_by_date[day] += 1

        scenarios = parse_learning_scenarios(user.learning_scenarios)
        has_survey = (user.survey_version == CURRENT_SURVEY_VERSION)
        survey_skipped = bool(has_survey and user.survey_skipped)
        survey_completed = bool(has_survey and not survey_skipped)
        if survey_completed:
            completed_count += 1
            difficulty_counts[normalize_difficulty(user.difficulty_preference)] += 1
            for sc in scenarios:
                if sc in scenario_counts:
                    scenario_counts[sc] += 1
        elif survey_skipped:
            skipped_count += 1
        else:
            pending_count += 1

        reg_platform = normalize_platform(user.register_platform)
        if reg_platform is None and user.openid == "web_owner":
            reg_platform = "web"
        if reg_platform in register_platform_counts:
            register_platform_counts[reg_platform] += 1
        elif reg_platform is not None:
            register_platform_counts[reg_platform] = register_platform_counts.get(reg_platform, 0) + 1
        else:
            register_platform_counts["unknown"] += 1

        last_study = normalize_platform(user.last_study_platform)
        study_list = parse_study_platforms(user.study_platforms, last_platform=last_study)
        for sp in study_list:
            if sp in study_platform_counts:
                study_platform_counts[sp] += 1

        conv_secs = quota_consumed.get(user.openid, 0)
        conv_cnt = conv_sessions.get(user.openid, 0)
        total_conversation_seconds += conv_secs
        if conv_secs > 0:
            conversation_users += 1

        rem_cfg = get_user_reminder_settings(user)
        rem_enabled = bool(rem_cfg["reminder_enabled"])
        user_recent_notifs = (
            [
                AdminUserNotificationItem(
                    kind=n.kind,
                    title=n.title,
                    body=n.body,
                    sent_at=_iso(n.scheduled_at) or "",
                    platform=n.platform,
                )
                for n in recent_notifs_by_user.get(user.openid, [])
            ]
            if (load_notifications and rem_enabled)
            else []
        )

        last_client_plat = normalize_platform(getattr(user, "last_client_platform", None))
        native_plat = normalize_platform(getattr(user, "client_native_platform", None))
        native_ver = getattr(user, "client_native_version", None)
        native_build = getattr(user, "client_native_build", None)
        ota_ver = getattr(user, "client_ota_version", None)
        web_ver = getattr(user, "client_web_version", None)
        ver_updated_at = _iso(getattr(user, "client_version_updated_at", None))
        effective_native_plat = native_plat or (reg_platform if reg_platform in ("ios", "android") else last_study if last_study in ("ios", "android") else None)
        target_native_ver, target_native_build = (
            (ios_target_ver, ios_target_build)
            if effective_native_plat == "ios"
            else (android_target_ver, android_target_build)
            if effective_native_plat == "android"
            else (None, None)
        )
        native_latest = _is_native_latest(native_ver, native_build, target_native_ver, target_native_build)
        ota_latest = _semver_gte(ota_ver, target_ota_version) if (ota_ver and target_ota_version) else None
        if native_latest is False:
            outdated_native_users += 1
        if ota_latest is False:
            outdated_ota_users += 1

        user_last_active_date = max(user_active_dates) if user_active_dates else user.last_study_date
        user_last_active_at = last_active_at_by_user.get(user.openid)
        items.append(AdminUserOut(
            user_id=user.openid,
            openid=mask_openid(user.openid),
            phone=identity["phone"],
            email=identity["email"],
            account_type=identity["account_type"],
            account_label=identity["account_label"],
            difficulty_preference=user.difficulty_preference,
            balance_seconds=quota_balances.get(user.openid, 0),
            conversation_seconds=conv_secs,
            conversation_sessions=conv_cnt,
            register_platform=reg_platform,
            last_study_platform=last_study,
            study_platforms=study_list,
            nickname=user.nickname or "",
            created_at=_iso(user.created_at),
            study_streak=user.study_streak or 0,
            total_study_days=max(user.total_study_days or 0, len(user_active_dates)),
            last_study_date=str(user.last_study_date) if user.last_study_date else None,
            last_active_date=str(user_last_active_date) if user_last_active_date else None,
            last_active_at=_iso(user_last_active_at),
            learned_items=progress.get(user.openid, (0, None))[0],
            avg_mastery=(
                round(progress[user.openid][1], 1)
                if user.openid in progress and progress[user.openid][1] is not None else None
            ),
            learn_sessions=learns.get(user.openid, (0, 0, None))[0],
            learn_seconds=learns.get(user.openid, (0, 0, None))[1],
            last_learn_at=_iso(learns.get(user.openid, (0, 0, None))[2]),
            quiz_answers=quizzes.get(user.openid, (0, None))[0],
            last_quiz_at=_iso(quizzes.get(user.openid, (0, None))[1]),
            review_count=reviews.get(user.openid, 0),
            achievements=achievements.get(user.openid, 0),
            is_new=is_new,
            quota_initialized=(user.openid in quota_balances),
            learning_scenarios=scenarios,
            survey_completed=survey_completed,
            survey_skipped=survey_skipped,
            checked_in_today=user_checked_in_today,
            checkin_days=user_checkin_days,
            active_streak_days=user_active_streak,
            active_today=user_active_today,
            active_7d=user_active_7d,
            registered_today=registered_today_flag,
            reminder_settings=AdminUserReminderPrefs(
                reminder_enabled=rem_enabled,
                morning_reminder_enabled=bool(rem_cfg["morning_reminder_enabled"]),
                evening_nudge_enabled=bool(rem_cfg["evening_nudge_enabled"]),
                evening_nudge_time=str(rem_cfg["evening_nudge_time"]),
                ai_practice_reminder_enabled=bool(rem_cfg["ai_practice_reminder_enabled"]),
                permission_state=getattr(user, "reminder_permission", None),
            ),
            recent_notifications=user_recent_notifs,
            client_version=AdminUserClientVersion(
                last_platform=last_client_plat,
                native_platform=native_plat,
                native_version=native_ver,
                native_build=native_build,
                native_latest=native_latest,
                target_native_version=target_native_ver,
                target_native_build=target_native_build,
                ota_version=ota_ver,
                ota_latest=ota_latest,
                target_ota_version=target_ota_version,
                web_version=web_ver,
                updated_at=ver_updated_at,
            ),
        ))

    daily_trend = [
        AdminDailyMetricPoint(
            date=trend_day.isoformat(),
            new_users=new_users_by_date[trend_day],
            checkins=checkins_by_date[trend_day],
            active_users=active_users_by_date[trend_day],
        )
        for offset in range(trend_days - 1, -1, -1)
        for trend_day in (today - timedelta(days=offset),)
    ]

    survey_summary = AdminSurveySummary(
        total_users=len(items),
        completed_count=completed_count,
        skipped_count=skipped_count,
        pending_count=pending_count,
        difficulty_counts=difficulty_counts,
        scenario_counts=scenario_counts,
    )
    dashboard = AdminUsersDashboard(
        as_of_date=today.isoformat(),
        checkin_date=checkin_today.isoformat(),
        total_users=len(items),
        new_today=today_count,
        new_yesterday=new_yesterday,
        new_7d=new_7d,
        new_30d=new_30d,
        checked_in_today=checked_in_today,
        checked_in_yesterday=checked_in_yesterday,
        checked_in_7d_users=checked_in_7d_users,
        total_checkin_users=total_checkin_users,
        active_today=active_today,
        active_yesterday=active_yesterday,
        active_7d=active_7d,
        streak_2_plus_users=streak_2_plus_users,
        streak_3_plus_users=streak_3_plus_users,
        streak_7_plus_users=streak_7_plus_users,
        max_active_streak=max_active_streak,
        register_platform_counts=register_platform_counts,
        study_platform_counts=study_platform_counts,
        total_conversation_seconds=total_conversation_seconds,
        conversation_users=conversation_users,
        reminder_enabled_users=len(enabled_openids),
        app_version=app_ver,
        latest_ota_version=target_ota_version,
        latest_ios_native=latest_ios_label,
        latest_android_native=latest_android_label,
        outdated_native_users=outdated_native_users,
        outdated_ota_users=outdated_ota_users,
        daily_trend=daily_trend,
    )

    activity_breakdown = AdminActivityBreakdown()
    streak_breakdown = AdminStreakBreakdown()
    version_health = AdminVersionHealth()
    quota_buckets = AdminQuotaBuckets()
    retention_cohorts: list[AdminRetentionCohortRow] = []

    if include_breakdowns:
        for item in items:
            if item.active_today:
                activity_breakdown.active_today += 1
            elif item.active_7d:
                activity_breakdown.active_7d_only += 1
            else:
                activity_breakdown.dormant += 1

            if item.active_streak_days == 0:
                streak_breakdown.zero += 1
            elif item.active_streak_days == 1:
                streak_breakdown.one += 1
            elif item.active_streak_days <= 6:
                streak_breakdown.two_to_six += 1
            else:
                streak_breakdown.seven_plus += 1

            if _matches_user_version(item, "outdated_native", app_ver):
                version_health.outdated_native += 1
            if _matches_user_version(item, "outdated_ota", app_ver):
                version_health.outdated_ota += 1
            if _matches_user_version(item, "pending_report", app_ver):
                version_health.pending_report += 1
            if _matches_user_version(item, "latest", app_ver):
                version_health.latest += 1

            bucket = _classify_quota_bucket(item)
            setattr(quota_buckets, bucket, getattr(quota_buckets, bucket) + 1)

        retention_cohorts = _compute_retention_cohorts(reg_dates_by_user, active_dates_by_user, today)

    return {
        "now": now,
        "app_ver": app_ver,
        "total": len(items),
        "user_identities": user_identities,
        "new_count": new_count,
        "today_count": today_count,
        "last_seen_at": stored_iso,
        "survey_summary": survey_summary,
        "dashboard": dashboard,
        "items": items,
        "retention_cohorts": retention_cohorts,
        "activity_breakdown": activity_breakdown,
        "streak_breakdown": streak_breakdown,
        "version_health": version_health,
        "quota_buckets": quota_buckets,
    }


@router.get("/users/analytics", response_model=AdminUsersAnalyticsResponse)
def get_users_analytics(
    days: int = Query(default=14, ge=7, le=30),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """用户运营分析聚合接口（多日趋势、D1/D3/D7 留存队列及各维度分层）。"""
    from app.utils.account_deletion import build_admin_deletion_summary, compute_account_hash

    snap = _build_admin_users_snapshot(
        db,
        trend_days=days,
        load_notifications=False,
        include_breakdowns=True,
    )
    active_hashes = {
        compute_account_hash(openid, email=email)
        for openid, email in snap["user_identities"]
    }
    deletion_summary, _, _ = build_admin_deletion_summary(
        db,
        now_utc=snap["now"],
        trend_days=days,
        active_hashes=active_hashes,
    )
    return AdminUsersAnalyticsResponse(
        days=days,
        total=snap["total"],
        new_count=snap["new_count"],
        today_count=snap["today_count"],
        last_seen_at=snap["last_seen_at"],
        dashboard=snap["dashboard"],
        survey_summary=snap["survey_summary"],
        retention_cohorts=snap["retention_cohorts"],
        activity_breakdown=snap["activity_breakdown"],
        streak_breakdown=snap["streak_breakdown"],
        version_health=snap["version_health"],
        quota_buckets=snap["quota_buckets"],
        deletion_summary=AdminAccountDeletionSummary(**deletion_summary),
    )


@router.get("/users/deletions", response_model=AdminAccountDeletionListResponse)
def list_user_deletions(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    days: Optional[int] = Query(default=None, ge=1, le=365),
    reason: Optional[str] = Query(default=None, max_length=64),
    has_feedback: Optional[Literal["all", "yes", "no"]] = Query(default=None),
    platform: Optional[str] = Query(default=None, max_length=24),
    q: Optional[str] = Query(default=None, max_length=80),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """自主注销账号运营统计与可筛选明细列表（按注销时间倒序）。"""
    from app.utils.account_deletion import (
        DELETION_REASON_LABELS,
        build_admin_deletion_summary,
        parse_deletion_reasons,
    )
    from app.utils.activity import _as_utc_datetime, _shanghai_date
    from app.utils.client_platform import normalize_platform

    now = _admin_users_now()
    summary_dict, rows, active_hashes = build_admin_deletion_summary(
        db,
        now_utc=now,
        trend_days=min(max(days or 14, 7), 30),
    )

    today = _shanghai_date(_as_utc_datetime(now))
    day_cutoff = today - timedelta(days=days - 1) if days is not None else None
    reason_filter = (reason or "").strip() or None
    platform_filter = (platform or "").strip().lower() or None
    keyword = (q or "").strip().lower()

    matched: list[AdminAccountDeletionItem] = []
    for row in rows:
        del_utc = _as_utc_datetime(row.deleted_at) if row.deleted_at is not None else _as_utc_datetime(now)
        if day_cutoff is not None and _shanghai_date(del_utc) < day_cutoff:
            continue

        reasons = parse_deletion_reasons(row.reasons_json)
        reason_labels = [DELETION_REASON_LABELS.get(k, k) for k in reasons]

        if reason_filter == "none":
            if reasons:
                continue
        elif reason_filter and reason_filter not in reasons:
            continue

        if has_feedback == "yes" and not row.has_feedback:
            continue
        if has_feedback == "no" and row.has_feedback:
            continue

        eff_platform = normalize_platform(row.delete_platform or row.register_platform) or "unknown"
        if platform_filter and platform_filter != "all" and eff_platform != platform_filter:
            continue

        if keyword:
            haystack = " ".join([
                row.account_label or "",
                row.comment or "",
                " ".join(reason_labels),
            ]).lower()
            if keyword not in haystack:
                continue

        matched.append(AdminAccountDeletionItem(
            id=row.id,
            account_type=row.account_type,
            account_label=row.account_label,
            reasons=reasons,
            reason_labels=reason_labels,
            comment=row.comment,
            has_feedback=bool(row.has_feedback),
            register_platform=row.register_platform,
            delete_platform=row.delete_platform,
            last_study_platform=row.last_study_platform,
            difficulty_preference=row.difficulty_preference,
            client_native_version=row.client_native_version,
            client_ota_version=row.client_ota_version,
            user_created_at=utc_iso(row.user_created_at),
            last_active_at=utc_iso(row.last_active_at),
            lifetime_days=int(row.lifetime_days or 0),
            total_study_days=int(row.total_study_days or 0),
            active_streak_days=int(row.active_streak_days or 0),
            checkin_days=int(row.checkin_days or 0),
            learned_items=int(row.learned_items or 0),
            learn_sessions=int(row.learn_sessions or 0),
            learn_seconds=int(row.learn_seconds or 0),
            quiz_answers=int(row.quiz_answers or 0),
            review_count=int(row.review_count or 0),
            speaking_attempts=int(row.speaking_attempts or 0),
            conversation_sessions=int(row.conversation_sessions or 0),
            conversation_seconds=int(row.conversation_seconds or 0),
            remaining_quota_seconds=int(row.remaining_quota_seconds or 0),
            camp_enrolled=bool(row.camp_enrolled),
            re_registered=(row.account_hash in active_hashes),
            deleted_at=utc_iso(row.deleted_at),
        ))

    filtered_total = len(matched)
    total_pages = max(1, math.ceil(filtered_total / page_size)) if filtered_total > 0 else 1
    current_page = min(page, total_pages)
    start = (current_page - 1) * page_size
    page_items = matched[start : start + page_size]

    return AdminAccountDeletionListResponse(
        total=len(rows),
        filtered_total=filtered_total,
        page=current_page,
        page_size=page_size,
        pages=total_pages,
        summary=AdminAccountDeletionSummary(**summary_dict),
        items=page_items,
    )


@router.get("/users", response_model=AdminUserList)
def list_users(
    page: Optional[int] = Query(default=None, ge=1),
    page_size: int = Query(default=20, ge=1, le=200),
    q: Optional[str] = Query(default=None, max_length=80),
    only_new: bool = False,
    activity: Optional[str] = None,
    streak: Optional[str] = None,
    platform: Optional[str] = None,
    difficulty: Optional[str] = None,
    version: Optional[str] = None,
    has_conversation: Optional[str] = None,
    quota_bucket: Optional[str] = None,
    reminder: Optional[str] = None,
    survey: Optional[str] = None,
    sort_by: Optional[str] = None,
    sort_dir: Literal["asc", "desc"] = "desc",
    include_summary: bool = True,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """注册用户与使用情况：支持服务端组合筛选、排序与分页，同时兼容全量拉取。"""
    from app.utils.reminder_plan import load_recent_received_notifications

    load_all_notifs = page is None
    snap = _build_admin_users_snapshot(
        db,
        trend_days=14,
        load_notifications=load_all_notifs,
        include_breakdowns=False,
    )
    matched = _filter_admin_users(
        snap["items"],
        app_ver=snap["app_ver"],
        q=q,
        only_new=only_new,
        activity=activity,
        streak=streak,
        platform=platform,
        difficulty=difficulty,
        version=version,
        has_conversation=has_conversation,
        quota_bucket=quota_bucket,
        reminder=reminder,
        survey=survey,
    )
    sorted_items = _sort_admin_users(matched, sort_by, sort_dir)
    filtered_total = len(sorted_items)

    if page is None:
        final_items = sorted_items
        current_page = 1
        current_page_size = filtered_total
        total_pages = 1
    else:
        total_pages = max(1, math.ceil(filtered_total / page_size)) if filtered_total > 0 else 1
        current_page = page
        current_page_size = page_size
        start = (current_page - 1) * page_size
        final_items = sorted_items[start : start + page_size]

        page_enabled_openids = [
            item.user_id for item in final_items if item.reminder_settings.reminder_enabled
        ]
        if page_enabled_openids:
            notifs_map = load_recent_received_notifications(
                db, page_enabled_openids, now=snap["now"], limit_per_user=2,
            )
            for item in final_items:
                if item.reminder_settings.reminder_enabled:
                    item.recent_notifications = [
                        AdminUserNotificationItem(
                            kind=n.kind,
                            title=n.title,
                            body=n.body,
                            sent_at=utc_iso(n.scheduled_at) or "",
                            platform=n.platform,
                        )
                        for n in notifs_map.get(item.user_id, [])
                    ]

    return AdminUserList(
        total=snap["total"],
        filtered_total=filtered_total,
        page=current_page,
        page_size=current_page_size,
        pages=total_pages,
        new_count=snap["new_count"],
        today_count=snap["today_count"],
        last_seen_at=snap["last_seen_at"],
        survey_summary=snap["survey_summary"] if include_summary else None,
        dashboard=snap["dashboard"] if include_summary else None,
        items=final_items,
    )


@router.delete("/users/{user_id}")
def delete_user(
    user_id: str,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """永久删除测试用户及其业务数据，保留已使用兑换码的核销事实（不计入用户自主注销统计）。"""
    from app.models.user import User
    from app.utils.account_deletion import has_live_conversation_lock, purge_user_owned_data

    user = db.query(User).filter(User.openid == user_id).with_for_update().first()
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")

    if has_live_conversation_lock(db, user_id):
        raise HTTPException(
            status_code=409,
            detail="该用户有进行中的 AI 对话，请先结束对话后再删除",
        )

    try:
        purge_result = purge_user_owned_data(db, user)
        db.commit()
    except Exception:
        db.rollback()
        raise

    return {
        "status": "ok",
        "user_id": user_id,
        "deleted_rows": purge_result["deleted_rows"],
        "redeem_links_cleared": purge_result["redeem_links_cleared"],
    }


@router.post("/users/{user_id}/quota", response_model=AdminQuotaAdjustResponse)
def adjust_user_quota(
    user_id: str,
    payload: AdminQuotaAdjustRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员直接增减或设置用户的 AI 对话额度，写 admin_adjust 流水。"""
    from app.models.user import User
    from app.utils.quota import QuotaAdjustError, admin_adjust_quota

    user = db.query(User).filter(User.openid == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")

    try:
        result = admin_adjust_quota(
            db,
            user_id,
            mode=payload.mode,
            seconds=payload.seconds,
            note=payload.note,
        )
    except QuotaAdjustError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    logger.info(
        "[admin] quota adjusted openid=%s mode=%s delta=%s balance=%s",
        mask_openid(user_id),
        payload.mode,
        result["delta_seconds"],
        result["balance_seconds"],
    )
    return AdminQuotaAdjustResponse(user_id=user_id, **result)


# ==================== 干扰项缓存管理 ====================

_CACHE_KEY_RE = re.compile(r"^(?P<scope>[a-z]+)_hard:(?P<version>v\d+):(?P<qtype>[a-z_]+):(?P<item_id>\d+)$")


def _parse_cache_key(key: str):
    m = _CACHE_KEY_RE.match(key or "")
    return m.groupdict() if m else None


@router.get("/distractors")
def list_distractors(
    content_id: int = Query(...),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """某天内容下所有词条的干扰项缓存（含 learn/quiz 两个 scope）。"""
    content = db.query(DailyContent).filter(DailyContent.id == content_id).first()
    if not content:
        raise HTTPException(status_code=404, detail="content not found")
    phrase_ids = {p.id: p.phrase for p in
                  db.query(Phrase).filter(Phrase.content_id == content_id).all()}
    word_ids = {w.id: w.word for w in
                db.query(Word).filter(Word.content_id == content_id).all()}
    item_index = {**{i: ("phrase", t) for i, t in phrase_ids.items()},
                  **{i: ("word", t) for i, t in word_ids.items()}}

    rows = []
    if item_index:
        candidates = (
            db.query(DistractorCache)
            .filter(or_(*(DistractorCache.cache_key.like(f"%:{iid}") for iid in item_index)))
            .all()
        )
    else:
        candidates = []
    for entry in candidates:
        parsed = _parse_cache_key(entry.cache_key)
        if not parsed:
            continue
        item_id = int(parsed["item_id"])
        if item_id not in item_index:
            continue
        item_type, item_text = item_index[item_id]
        try:
            distractors = json.loads(entry.distractors_json)
        except (ValueError, TypeError):
            distractors = []
        created = entry.created_at
        rows.append({
            "id": entry.id,
            "cache_key": entry.cache_key,
            "scope": parsed["scope"],
            "question_type": parsed["qtype"],
            "item_id": item_id,
            "item_type": item_type,
            "item_text": item_text,
            "distractors": distractors,
            "created_at": utc_iso(created),
            "expired": bool(entry.is_expired()),
        })
    rows.sort(key=lambda r: (r["item_type"], r["item_id"], r["question_type"]))
    return {"content_id": content_id, "date": str(content.date), "items": rows}


@router.put("/distractors/{entry_id}")
def update_distractors(
    entry_id: int,
    payload: DistractorUpdate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    entry = db.query(DistractorCache).filter(DistractorCache.id == entry_id).first()
    if not entry:
        raise HTTPException(status_code=404, detail="cache entry not found")
    entry.distractors_json = json.dumps(
        [d.strip() for d in payload.distractors if d.strip()], ensure_ascii=False)
    entry.created_at = datetime.utcnow()
    db.commit()
    return {"status": "ok", "id": entry_id}


@router.delete("/distractors/{entry_id}")
def delete_distractors(
    entry_id: int,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    entry = db.query(DistractorCache).filter(DistractorCache.id == entry_id).first()
    if not entry:
        raise HTTPException(status_code=404, detail="cache entry not found")
    db.delete(entry)
    db.commit()
    return {"status": "ok", "id": entry_id}


# ==================== 兑换码管理 ====================

# 码字符集：大写字母+数字，去掉易混淆的 0/O/1/I（32 个字符，10 位 ≈ 50 bit 熵）
_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_CODE_BODY_LEN = 10


class RedeemCodeGenerateRequest(BaseModel):
    count: int = Field(..., ge=1, le=200)
    minutes: int = Field(..., ge=1, le=600)
    batch: Optional[str] = None
    note: Optional[str] = None


def _mask_code(code: str) -> str:
    """列表脱敏：ES-****-后4位（明文仅生成时返回一次）。"""
    return f"ES-****-{code[-4:]}"


def _redeem_delete_ref(code: str) -> str:
    """生成不可逆删除引用；后四位仅用于缩小服务端候选集。"""
    digest = hmac.new(
        settings.JWT_SECRET_KEY.encode("utf-8"),
        f"redeem-delete:{code}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]
    return f"{code[-4:]}-{digest}"


@router.post("/redeem-codes")
def generate_redeem_codes(
    payload: RedeemCodeGenerateRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """批量生成兑换码；明文码仅本次响应返回，之后任何接口只给脱敏形式。"""
    existing = {
        row[0] for row in db.query(RedeemCode.code).all()
    }
    codes: list[RedeemCode] = []
    generated: set[str] = set()
    while len(codes) < payload.count:
        body = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(_CODE_BODY_LEN))
        code = f"ES-{body}"
        if code in existing or code in generated:
            continue
        generated.add(code)
        codes.append(RedeemCode(
            code=code, minutes=payload.minutes,
            batch=payload.batch, note=payload.note,
        ))
    db.add_all(codes)
    db.commit()
    return {
        "count": len(codes),
        "codes": [
            {"code": c.code, "minutes": c.minutes, "batch": c.batch}
            for c in codes
        ],
    }


@router.get("/redeem-codes")
def list_redeem_codes(
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=200),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """兑换码列表（倒序分页）：code 脱敏，含使用状态。"""
    total = db.query(func.count(RedeemCode.code)).scalar() or 0
    rows = (
        db.query(RedeemCode)
        .order_by(RedeemCode.created_at.desc(), RedeemCode.code.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )
    return {
        "total": total,
        "page": page,
        "size": size,
        "items": [
            {
                "code_masked": _mask_code(r.code),
                "delete_ref": _redeem_delete_ref(r.code),
                "minutes": r.minutes,
                "batch": r.batch,
                "note": r.note,
                "used_by": mask_openid(r.used_by) if r.used_by else None,
                "used_at": utc_iso(r.used_at),
                "created_at": utc_iso(r.created_at),
            }
            for r in rows
        ],
    }


@router.delete("/redeem-codes/{delete_ref}")
def delete_redeem_code(
    delete_ref: str,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """删除未使用兑换码；已使用码保留核销审计。"""
    match = re.fullmatch(r"([A-Z2-9]{4})-([a-f0-9]{32})", delete_ref)
    if not match:
        raise HTTPException(status_code=404, detail="兑换码不存在")
    suffix = match.group(1)
    candidates = (
        db.query(RedeemCode)
        .filter(RedeemCode.code.like(f"%{suffix}"))
        .all()
    )
    target = next(
        (row for row in candidates if hmac.compare_digest(_redeem_delete_ref(row.code), delete_ref)),
        None,
    )
    if not target:
        raise HTTPException(status_code=404, detail="兑换码不存在")
    if target.used_by or target.used_at:
        raise HTTPException(status_code=409, detail="已使用的兑换码不可删除")

    db.delete(target)
    db.commit()
    return {"status": "ok", "delete_ref": delete_ref}


class ConversationConfigUpdate(BaseModel):
    provider: ConversationProvider
    enabled_providers: Optional[list[ConversationProvider]] = None

    class Config:
        extra = "forbid"


class GeminiPromptUpdate(BaseModel):
    system_prompt: Optional[str] = None

    class Config:
        extra = "forbid"


class ConversationPromptsUpdate(BaseModel):
    prompts: dict[str, Optional[str]]

    class Config:
        extra = "forbid"


class AdminConversationTestStart(BaseModel):
    provider: ConversationProvider
    system_prompt: Optional[str] = None

    class Config:
        extra = "forbid"


class ConversationUserOverrideUpdate(BaseModel):
    openid: str = Field(..., min_length=1, max_length=64)
    provider: Optional[ConversationProvider] = None

    class Config:
        extra = "forbid"


@router.get("/conversation/config")
def get_conversation_config(response: Response, db: Session = Depends(get_db), _: str = Depends(verify_admin)):
    from app.utils.conversation_provider import provider_config
    response.headers["Cache-Control"] = "no-store"
    return provider_config(db)


@router.get("/conversation/user-lookup")
def lookup_conversation_override_users(
    response: Response,
    q: str = Query(..., min_length=2, max_length=80),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from app.utils.conversation_provider import lookup_users_for_voice_override
    response.headers["Cache-Control"] = "no-store"
    return {"items": lookup_users_for_voice_override(db, q)}


@router.put("/conversation/user-overrides")
def put_conversation_user_override(
    payload: ConversationUserOverrideUpdate,
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from app.utils.conversation_provider import set_user_provider_override
    response.headers["Cache-Control"] = "no-store"
    try:
        return set_user_provider_override(db, payload.openid, payload.provider)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(422, str(exc), headers={"Cache-Control": "no-store"}) from exc


@router.put("/conversation/config")
def put_conversation_config(payload: ConversationConfigUpdate, response: Response,
                                  db: Session = Depends(get_db), _: str = Depends(verify_admin)):
    from app.utils.conversation_provider import save_provider_policy
    response.headers["Cache-Control"] = "no-store"
    try:
        return save_provider_policy(db, payload.provider, payload.enabled_providers)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(422, str(exc), headers={"Cache-Control": "no-store"}) from exc


@router.put("/conversation/gemini-prompt")
def put_gemini_prompt(
    payload: GeminiPromptUpdate,
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from app.utils.conversation_provider import provider_config, save_gemini_system_prompt
    response.headers["Cache-Control"] = "no-store"
    try:
        save_gemini_system_prompt(db, payload.system_prompt)
        return provider_config(db)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(422, str(exc), headers={"Cache-Control": "no-store"}) from exc


@router.put("/conversation/prompts")
def put_conversation_prompts(
    payload: ConversationPromptsUpdate,
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from app.utils.conversation_provider import provider_config, save_conversation_prompts
    response.headers["Cache-Control"] = "no-store"
    try:
        save_conversation_prompts(db, payload.prompts)
        return provider_config(db)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(422, str(exc), headers={"Cache-Control": "no-store"}) from exc


@router.post("/conversation/test-sessions")
async def create_admin_voice_test_session(
    payload: AdminConversationTestStart,
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from uuid import uuid4
    import httpx
    from app.utils.admin_voice_test import (
        ADMIN_TEST_LIMIT_SECONDS,
        issue_admin_ticket,
        register_admin_fish,
    )
    from app.utils.conversation_provider import provider_config
    from app.utils.fish_audio import FishUpstreamError, create_agent_session
    from app.utils.ratelimit import rate_limited

    headers = {"Cache-Control": "no-store"}
    response.headers.update(headers)
    if rate_limited("admin-voice-test", 20, 60_000):
        raise HTTPException(429, "请求过于频繁，请稍后再试", headers=headers)

    config = provider_config(db)
    snapshot = config["providers"].get(payload.provider)
    if not snapshot or not snapshot.get("ready"):
        raise HTTPException(422, "该语音供应商尚未配置完成", headers=headers)

    effective_prompt = None
    if payload.provider in ("gemini", "gemini_duplex"):
        default_prompt = (
            config["gemini_duplex_system_prompt"]
            if payload.provider == "gemini_duplex"
            else config["gemini_system_prompt"]
        )
        if payload.system_prompt is not None:
            cleaned_prompt = payload.system_prompt.strip()
            if len(cleaned_prompt) > MAX_GEMINI_PROMPT_CHARS:
                raise HTTPException(422, f"系统提示词长度不能超过 {MAX_GEMINI_PROMPT_CHARS} 字符", headers=headers)
            effective_prompt = cleaned_prompt or default_prompt
        else:
            effective_prompt = default_prompt

    settings = get_settings()
    if payload.provider == "elevenlabs":
        from app.routers.conversation import _request_conversation_token
        try:
            data = await _request_conversation_token(
                settings.ELEVENLABS_API_BASE,
                settings.ELEVENLABS_API_KEY,
                settings.ELEVENLABS_AGENT_ID,
                "easyspeak:admin-test",
            )
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("Admin ElevenLabs test token failed: %s", type(exc).__name__)
            raise HTTPException(502, "测试连接建立失败，请检查配置、网络或代理", headers=headers) from exc
        return {
            "version": 1,
            "session_id": f"admin-test-{uuid4()}",
            "provider": "elevenlabs",
            "balance_seconds": ADMIN_TEST_LIMIT_SECONDS,
            "session_limit_seconds": ADMIN_TEST_LIMIT_SECONDS,
            "connection": {
                "type": "elevenlabs_webrtc",
                "token": data["token"],
                "conversation_id": data.get("conversation_id"),
            },
        }

    if payload.provider == "fish_audio":
        session_id = f"admin-test-{uuid4()}"
        try:
            token = await create_agent_session(settings, "admin-test", session_id)
        except FishUpstreamError as exc:
            logger.warning("Admin Fish test session failed: kind=%s status=%s", exc.kind, exc.status)
            raise HTTPException(502, "测试连接建立失败，请检查配置、网络或代理", headers=headers) from exc
        register_admin_fish(session_id, token["session_id"])
        return {
            "version": 1,
            "session_id": session_id,
            "provider": "fish_audio",
            "balance_seconds": ADMIN_TEST_LIMIT_SECONDS,
            "session_limit_seconds": ADMIN_TEST_LIMIT_SECONDS,
            "connection": {"type": "fish_audio_webrtc", "session_token": token},
        }

    session_id, ticket, expires_at = issue_admin_ticket(
        payload.provider,
        snapshot["model"],
        region=snapshot["region"],
        system_prompt=effective_prompt if payload.provider in ("gemini", "gemini_duplex") else None,
    )
    connection_type = (
        "gemini_duplex_relay"
        if payload.provider == "gemini_duplex"
        else "gemini_relay"
        if payload.provider == "gemini"
        else "qwen_relay"
    )
    return {
        "version": 1,
        "session_id": session_id,
        "provider": payload.provider,
        "balance_seconds": ADMIN_TEST_LIMIT_SECONDS,
        "session_limit_seconds": ADMIN_TEST_LIMIT_SECONDS,
        "connection": {
            "type": connection_type,
            "path": "/api/v1/conversation/relay",
            "ticket": ticket,
            "expires_at": expires_at.isoformat() + "Z",
        },
    }


@router.post("/conversation/test-sessions/{session_id}/end")
async def end_admin_voice_test_session(
    session_id: str,
    response: Response,
    _: str = Depends(verify_admin),
):
    from app.utils.admin_voice_test import pop_admin_fish
    from app.utils.fish_audio import end_agent_session
    from app.utils.qwen_relay import request_stop

    headers = {"Cache-Control": "no-store"}
    response.headers.update(headers)
    if not session_id.startswith("admin-test-") or len(session_id) > 80:
        raise HTTPException(404, "测试会话不存在", headers=headers)

    await request_stop(session_id)
    fish_sid = pop_admin_fish(session_id)
    if fish_sid:
        try:
            await end_agent_session(get_settings(), fish_sid)
        except Exception as exc:
            logger.warning("Admin Fish test cleanup failed: %s", type(exc).__name__)
    return {"ended": True, "session_id": session_id}


@router.get("/funnel/summary")
def admin_funnel_summary(
    days: int = Query(7, ge=1, le=30),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from app.utils.learning_funnel import build_funnel_summary

    return build_funnel_summary(db, days)


@router.get("/users/{user_id}/learning-journey")
def admin_user_learning_journey(
    user_id: str,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from app.models.user import User
    from app.utils.learning_funnel import build_user_learning_journey

    user = db.query(User).filter(User.openid == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    return build_user_learning_journey(db, user)


# ==================== Bark 管理员通知配置 ====================

class BarkConfigOut(BaseModel):
    enabled: bool
    url_set: bool
    url_preview: str
    notify_register: bool
    notify_checkin: bool
    group: str
    source: str


class BarkConfigUpdate(BaseModel):
    enabled: Optional[bool] = None
    url: Optional[str] = None
    notify_register: Optional[bool] = None
    notify_checkin: Optional[bool] = None
    group: Optional[str] = None

    class Config:
        extra = "forbid"


class BarkTestRequest(BaseModel):
    url: Optional[str] = None
    group: Optional[str] = None

    class Config:
        extra = "forbid"


class BarkTestResult(BaseModel):
    ok: bool
    message: str
    latency_ms: int = 0


@router.get("/bark/config", response_model=BarkConfigOut)
def get_bark_config(
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from app.utils.bark import resolve_bark_config, serialize_bark_config

    response.headers["Cache-Control"] = "no-store"
    return BarkConfigOut(**serialize_bark_config(resolve_bark_config(db)))


@router.put("/bark/config", response_model=BarkConfigOut)
def put_bark_config(
    payload: BarkConfigUpdate,
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from app.utils.bark import save_bark_config, serialize_bark_config

    headers = {"Cache-Control": "no-store"}
    response.headers.update(headers)
    try:
        cfg = save_bark_config(
            db,
            enabled=payload.enabled,
            url=payload.url,
            notify_register=payload.notify_register,
            notify_checkin=payload.notify_checkin,
            group=payload.group,
        )
        db.commit()
        return BarkConfigOut(**serialize_bark_config(cfg))
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc), headers=headers) from exc


@router.post("/bark/test", response_model=BarkTestResult)
def test_bark_config(
    payload: BarkTestRequest,
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from app.utils.bark import (
        BARK_DEFAULT_GROUP,
        resolve_bark_config,
        send_bark_notification,
        validate_bark_url,
    )

    headers = {"Cache-Control": "no-store"}
    response.headers.update(headers)
    cfg = resolve_bark_config(db)
    draft_url = (payload.url or "").strip()
    if draft_url:
        try:
            target_url = validate_bark_url(draft_url)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc), headers=headers) from exc
    elif cfg.url:
        target_url = cfg.url
    else:
        raise HTTPException(status_code=400, detail="请先填写或保存 Bark 推送地址", headers=headers)

    target_group = (payload.group or "").strip() or cfg.group or BARK_DEFAULT_GROUP
    result = send_bark_notification(
        url=target_url,
        title="EasySpeak 测试通知",
        body="Bark 通知配置正常，新用户注册与每日打卡将实时推送至此设备。",
        group=target_group,
    )
    return BarkTestResult(**result)
