"""Admin API - content import, AI provider config, content CRUD, distractor cache."""
import json
import re
from datetime import date, datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Header, Query
from sqlalchemy.orm import Session
from app.database import get_db
from app.models.daily import DailyContent
from app.models.distractor_cache import DistractorCache
from app.models.phrase import Phrase
from app.models.word import Word
from app.schemas.admin import (
    AITestRequest, AITestResult, AIConfigOut, AIConfigUpdate, AutofillUpdate, DayApplyRequest,
    DistractorUpdate, DayMetaUpdate, GenerateDayResult, PhraseCreate, PhraseUpdate, PromptOut,
    WordCreate, WordUpdate, AdminUserList, AdminUserOut,
)
from app.schemas.daily import ContentImport, ContentImportBatch
from app.config import get_settings
from app.utils.provider import (
    ProviderConfig, chat_completion, mask_secret, normalize_base_url, prompt_defaults,
    resolve_provider, set_setting, API_KEY_KEY, BASE_URL_KEY, MODEL_KEY, TEMPERATURE_KEY,
)
from app.utils.ai_client import reset_config_cache
from app.utils import gen_jobs
from app.utils.content_gen import PROMPT_KEY as DAILY_PROMPT_KEY
from app.utils.content_store import upsert_day_content

router = APIRouter()
settings = get_settings()


def verify_admin(api_key: str = Header(..., alias="X-API-Key")) -> str:
    """Verify admin API key."""
    if api_key != settings.ADMIN_API_KEY:
        raise HTTPException(status_code=403, detail="Invalid API key")
    return api_key


def _upsert_content(db: Session, data: ContentImport):
    """按日期 upsert（历史入口，统一走 content_store）。"""
    result = upsert_day_content(db, data)
    gen_jobs.start_image_job(result["content_id"], data.date)
    return result


@router.post("/content/import")
async def import_content(
    data: ContentImport,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """Import daily content from Hermes cron job. Upserts by date."""
    return _upsert_content(db, data)


@router.post("/content/import-batch")
async def import_content_batch(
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
async def content_inventory(
    from_date: date = Query(None, alias="from"),
    days: int = Query(14, ge=1, le=90),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """Check future dated content stock for the requested date range."""
    start = from_date or date.today()
    expected_dates = [start + timedelta(days=i) for i in range(days)]
    end = expected_dates[-1]

    contents = (
        db.query(DailyContent)
        .filter(
            DailyContent.date >= start,
            DailyContent.date <= end,
        )
        .order_by(DailyContent.date.asc())
        .all()
    )
    by_date = {c.date: c for c in contents}
    items = []
    missing = []
    for d in expected_dates:
        c = by_date.get(d)
        if not c:
            missing.append(str(d))
            items.append({"date": str(d), "has_content": False})
        else:
            items.append({
                "date": str(d),
                "has_content": True,
                "content_id": c.id,
                "theme_zh": c.theme_zh,
                "theme_en": c.theme_en,
                "category": c.category,
                "category_zh": c.category_zh,
                "status": getattr(c, "status", "scheduled"),
                "phrases_count": len(c.phrases),
                "words_count": len(c.words),
            })

    return {
        "from": str(start),
        "to": str(end),
        "days": days,
        "available_count": len(contents),
        "missing_count": len(missing),
        "missing_dates": missing,
        "items": items,
    }


@router.get("/content/all")
async def list_all_content(
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """Admin: list all content (for management)."""
    contents = (
        db.query(DailyContent)
        .order_by(DailyContent.date.desc())
        .all()
    )
    return [
        {
            "id": c.id,
            "date": str(c.date),
            "theme_zh": c.theme_zh,
            "theme_en": c.theme_en,
            "category": c.category,
            "category_zh": c.category_zh,
            "status": getattr(c, "status", "scheduled"),
            "phrase_count": len(c.phrases),
            "word_count": len(c.words),
        }
        for c in contents
    ]


# ==================== AI 配置 / 测试连接 ====================

@router.get("/ai/config", response_model=AIConfigOut)
async def get_ai_config(
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """当前生效的供应商配置（key 打码）+ 可编辑提示词。"""
    from app.models.app_setting import AppSetting

    cfg = resolve_provider(db)
    prompts = []
    for key, default in prompt_defaults().items():
        row = db.query(AppSetting).filter(AppSetting.key == key).first()
        stored = (row.value or "").strip() if row else ""
        prompts.append(PromptOut(key=key, value=stored or default, default=default,
                                 is_default=not stored))
    return AIConfigOut(
        base_url=cfg.base_url,
        model=cfg.model,
        temperature=cfg.temperature,
        api_key_set=bool(cfg.api_key),
        api_key_preview=mask_secret(cfg.api_key),
        sources=cfg.sources,
        prompts=prompts,
    )


@router.put("/ai/config", response_model=AIConfigOut)
async def update_ai_config(
    payload: AIConfigUpdate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """保存供应商配置 / 提示词。空串表示清除覆盖、回退 env / 默认。"""
    if payload.base_url is not None:
        set_setting(db, BASE_URL_KEY, normalize_base_url(payload.base_url))
    if payload.api_key is not None:
        set_setting(db, API_KEY_KEY, payload.api_key.strip())
    if payload.model is not None:
        set_setting(db, MODEL_KEY, payload.model.strip())
    if payload.temperature is not None:
        set_setting(db, TEMPERATURE_KEY, str(payload.temperature))
    if payload.prompts is not None:
        known = prompt_defaults()
        for key, value in payload.prompts.items():
            if key not in known:
                raise HTTPException(status_code=400, detail=f"未知提示词 key：{key}")
            set_setting(db, key, value)
    db.commit()
    reset_config_cache()
    return await get_ai_config(db=db, _=_)


@router.post("/ai/test", response_model=AITestResult)
async def test_ai_connection(
    payload: AITestRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """用已保存（或请求里临时指定）的配置发一条最小消息，验证连通性。"""
    saved = resolve_provider(db)
    base_url = normalize_base_url(payload.base_url or saved.base_url)
    model = (payload.model or saved.model).strip()
    api_key = (payload.api_key or "").strip() or saved.api_key
    cfg = ProviderConfig(base_url=base_url, api_key=api_key, model=model,
                         temperature=saved.temperature)
    started = datetime.now()
    try:
        reply = await chat_completion(
            cfg,
            [{"role": "user", "content": "Reply with exactly: pong"}],
            # 不限 max_tokens：推理模型的思考过程会先吃掉小额预算，导致正文为空
            max_tokens=None, timeout=60.0,
        )
    except Exception as exc:  # noqa: BLE001 — 测试接口把错误原样带给管理页
        return AITestResult(ok=False, latency_ms=int((datetime.now() - started).total_seconds() * 1000),
                            model=model, error=str(exc))
    return AITestResult(ok=True, latency_ms=int((datetime.now() - started).total_seconds() * 1000),
                        model=model, reply=reply[:120])


# ==================== AI 按日生成 ====================

@router.post("/generate/day/{target}")
async def generate_day(
    target: date,
    _: str = Depends(verify_admin),
):
    """覆盖式重新生成（后台任务，立即返回 job_id，前端轮询结果）。"""
    job = gen_jobs.start_regenerate_job(target)
    return {"job_id": job["id"], "status": job["status"]}


@router.post("/generate/day/{target}/preview")
async def preview_day(
    target: date,
    _: str = Depends(verify_admin),
):
    """生成替换草稿，不落库（后台任务，立即返回 job_id，前端轮询结果）。"""
    job = gen_jobs.start_preview_job(target)
    return {"job_id": job["id"], "status": job["status"]}


@router.post("/content/day/{target}/image")
async def generate_day_image(
    target: date, db: Session = Depends(get_db), _: str = Depends(verify_admin),
):
    content = _content_or_404(db, target)
    job = gen_jobs.start_image_job(content.id, target)
    if not job:
        raise HTTPException(status_code=503, detail="主题配图尚未启用，请配置 ElevenLabs Pro 套餐与图像权限")
    return {"job_id": job["id"], "status": job["status"]}


@router.get("/generate/job/{job_id}")
async def get_gen_job(
    job_id: str,
    _: str = Depends(verify_admin),
):
    """查询生成任务状态；done 时 result 即草稿/入库结果。"""
    job = gen_jobs.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="任务不存在（或服务重启后已丢失）")
    return job


@router.get("/generate/jobs")
async def list_gen_jobs(
    limit: int = Query(10, ge=1, le=30),
    _: str = Depends(verify_admin),
):
    """近期生成记录（含手动预览/重新生成/自动补货）。"""
    return {"items": gen_jobs.list_jobs(limit)}


@router.post("/content/day/{target}/apply")
async def apply_day_content(
    target: date,
    payload: DayApplyRequest,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """落地替换预览的选择：保留勾选的旧条目，删除未勾选的，追加采纳的新条目。"""
    content = _content_or_404(db, target)

    old_phrase_ids = {p.id for p in db.query(Phrase.id).filter(Phrase.content_id == content.id)}
    old_word_ids = {w.id for w in db.query(Word.id).filter(Word.content_id == content.id)}
    keep_phrase_ids = [i for i in payload.keep_phrase_ids if i in old_phrase_ids]
    keep_word_ids = [i for i in payload.keep_word_ids if i in old_word_ids]

    if not keep_phrase_ids and not payload.new_phrases and not keep_word_ids and not payload.new_words:
        raise HTTPException(status_code=400, detail="至少保留或采用一条内容")

    if keep_phrase_ids:
        db.query(Phrase).filter(
            Phrase.content_id == content.id, ~Phrase.id.in_(keep_phrase_ids),
        ).delete(synchronize_session=False)
    else:
        db.query(Phrase).filter(Phrase.content_id == content.id).delete(synchronize_session=False)

    if keep_word_ids:
        db.query(Word).filter(
            Word.content_id == content.id, ~Word.id.in_(keep_word_ids),
        ).delete(synchronize_session=False)
    else:
        db.query(Word).filter(Word.content_id == content.id).delete(synchronize_session=False)

    for field in ("theme_zh", "theme_en", "introduction", "practice_tips"):
        value = getattr(payload, field)
        if value is not None:
            setattr(content, field, value)

    order = len(keep_phrase_ids)
    for p in payload.new_phrases:
        row = Phrase(content_id=content.id, sort_order=order)
        _apply_phrase(row, p)
        db.add(row)
        order += 1

    order = len(keep_word_ids)
    for w in payload.new_words:
        row = Word(content_id=content.id, sort_order=order)
        _apply_word(row, w)
        db.add(row)
        order += 1

    db.commit()
    return {
        "status": "ok",
        "date": str(target),
        "kept_phrases": len(keep_phrase_ids),
        "added_phrases": len(payload.new_phrases),
        "kept_words": len(keep_word_ids),
        "added_words": len(payload.new_words),
    }


# ==================== 自动补货 ====================

@router.get("/autofill")
async def get_autofill_status(
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """自动补货状态：开关、缺口数、上次运行结果。"""
    from app.utils import autofill
    return autofill.get_status(db)


@router.put("/autofill")
async def set_autofill_enabled(
    payload: AutofillUpdate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    from app.utils import autofill
    set_setting(db, autofill.ENABLED_KEY, "1" if payload.enabled else "0")
    db.commit()
    return autofill.get_status(db)


@router.post("/autofill/run")
async def run_autofill(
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


def _content_or_404(db: Session, target: date) -> DailyContent:
    content = db.query(DailyContent).filter(DailyContent.date == target).first()
    if not content:
        raise HTTPException(status_code=404, detail=f"{target} 没有内容")
    return content


@router.get("/content/day/{target}")
async def get_day_content(
    target: date,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """某天的完整内容（含全部短语/单词字段）。"""
    content = _content_or_404(db, target)
    return {
        "id": content.id,
        "date": str(content.date),
        "theme_zh": content.theme_zh,
        "theme_en": content.theme_en,
        "category": content.category,
        "category_zh": content.category_zh,
        "introduction": content.introduction,
        "practice_tips": content.practice_tips,
        "status": getattr(content, "status", "scheduled"),
        "image_url": content.image_url,
        "phrases": [_phrase_dict(p) for p in
                    db.query(Phrase).filter(Phrase.content_id == content.id)
                    .order_by(Phrase.sort_order, Phrase.id).all()],
        "words": [_word_dict(w) for w in
                  db.query(Word).filter(Word.content_id == content.id)
                  .order_by(Word.sort_order, Word.id).all()],
    }


@router.put("/content/day/{target}")
async def update_day_meta(
    target: date,
    payload: DayMetaUpdate,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """编辑某天的主题信息。"""
    content = _content_or_404(db, target)
    old_theme = (content.theme_zh, content.theme_en)
    for field in ("theme_zh", "theme_en", "introduction", "practice_tips", "status"):
        value = getattr(payload, field)
        if value is not None:
            setattr(content, field, value)
    changed_theme = old_theme != (content.theme_zh, content.theme_en)
    if changed_theme:
        content.image_path = None
    db.commit()
    if changed_theme:
        gen_jobs.start_image_job(content.id, target)
    return {"status": "ok", "date": str(target)}


def _apply_phrase(row: Phrase, data: PhraseUpdate) -> None:
    row.phrase = data.phrase.strip()
    row.meaning = data.meaning
    row.explanation = data.explanation
    row.source = data.source
    for i in range(3):
        setattr(row, f"example_{i + 1}", data.examples[i].en if i < len(data.examples) else None)
        setattr(row, f"example_{i + 1}_cn", data.examples[i].cn if i < len(data.examples) else None)


@router.put("/phrase/{phrase_id}")
async def update_phrase(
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
async def delete_phrase(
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
async def add_phrase(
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
async def update_word(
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
async def delete_word(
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
async def add_word(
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


# ==================== 用户记录 ====================

def _mask_openid(openid: str) -> str:
    """手机号账号打码（sms:181****8678），其余原样。"""
    if openid.startswith("sms:") and len(openid) >= 12:
        return f"{openid[:7]}****{openid[-4:]}"
    return openid


@router.get("/users", response_model=AdminUserList)
async def list_users(
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """注册用户与使用情况：学习/复习/测验/成就按 openid 聚合。"""
    from sqlalchemy import func

    from app.models.learn_session import LearnSession
    from app.models.quiz import QuizRecord
    from app.models.review_log import ReviewLog
    from app.models.user import User, UserAchievement, UserProgress

    users = db.query(User).order_by(User.created_at.desc()).all()
    openids = [u.openid for u in users]

    def _agg(model, *columns):
        if not openids:
            return {}
        rows = (
            db.query(model.openid, *columns)
            .filter(model.openid.in_(openids))
            .group_by(model.openid)
            .all()
        )
        return {row[0]: row[1:] for row in rows}

    progress = _agg(UserProgress, func.count(UserProgress.id), func.avg(UserProgress.mastery))
    learns = _agg(
        LearnSession, func.count(LearnSession.id),
        func.coalesce(func.sum(LearnSession.duration_seconds), 0),
        func.max(LearnSession.created_at),
    )
    quizzes = _agg(QuizRecord, func.count(QuizRecord.id), func.max(QuizRecord.answered_at))
    reviews = _agg(ReviewLog, func.count(ReviewLog.id))
    achievements = _agg(UserAchievement, func.count(UserAchievement.id))

    def _iso(value):
        return value.isoformat() if value else None

    items = [
        AdminUserOut(
            openid=_mask_openid(u.openid),
            nickname=u.nickname or "",
            created_at=_iso(u.created_at),
            study_streak=u.study_streak or 0,
            total_study_days=u.total_study_days or 0,
            last_study_date=str(u.last_study_date) if u.last_study_date else None,
            learned_items=progress.get(u.openid, (0, None))[0],
            avg_mastery=(
                round(progress[u.openid][1], 1)
                if u.openid in progress and progress[u.openid][1] is not None else None
            ),
            learn_sessions=learns.get(u.openid, (0, 0, None))[0],
            learn_seconds=learns.get(u.openid, (0, 0, None))[1],
            last_learn_at=_iso(learns.get(u.openid, (0, 0, None))[2]),
            quiz_answers=quizzes.get(u.openid, (0, None))[0],
            last_quiz_at=_iso(quizzes.get(u.openid, (0, None))[1]),
            review_count=reviews.get(u.openid, (0,))[0],
            achievements=achievements.get(u.openid, (0,))[0],
        )
        for u in users
    ]
    return AdminUserList(total=len(items), items=items)


# ==================== 干扰项缓存管理 ====================

_CACHE_KEY_RE = re.compile(r"^(?P<scope>[a-z]+)_hard:(?P<version>v\d+):(?P<qtype>[a-z_]+):(?P<item_id>\d+)$")


def _parse_cache_key(key: str):
    m = _CACHE_KEY_RE.match(key or "")
    return m.groupdict() if m else None


@router.get("/distractors")
async def list_distractors(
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
    for entry in db.query(DistractorCache).all():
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
            "created_at": created.isoformat() if created else None,
            "expired": bool(entry.is_expired()),
        })
    rows.sort(key=lambda r: (r["item_type"], r["item_id"], r["question_type"]))
    return {"content_id": content_id, "date": str(content.date), "items": rows}


@router.put("/distractors/{entry_id}")
async def update_distractors(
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
async def delete_distractors(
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
