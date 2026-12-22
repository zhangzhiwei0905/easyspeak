"""生成任务：后台执行，生成记录和审核草稿持久化。

动机：预览/重新生成是同步长请求（慢模型 1-5 分钟），经 nginx 默认
60s proxy_read_timeout 必然 504。改为「POST 立即返回 job_id + 前端轮询」，
任何一层都不会超时，且每次生成（含自动补货）都留有可查的记录。

内存只缓存近期运行状态；重启会将未完成任务标记为中断，历史记录保留。
"""

import asyncio
import inspect
import logging
import threading
import time
import uuid
from datetime import date, datetime, timezone
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.categories import CATEGORY_LABELS
from app.database import SessionLocal  # 测试里替换为测试库
from app.config import get_settings
from app.utils.content_gen import _current_day_themes, generate_day_content
from app.utils.difficulty import cefr_for_difficulty, normalize_difficulty
from app.utils.provider import ProviderError, resolve_provider, resolve_image_provider
from app.schemas.daily import ContentImport
from app.models.daily import DailyContent
from app.models.content_revision import ContentRevision, GenerationJob
from app.utils.publication import (
    content_hash,
    day_theme_replace_guard,
    stage_content,
    supersede_sibling_active_revisions,
)
import json
from app.utils.image_gen import generate_content_image, generate_category_image, generate_revision_image

logger = logging.getLogger("easyspeak.gen_jobs")

MAX_JOBS = 30  # 只保留最近 N 条记录

_jobs: dict[str, dict] = {}
_lock = threading.RLock()
_image_running: dict[int, dict] = {}
_revision_image_running: dict[str, dict] = {}
_category_running: dict[str, dict] = {}
_prewarm_running: dict[int, dict] = {}
_audit_running: dict[str, dict] = {}
_audit_last_persist: dict[str, float] = {}
_replace_running: dict[str, dict] = {}
_replace_last_persist: dict[str, float] = {}
_job_last_persist: dict[str, float] = {}


def _accepts_kwarg(fn: Any, name: str) -> bool:
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return False
    for param in sig.parameters.values():
        if param.kind == inspect.Parameter.VAR_KEYWORD:
            return True
        if param.name == name and param.kind in (
            inspect.Parameter.POSITIONAL_OR_KEYWORD,
            inspect.Parameter.KEYWORD_ONLY,
        ):
            return True
    return False


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

def _persist(job: dict, db=None) -> None:
    own_session = db is None
    db = db or SessionLocal()
    try:
        row = db.get(GenerationJob, job["id"])
        if row is None:
            row = GenerationJob(id=job["id"], started_at=datetime.fromisoformat(job["started_at"]))
            db.add(row)
        row.snapshot_json = json.dumps(job, ensure_ascii=False)
        row.revision_id = job.get("revision_id")
        db.commit()
    finally:
        if own_session:
            db.close()


def reset() -> None:
    """测试隔离用。"""
    with _lock:
        _jobs.clear()
        _image_running.clear()
        _revision_image_running.clear()
        _category_running.clear()
        _prewarm_running.clear()
        _audit_running.clear()
        _audit_last_persist.clear()
        _replace_running.clear()
        _replace_last_persist.clear()
        _job_last_persist.clear()


def find_running(date_str: str, kind: str, difficulty: str = "intermediate") -> Optional[dict]:
    diff = normalize_difficulty(difficulty)
    with _lock:
        for job in _jobs.values():
            if (
                job["status"] == "running"
                and job["kind"] == kind
                and job["date"] == date_str
                and (job.get("difficulty") or "intermediate") == diff
            ):
                return job
    return None


def new_job(
    kind: str,
    date_str: str,
    model: str = "",
    db=None,
    retry_of=None,
    revision_id=None,
    difficulty: str = "intermediate",
) -> dict:
    if kind in ("content_audit", "replace_theme"):
        diff = "all"
        cefr = "A1-C2"
    else:
        diff = normalize_difficulty(difficulty) or "intermediate"
        cefr = cefr_for_difficulty(diff)
    _DEFAULT_STAGE_LABELS = {
        "preview": "正在准备主题与历史去重词库…",
        "regenerate": "正在准备主题与历史去重词库…",
        "autofill": "正在准备主题与历史去重词库…",
        "image": "正在准备封面提示词与生图配置…",
        "revision_image": "正在准备封面提示词与生图配置…",
        "category": "正在准备大类封面提示词与生图配置…",
        "distractor": "正在扫描课程选择题与已有干扰项缓存…",
        "content_audit": "第 1/4 步 · 正在读取三档课程草稿与历史去重词库…",
        "replace_theme": "第 1/4 步 · 正在校验替换条件与历史去重词库…",
    }
    job = {
        "id": uuid.uuid4().hex[:12],
        "kind": kind,  # preview 预览草稿 / regenerate 覆盖生成 / autofill 自动补货 / content_audit 按日审计
        "date": date_str,
        "difficulty": diff,
        "cefr_level": cefr,
        "model": model,
        "status": "running",
        "progress": 0,  # 0-95 由流式输出估算，100 = 完成
        "stage": "preparing",
        "stage_label": _DEFAULT_STAGE_LABELS.get(kind, "正在准备任务…"),
        "started_at": _now_iso(),
        "finished_at": None,
        "duration_ms": None,
        "summary": "",
        "result": None,
        "error": None,
        "retry_of": retry_of,
        "revision_id": revision_id,
    }
    if kind in ("content_audit", "replace_theme"):
        job["tier_progress"] = {}
    with _lock:
        own_session = db is None
        session = db or SessionLocal()
        try:
            if kind in ("preview", "regenerate", "autofill"):
                job["base_hash"] = content_hash(session, date.fromisoformat(date_str), diff)
                from app.utils.content_gen import resolve_content_provider

                cfg = resolve_content_provider(session, diff)
                if not job["model"]:
                    job["model"] = cfg.model
                job["provider_id"] = cfg.provider_id
                job["provider_name"] = cfg.provider_name
            elif kind == "replace_theme":
                from app.utils.content_gen import resolve_content_provider

                cfg = resolve_content_provider(session, "intermediate")
                if not job["model"]:
                    job["model"] = cfg.model
                job["provider_id"] = cfg.provider_id
                job["provider_name"] = cfg.provider_name
            elif kind in ("image", "revision_image", "category"):
                img_cfg = resolve_image_provider(session)
                if not job["model"] and img_cfg.model:
                    job["model"] = img_cfg.model
                if not job.get("provider_id") and getattr(img_cfg, "provider_id", None):
                    job["provider_id"] = img_cfg.provider_id
                if not job.get("provider_name") and getattr(img_cfg, "provider_name", None):
                    job["provider_name"] = img_cfg.provider_name
            elif kind == "distractor":
                from app.utils.ai_client import HARD_DISTRACTOR_PROMPT_KEY

                q_cfg = resolve_provider(session, prompt_key=HARD_DISTRACTOR_PROMPT_KEY)
                if not job["model"] and q_cfg.model:
                    job["model"] = q_cfg.model
                if not job.get("provider_id") and q_cfg.provider_id:
                    job["provider_id"] = q_cfg.provider_id
                if not job.get("provider_name") and q_cfg.provider_name:
                    job["provider_name"] = q_cfg.provider_name
            _persist(job, session)
        finally:
            if own_session:
                session.close()
        _jobs[job["id"]] = job
        while len(_jobs) > MAX_JOBS:
            oldest = min(_jobs, key=lambda k: _jobs[k]["started_at"])
            del _jobs[oldest]
    return job


def update_progress(job: dict, pct: int, db=None) -> None:
    with _lock:
        if job["status"] == "running":
            job["progress"] = max(job["progress"], min(95, int(pct)))
            _persist(job, db=db)


def update_job_status(
    job: dict,
    *,
    pct: Optional[int] = None,
    stage: Optional[str] = None,
    stage_label: Optional[str] = None,
    force_persist: bool = False,
    db=None,
) -> None:
    """Update live stage text and progress percentage for a running job (throttled)."""
    with _lock:
        if job["status"] != "running":
            return
        significant = force_persist
        if pct is not None:
            new_pct = max(job["progress"], min(95, int(pct)))
            if new_pct != job["progress"]:
                job["progress"] = new_pct
        if stage is not None and stage != job.get("stage"):
            job["stage"] = stage
            significant = True
        if stage_label is not None and stage_label != job.get("stage_label"):
            job["stage_label"] = stage_label
            job["summary"] = stage_label
            if job.get("stage") in ("preparing", "saving"):
                significant = True
        now = time.monotonic()
        last = _job_last_persist.get(job["id"], 0.0)
        if significant or (now - last) >= 0.45:
            _job_last_persist[job["id"]] = now
            _persist(job, db=db)


def _start_progress_bridge(
    job: dict,
    stop_event: threading.Event,
    *,
    start_pct: int = 18,
    max_pct: int = 86,
    step: int = 4,
    interval: float = 1.5,
    stage: str = "generating",
    stage_label: str = "正在调用生图模型绘制封面…",
) -> threading.Thread:
    """Smoothly advance progress while awaiting non-streaming API calls (e.g. image gen)."""
    update_job_status(
        job,
        pct=start_pct,
        stage=stage,
        stage_label=stage_label,
        force_persist=True,
    )

    def _tick() -> None:
        current = start_pct
        while not stop_event.wait(interval):
            with _lock:
                if job["status"] != "running":
                    break
            if current < max_pct:
                current = min(max_pct, current + step)
                update_job_status(job, pct=current, stage=stage, stage_label=stage_label)

    thread = threading.Thread(target=_tick, daemon=True, name=f"job-bridge-{job['id']}")
    thread.start()
    return thread


def update_audit_status(
    job: dict,
    *,
    pct: Optional[int] = None,
    stage: Optional[str] = None,
    stage_label: Optional[str] = None,
    tier_key: Optional[str] = None,
    tier_state: Optional[dict] = None,
    force_persist: bool = False,
) -> None:
    """Update live step text and per-tier status for a running `content_audit` job."""
    with _lock:
        if job["status"] != "running":
            return
        significant = force_persist
        if pct is not None:
            new_pct = max(job["progress"], min(95, int(pct)))
            if new_pct != job["progress"]:
                job["progress"] = new_pct
        if stage is not None and stage != job.get("stage"):
            job["stage"] = stage
            significant = True
        if stage_label is not None and stage_label != job.get("stage_label"):
            job["stage_label"] = stage_label
            job["summary"] = stage_label
        if tier_key and isinstance(tier_state, dict):
            tiers = job.setdefault("tier_progress", {})
            prev = tiers.get(tier_key) if isinstance(tiers.get(tier_key), dict) else {}
            if tier_state.get("state") and tier_state.get("state") != prev.get("state"):
                significant = True
            tiers[tier_key] = {**prev, **tier_state}
        now = time.monotonic()
        last = _audit_last_persist.get(job["id"], 0.0)
        if significant or (now - last) >= 0.45:
            _audit_last_persist[job["id"]] = now
            _persist(job)


def record_done(job: dict, result: dict, summary: str, model: str = "", db=None) -> dict:
    with _lock:
        job.update(status="done", result=result, summary=summary,
                   finished_at=_now_iso(), error=None, progress=100,
                   stage="done", stage_label=summary or "已完成")
        if model:
            job["model"] = model
        job["duration_ms"] = int((time.time() - _started_ts(job)) * 1000)
        _job_last_persist.pop(job["id"], None)
        _persist(job, db)
    return job


def record_fail(job: dict, error: object, db=None) -> dict:
    # 带异常类型名，避免再出现只有一个 "0" 的错误（那其实是 KeyError(0)）
    text = f"{type(error).__name__}: {error}" if isinstance(error, BaseException) else str(error)
    with _lock:
        job.update(status="failed", error=text[:500], finished_at=_now_iso(),
                   stage="failed", stage_label="执行失败")
        job["duration_ms"] = int((time.time() - _started_ts(job)) * 1000)
        _job_last_persist.pop(job["id"], None)
        _persist(job, db)
    return job


def _started_ts(job: dict) -> float:
    started = datetime.fromisoformat(job["started_at"])
    if started.tzinfo is None:
        started = started.replace(tzinfo=timezone.utc)
    return started.timestamp()


def get_job(job_id: str, db=None) -> Optional[dict]:
    own_session = db is None
    db = db or SessionLocal()
    try:
        row = db.get(GenerationJob, job_id)
        return json.loads(row.snapshot_json) if row else None
    finally:
        if own_session:
            db.close()


def latest_revision_image_job(revision_id: str, db) -> Optional[dict]:
    rows = db.query(GenerationJob).filter(
        GenerationJob.revision_id == revision_id,
    ).order_by(GenerationJob.started_at.desc(), GenerationJob.id.desc()).all()
    for row in rows:
        job = json.loads(row.snapshot_json)
        if job.get("kind") == "revision_image":
            return job
    return None


def list_jobs(limit: int = 10, db=None) -> list[dict]:
    own_session = db is None
    db = db or SessionLocal()
    try:
        rows = db.query(GenerationJob).order_by(GenerationJob.started_at.desc()).limit(limit).all()
        return [{k: v for k, v in json.loads(row.snapshot_json).items() if k not in ("result", "base_hash")} for row in rows]
    finally:
        if own_session:
            db.close()

def list_issues(db, *, page=1, size=20):
    """Only the latest unresolved content attempt per (date, difficulty), not job history."""
    seen = set()
    issues = []
    query = db.query(GenerationJob.snapshot_json).order_by(
        GenerationJob.started_at.desc(), GenerationJob.id.desc(),
    ).yield_per(200)
    fields = ("id", "kind", "date", "difficulty", "cefr_level", "model", "provider_name", "status", "progress",
              "stage", "stage_label", "started_at", "finished_at", "duration_ms", "error", "retry_of")
    for row in query:
        job = json.loads(row[0])
        if job.get("kind") not in ("autofill", "regenerate", "preview"):
            continue
        diff = job.get("difficulty") or "intermediate"
        key = (job.get("date"), diff)
        if key in seen:
            continue
        seen.add(key)
        if job.get("status") in ("failed", "running"):
            item = {field: job.get(field) for field in fields}
            item["difficulty"] = diff
            item["cefr_level"] = job.get("cefr_level") or cefr_for_difficulty(diff)
            issues.append(item)
    total = len(issues)
    pages = max(1, (total + size - 1) // size)
    page = min(page, pages)
    return {
        "items": issues[(page - 1) * size:page * size], "total": total,
        "failed_count": sum(job["status"] == "failed" for job in issues),
        "running_count": sum(job["status"] == "running" for job in issues),
        "page": page, "pages": pages, "size": size,
    }


def recover_interrupted_jobs(db):
    for row in db.query(GenerationJob).all():
        job = json.loads(row.snapshot_json)
        if job["status"] == "running":
            record_fail(job, "服务重启，生成任务已中断，请重新生成", db=db)

def backfill_revision_links(db):
    changed = False
    for row in db.query(GenerationJob).filter(GenerationJob.revision_id.is_(None)).all():
        revision_id = json.loads(row.snapshot_json).get("revision_id")
        if revision_id:
            row.revision_id = revision_id
            changed = True
    if changed:
        db.commit()


def _spawn(job_id: str, run) -> None:
    threading.Thread(target=run, daemon=True, name=f"gen-job-{job_id}").start()


def start_image_job(content_id: int, target_date: Optional[date] = None) -> Optional[dict]:
    """Generate artwork after content commit without delaying the API request."""
    with SessionLocal() as db:
        cfg = resolve_image_provider(db)
    if not (cfg.enabled and cfg.api_key):
        return None
    with _lock:
        existing = _image_running.get(content_id)
        if existing:
            return existing
        job = new_job("image", str(target_date or content_id), cfg.model)
        _image_running[content_id] = job

    def run():
        db = SessionLocal()
        try:
            content = db.query(DailyContent).filter_by(id=content_id).first()
            if content:
                update_job_status(job, pct=10, stage="preparing", stage_label="正在准备封面提示词…", force_persist=True)
                stop_event = threading.Event()
                bridge = _start_progress_bridge(
                    job,
                    stop_event,
                    stage="generating",
                    stage_label="正在调用生图模型绘制主题封面…",
                )
                try:
                    ok = asyncio.run(generate_content_image(db, content))
                finally:
                    stop_event.set()
                    bridge.join(timeout=0.5)
                if ok:
                    update_job_status(job, pct=94, stage="saving", stage_label="正在保存封面图片…", force_persist=True)
                    record_done(job, {"content_id": content_id}, "主题配图已就绪",
                                model=resolve_image_provider(db).model)
                else:
                    record_fail(job, "配图不可用，请检查后台 AI 设置的图像生成配置；已保留兜底图")
            else:
                record_fail(job, "内容已移除")
        except Exception:
            record_fail(job, "配图任务失败，已保留兜底图")
            logger.warning("image job unavailable for content %s", content_id)
        finally:
            db.close()
            with _lock:
                _image_running.pop(content_id, None)

    _spawn(f"image-{content_id}", run)
    return job


def start_revision_image_job(revision_id: str, retry_of=None) -> Optional[dict]:
    """Generate a draft-owned cover without blocking content generation or review."""
    with SessionLocal() as db:
        revision = db.get(ContentRevision, revision_id)
        if revision is not None and revision.status == "rejected":
            return None
        cfg = resolve_image_provider(db)
    if not (cfg.enabled and cfg.api_key):
        return None
    target_date = str(revision.target_date) if revision is not None else revision_id
    rev_diff = normalize_difficulty(getattr(revision, "difficulty", None)) if revision is not None else "intermediate"
    with _lock:
        existing = _revision_image_running.get(revision_id)
        if existing and existing.get("status") == "running":
            return existing
        job = new_job(
            "revision_image", target_date, cfg.model, retry_of=retry_of, revision_id=revision_id,
            difficulty=rev_diff,
        )
        _revision_image_running[revision_id] = job

    def run():
        db = SessionLocal()
        try:
            revision = db.get(ContentRevision, revision_id)
            if revision is None:
                record_fail(job, "课程草稿已移除", db=db)
                return
            update_job_status(job, pct=10, stage="preparing", stage_label="正在准备草稿封面提示词…", force_persist=True)
            stop_event = threading.Event()
            bridge = _start_progress_bridge(
                job,
                stop_event,
                stage="generating",
                stage_label="正在调用生图模型绘制课程封面…",
            )
            try:
                ok = asyncio.run(generate_revision_image(db, revision))
            finally:
                stop_event.set()
                bridge.join(timeout=0.5)
            if ok:
                update_job_status(job, pct=94, stage="saving", stage_label="正在保存封面图片…", force_persist=True)
                record_done(
                    job, {"revision_id": revision_id}, "主题封面已就绪", model=cfg.model, db=db,
                )
            else:
                record_fail(job, "主题封面生成失败，可手动重试；课程审核不受影响", db=db)
        except BaseException:  # noqa: BLE001 — background failure must become durable state
            db.rollback()
            logger.exception("revision image job %s failed", job["id"])
            record_fail(job, "主题封面生成失败，可手动重试；课程审核不受影响", db=db)
        finally:
            db.close()
            with _lock:
                if _revision_image_running.get(revision_id) is job:
                    _revision_image_running.pop(revision_id, None)

    try:
        _spawn(f"revision-image-{revision_id}", run)
    except BaseException:
        with _lock:
            if _revision_image_running.get(revision_id) is job:
                _revision_image_running.pop(revision_id, None)
            record_fail(job, "主题封面任务启动失败，可手动重试；课程审核不受影响")
        raise
    return job


def start_revision_image_job_safely(revision_id: str) -> Optional[dict]:
    """Cover scheduling is optional and must never rewrite a completed content job."""
    try:
        return start_revision_image_job(revision_id)
    except Exception:  # noqa: BLE001 — automatic artwork is isolated from content generation
        logger.exception("could not start automatic cover generation for revision %s", revision_id)
        return None


def start_category_image_job(category: str) -> Optional[dict]:
    """后台重新生成大类默认封面（付费操作，force 覆盖）。返回 job 供管理端轮询。"""
    with SessionLocal() as db:
        cfg = resolve_image_provider(db)
    if not (cfg.enabled and cfg.api_key):
        return None
    with _lock:
        existing = _category_running.get(category)
        if existing:
            return existing
        job = new_job("category", category, cfg.model)
        _category_running[category] = job

    def run():
        db = SessionLocal()
        try:
            update_job_status(job, pct=10, stage="preparing", stage_label="正在准备大类封面提示词…", force_persist=True)
            stop_event = threading.Event()
            bridge = _start_progress_bridge(
                job,
                stop_event,
                stage="generating",
                stage_label="正在调用生图模型绘制大类封面…",
            )
            try:
                created = asyncio.run(generate_category_image(db, category, force=True))
            finally:
                stop_event.set()
                bridge.join(timeout=0.5)
            update_job_status(job, pct=94, stage="saving", stage_label="正在保存大类封面…", force_persist=True)
            record_done(job, {"category": category, "created": created},
                        "大类封面已更新", model=resolve_image_provider(db).model)
        except BaseException as exc:  # noqa: BLE001 — 线程内任何异常都要落记录
            db.rollback()
            logger.exception("category image job %s failed", job["id"])
            record_fail(job, exc)
        finally:
            db.close()
            with _lock:
                _category_running.pop(category, None)

    _spawn(f"category-{category}", run)
    return job


def start_distractor_prewarm_job(content_id: int, target_date: Optional[date] = None) -> Optional[dict]:
    """后台预热一门课全部选择题的 AI 干扰项（发布钩子/手动补齐/重试）。

    已缓存的组合在任务内秒查跳过，不重复付费调用；部分失败可重跑补齐。
    """
    from app.utils.ai_client import HARD_DISTRACTOR_PROMPT_KEY

    with SessionLocal() as db:
        provider = resolve_provider(db, prompt_key=HARD_DISTRACTOR_PROMPT_KEY)
    if not provider.api_key:
        # 没有文本模型 Key 时预热必然全失败，不建任务（学员端照常走词库兜底）
        return None
    model = provider.model
    with _lock:
        existing = _prewarm_running.get(content_id)
        if existing:
            return existing
        job = new_job("distractor", str(target_date or content_id), model)
        job["content_id"] = content_id  # 随 snapshot_json 持久化，供失败重试
        _prewarm_running[content_id] = job

    def run():
        db = SessionLocal()
        try:
            from app.routers.quiz import prewarm_content_distractors

            def _on_prewarm_progress(pct: int, label: str) -> None:
                update_job_status(job, pct=pct, stage="generating", stage_label=label)

            kwargs: dict[str, Any] = {}
            if _accepts_kwarg(prewarm_content_distractors, "on_progress"):
                kwargs["on_progress"] = _on_prewarm_progress
            stats = asyncio.run(prewarm_content_distractors(db, content_id, **kwargs))
            if stats["questions"] == 0:
                record_done(job, stats, "该课没有可 AI 增强的选择题", model=model, db=db)
            elif stats["ready"] >= stats["questions"]:
                record_done(job, stats, f"干扰项已预热 {stats['ready']}/{stats['questions']}", model=model, db=db)
            else:
                record_fail(
                    job,
                    f"预热完成 {stats['ready']}/{stats['questions']}，失败 {stats['failed']}；"
                    "已缓存部分不会重复生成，可在生成异常里重试补齐",
                    db=db,
                )
        except BaseException as exc:  # noqa: BLE001 — 线程内任何异常都要落记录
            db.rollback()
            logger.exception("distractor prewarm job %s failed", job["id"])
            record_fail(job, exc)
        finally:
            db.close()
            with _lock:
                _prewarm_running.pop(content_id, None)

    _spawn(f"prewarm-{content_id}", run)
    return job


def start_preview_job(target: date, difficulty: str = "intermediate") -> dict:
    """Generate a durable review draft without changing the public lesson."""
    diff = normalize_difficulty(difficulty) or "intermediate"
    existing = find_running(target.isoformat(), "preview", difficulty=diff)
    if existing:
        return existing
    job = new_job("preview", target.isoformat(), difficulty=diff)

    def run():
        db = SessionLocal()
        try:
            from app.utils.content_gen import resolve_content_provider

            gen_kwargs: dict[str, Any] = {
                "on_progress": _progress_updater(job),
                "difficulty": diff,
            }
            if _accepts_kwarg(generate_day_content, "on_status"):
                gen_kwargs["on_status"] = lambda **kw: update_job_status(job, **kw)
            day = asyncio.run(generate_day_content(db, target, **gen_kwargs))
            update_job_status(job, pct=95, stage="saving", stage_label="正在校验并写入待审核草稿…", force_persist=True)
            model = resolve_content_provider(db, diff).model
            day["model"] = model
            revision = stage_content(db, ContentImport(**day), job["base_hash"])
            supersede_sibling_active_revisions(
                db,
                target,
                diff,
                revision.id,
                reason="已被新生成的同难度草稿替代",
            )
            db.commit()
            job["revision_id"] = revision.id
            record_done(job, day, f"待审核 {len(day['phrases'])} 短语 / {len(day['words'])} 单词", model, db=db)
            start_revision_image_job_safely(revision.id)
        except BaseException as exc:  # noqa: BLE001 — 任务线程里任何异常都要落进记录
            db.rollback()
            logger.exception("preview job %s failed", job["id"])
            record_fail(job, exc)
        finally:
            db.close()

    _spawn(job["id"], run)
    return job


def start_regenerate_job(target: date, retry_of=None, difficulty: str = "intermediate") -> dict:
    """Generate a replacement revision; administrators publish it separately."""
    diff = normalize_difficulty(difficulty) or "intermediate"
    with _lock:
        existing = next((
            job for job in _jobs.values()
            if job["date"] == target.isoformat()
            and (job.get("difficulty") or "intermediate") == diff
            and job["status"] == "running"
            and job["kind"] in ("regenerate", "autofill", "preview")
        ), None)
        if existing:
            return existing
        job = new_job("regenerate", target.isoformat(), retry_of=retry_of, difficulty=diff)

    def run():
        db = SessionLocal()
        try:
            from app.utils.content_gen import resolve_content_provider

            active_cfg = resolve_content_provider(db, diff)
            with _lock:
                if (
                    job.get("model") != active_cfg.model
                    or job.get("provider_name") != active_cfg.provider_name
                ):
                    job["model"] = active_cfg.model
                    job["provider_id"] = active_cfg.provider_id
                    job["provider_name"] = active_cfg.provider_name
                    _persist(job, db)
            gen_kwargs: dict[str, Any] = {
                "on_progress": _progress_updater(job),
                "difficulty": diff,
            }
            if _accepts_kwarg(generate_day_content, "on_status"):
                gen_kwargs["on_status"] = lambda **kw: update_job_status(job, **kw)
            day = asyncio.run(generate_day_content(db, target, **gen_kwargs))
            update_job_status(job, pct=95, stage="saving", stage_label="正在校验并写入待审核草稿…", force_persist=True)
            revision = stage_content(db, ContentImport(**day), job["base_hash"])
            supersede_sibling_active_revisions(
                db,
                target,
                diff,
                revision.id,
                reason="已被新生成的同难度草稿替代",
            )
            db.commit()
            job["revision_id"] = revision.id
            result = {
                "revision_id": revision.id,
                "date": str(target),
                "difficulty": diff,
                "cefr_level": cefr_for_difficulty(diff),
                "phrases": len(day["phrases"]),
                "words": len(day["words"]),
            }
            record_done(job, result, f"待审核 {result['phrases']} 短语 / {result['words']} 单词", active_cfg.model, db=db)
            start_revision_image_job_safely(revision.id)
        except BaseException as exc:  # noqa: BLE001
            db.rollback()
            logger.exception("regenerate job %s failed", job["id"])
            record_fail(job, exc)
        finally:
            db.close()

    _spawn(job["id"], run)
    return job


def start_day_audit_job(
    target: date,
    *,
    provider_id: Optional[str] = None,
    model: Optional[str] = None,
    thinking_enabled: Optional[bool] = None,
    difficulties: Optional[list[str]] = None,
) -> dict:
    """后台启动按日三档联合 AI 审核任务，立即返回 job_id 供前端轮询。"""
    from app.utils.content_audit import AUDIT_PROMPT_KEY, run_day_ai_audit

    date_str = target.isoformat()
    with SessionLocal() as db:
        cfg = resolve_provider(
            db,
            prompt_key=AUDIT_PROMPT_KEY,
            provider_id=provider_id,
            model=model,
        )
    if not cfg.api_key:
        raise ValueError("所选模型供应商未配置 API Key，请先在「AI 模型与提示词」完善配置")
    if not (cfg.model or "").strip():
        raise ValueError("所选模型供应商未指定模型名称")

    with _lock:
        existing = _audit_running.get(date_str)
        if existing and existing.get("status") == "running":
            return existing
        job = new_job("content_audit", date_str, model=cfg.model)
        job["provider_id"] = cfg.provider_id
        job["provider_name"] = cfg.provider_name
        job["protocol"] = cfg.protocol
        _persist(job)
        _audit_running[date_str] = job

    def run():
        db = SessionLocal()
        try:
            result = asyncio.run(
                run_day_ai_audit(
                    db,
                    target,
                    provider_id=provider_id,
                    model=model,
                    thinking_enabled=thinking_enabled,
                    difficulties=difficulties,
                    on_progress=_progress_updater(job),
                    on_status=lambda **kw: update_audit_status(job, **kw),
                )
            )
            summary = (
                f"已审核 {result['audited_count']} 档"
                + (
                    f"（新增 {result['staged_draft_count']} 份待审核修订草稿）"
                    if result.get("staged_draft_count")
                    else ""
                )
            )
            with _lock:
                job["stage"] = "done"
                job["stage_label"] = f"审计完成 · {summary}"
                _audit_last_persist.pop(job["id"], None)
            record_done(job, result, summary, model=result.get("auditor_model") or cfg.model, db=db)
        except BaseException as exc:  # noqa: BLE001
            db.rollback()
            logger.exception("day audit job %s failed", job["id"])
            record_fail(job, exc)
        finally:
            db.close()
            with _lock:
                _audit_last_persist.pop(job["id"], None)
                if _audit_running.get(date_str) is job:
                    _audit_running.pop(date_str, None)

    _spawn(job["id"], run)
    return job


def update_replace_status(
    job: dict,
    *,
    pct: Optional[int] = None,
    stage: Optional[str] = None,
    stage_label: Optional[str] = None,
    tier_key: Optional[str] = None,
    tier_state: Optional[dict] = None,
    force_persist: bool = False,
) -> None:
    """Update live step text and per-tier progress for a running `replace_theme` job."""
    with _lock:
        if job["status"] != "running":
            return
        significant = force_persist
        if pct is not None:
            new_pct = max(job["progress"], min(95, int(pct)))
            if new_pct != job["progress"]:
                job["progress"] = new_pct
        if stage is not None and stage != job.get("stage"):
            job["stage"] = stage
            significant = True
        if stage_label is not None and stage_label != job.get("stage_label"):
            job["stage_label"] = stage_label
            job["summary"] = stage_label
        if tier_key and isinstance(tier_state, dict):
            tiers = job.setdefault("tier_progress", {})
            prev = tiers.get(tier_key) if isinstance(tiers.get(tier_key), dict) else {}
            if tier_state.get("state") and tier_state.get("state") != prev.get("state"):
                significant = True
            tiers[tier_key] = {**prev, **tier_state}
        now = time.monotonic()
        last = _replace_last_persist.get(job["id"], 0.0)
        if significant or (now - last) >= 0.45:
            _replace_last_persist[job["id"]] = now
            _persist(job)


def find_running_replace_theme(date_str: str) -> Optional[dict]:
    with _lock:
        job = _replace_running.get(date_str)
        if job and job.get("status") == "running":
            return job
    return None


def _call_generate_day_content(db: Session, target: date, **kwargs):
    filtered = {
        k: v for k, v in kwargs.items()
        if v is not None and _accepts_kwarg(generate_day_content, k)
    }
    return generate_day_content(db, target, **filtered)


def start_replace_theme_job(
    target: date,
    *,
    mode: str = "auto",
    category: Optional[str] = None,
    theme_zh: Optional[str] = None,
    theme_en: Optional[str] = None,
) -> dict:
    """后台原子替换指定日期三档课程主题（先锁定中级新主题，再并发生成初级与高级，统一落待评审）。"""
    from app.utils.content_gen import resolve_content_provider

    date_str = target.isoformat()
    with SessionLocal() as db:
        can_replace, blocked_reason, _ = day_theme_replace_guard(db, target)
        if not can_replace:
            raise ValueError(blocked_reason or "该日期不支持替换主题")
        cfg = resolve_content_provider(db, "intermediate")
    if not cfg.api_key:
        raise ProviderError("未配置内容生成模型 API Key，请先在「AI 模型与提示词」完善配置")
    if not (cfg.model or "").strip():
        raise ValueError("内容生成供应商未指定模型名称")

    with _lock:
        existing = _replace_running.get(date_str)
        if existing and existing.get("status") == "running":
            return existing
        conflict = next((
            j for j in _jobs.values()
            if j.get("date") == date_str
            and j.get("status") == "running"
            and j.get("kind") in ("preview", "regenerate", "autofill")
        ), None)
        if conflict is not None:
            raise ValueError("该日期已有课程生成任务正在运行，请稍后再试")

        job = new_job("replace_theme", date_str, model=cfg.model)
        job["mode"] = mode
        job["requested_category"] = category
        job["requested_theme_zh"] = theme_zh
        job["requested_theme_en"] = theme_en
        job["tier_progress"] = {
            "intermediate": {"state": "queued", "progress": 0, "label": "等待生成并锁定新主题…"},
            "beginner": {"state": "queued", "progress": 0, "label": "等待新主题确定…"},
            "advanced": {"state": "queued", "progress": 0, "label": "等待新主题确定…"},
        }
        _persist(job)
        _replace_running[date_str] = job

    def run():
        db = SessionLocal()
        try:
            can_replace_now, blocked_now, _ = day_theme_replace_guard(db, target)
            if not can_replace_now:
                record_fail(job, blocked_now or "该日期已有学员记录，已取消替换", db=db)
                return

            active_cfg = resolve_content_provider(db, "intermediate")
            current_themes = _current_day_themes(db, target)
            prev_theme_zh = current_themes[0][1] if current_themes else ""
            prev_theme_en = current_themes[0][2] if current_themes else ""
            base_hashes = {
                diff: content_hash(db, target, diff)
                for diff in ("beginner", "intermediate", "advanced")
            }

            custom_override = None
            if mode == "custom":
                clean_cat = (category or "").strip()
                custom_override = {
                    "category": clean_cat,
                    "category_zh": CATEGORY_LABELS.get(clean_cat, clean_cat),
                    "theme_zh": (theme_zh or "").strip(),
                    "theme_en": (theme_en or "").strip(),
                }

            async def _execute() -> tuple[dict[str, dict], dict[str, str]]:
                # Phase 1: generate lead intermediate tier first to lock unified day theme
                update_replace_status(
                    job,
                    pct=10,
                    stage="lead_generating",
                    stage_label="第 2/4 步 · 正在生成中级（B1-B2）并锁定新主题…",
                    tier_key="intermediate",
                    tier_state={"state": "running", "progress": 10, "label": "正在构思并生成中级课程…"},
                    force_persist=True,
                )

                def _on_inter_status(pct: Optional[int] = None, stage: Optional[str] = None, stage_label: Optional[str] = None) -> None:
                    raw_pct = 10 if pct is None else int(pct)
                    overall_pct = 10 + int(max(0, min(95, raw_pct)) * 0.27)
                    update_replace_status(
                        job,
                        pct=overall_pct,
                        tier_key="intermediate",
                        tier_state={
                            "state": "running",
                            "progress": max(10, min(95, raw_pct)),
                            "label": stage_label or "正在生成中级课程…",
                        },
                    )

                inter_day = await _call_generate_day_content(
                    db,
                    target,
                    difficulty="intermediate",
                    force_new_theme=(mode == "auto"),
                    override_category=(category.strip() if (mode == "auto" and category) else None),
                    override_theme=custom_override,
                    extra_excluded_themes=(current_themes if mode == "auto" else None),
                    on_status=_on_inter_status,
                )
                locked_theme = {
                    "category": inter_day["category"],
                    "category_zh": inter_day["category_zh"],
                    "theme_zh": inter_day["theme_zh"],
                    "theme_en": inter_day["theme_en"],
                }
                update_replace_status(
                    job,
                    pct=38,
                    stage="siblings_generating",
                    stage_label=f"第 3/4 步 · 新主题「{locked_theme['theme_zh']}」已锁定，并发生成初级与高级…",
                    tier_key="intermediate",
                    tier_state={"state": "done", "progress": 100, "label": f"已锁定「{locked_theme['theme_zh']}」"},
                    force_persist=True,
                )

                sibling_pcts = {"beginner": 10, "advanced": 10}

                async def _run_sibling(sib_diff: str) -> dict:
                    update_replace_status(
                        job,
                        tier_key=sib_diff,
                        tier_state={"state": "running", "progress": 10, "label": "正在按新主题生成…"},
                        force_persist=True,
                    )

                    def _on_sib_status(pct: Optional[int] = None, stage: Optional[str] = None, stage_label: Optional[str] = None) -> None:
                        raw_pct = 10 if pct is None else int(pct)
                        sibling_pcts[sib_diff] = max(10, min(95, raw_pct))
                        avg_sib = (sibling_pcts["beginner"] + sibling_pcts["advanced"]) / 2
                        overall_pct = 38 + int(avg_sib * 0.54)
                        update_replace_status(
                            job,
                            pct=overall_pct,
                            tier_key=sib_diff,
                            tier_state={
                                "state": "running",
                                "progress": sibling_pcts[sib_diff],
                                "label": stage_label or "正在按新主题生成…",
                            },
                        )

                    sib_db = SessionLocal()
                    try:
                        sib_day = await _call_generate_day_content(
                            sib_db,
                            target,
                            difficulty=sib_diff,
                            override_theme=locked_theme,
                            on_status=_on_sib_status,
                        )
                    finally:
                        sib_db.close()

                    sibling_pcts[sib_diff] = 100
                    update_replace_status(
                        job,
                        tier_key=sib_diff,
                        tier_state={"state": "done", "progress": 100, "label": "生成完成"},
                        force_persist=True,
                    )
                    return sib_day

                beg_day, adv_day = await asyncio.gather(
                    _run_sibling("beginner"),
                    _run_sibling("advanced"),
                )
                return {"beginner": beg_day, "intermediate": inter_day, "advanced": adv_day}, locked_theme

            generated, locked_theme = asyncio.run(_execute())

            update_replace_status(
                job,
                pct=93,
                stage="saving",
                stage_label="第 4/4 步 · 正在校验并原子替换三档待评审草稿…",
                force_persist=True,
            )

            can_commit, blocked_commit, _ = day_theme_replace_guard(db, target)
            if not can_commit:
                record_fail(job, blocked_commit or "生成期间该日期已有学员记录，已中止替换", db=db)
                return

            revisions: dict[str, ContentRevision] = {}
            supersede_reason = f"管理员已替换当日主题为「{locked_theme['theme_zh']}」"
            for diff in ("intermediate", "beginner", "advanced"):
                day_payload = dict(generated[diff])
                day_payload["model"] = active_cfg.model
                rev = stage_content(
                    db,
                    ContentImport(**day_payload),
                    base_hashes[diff],
                    inherit_sibling_image=False,
                    commit=False,
                )
                supersede_sibling_active_revisions(
                    db,
                    target,
                    diff,
                    rev.id,
                    reason=supersede_reason,
                    inherit_image=False,
                )
                revisions[diff] = rev
            db.commit()

            with _lock:
                job["revision_id"] = revisions["intermediate"].id
                job["revision_ids"] = {diff: revisions[diff].id for diff in ("beginner", "intermediate", "advanced")}

            cover_job = start_revision_image_job_safely(revisions["intermediate"].id)
            result = {
                "date": date_str,
                "mode": mode,
                "previous_theme_zh": prev_theme_zh,
                "previous_theme_en": prev_theme_en,
                "theme_zh": locked_theme["theme_zh"],
                "theme_en": locked_theme["theme_en"],
                "category": locked_theme["category"],
                "category_zh": locked_theme["category_zh"],
                "cover_started": bool(cover_job),
                "cover_job_id": cover_job["id"] if cover_job else None,
                "tiers": [
                    {
                        "difficulty": diff,
                        "cefr_level": cefr_for_difficulty(diff),
                        "revision_id": revisions[diff].id,
                        "status": revisions[diff].status,
                        "phrase_count": len(generated[diff]["phrases"]),
                        "word_count": len(generated[diff]["words"]),
                    }
                    for diff in ("beginner", "intermediate", "advanced")
                ],
            }
            summary = f"已替换为「{locked_theme['theme_zh']}」（三档待评审）"
            with _lock:
                job["stage"] = "done"
                job["stage_label"] = summary
                _replace_last_persist.pop(job["id"], None)
            record_done(job, result, summary, model=active_cfg.model, db=db)
        except BaseException as exc:  # noqa: BLE001
            db.rollback()
            logger.exception("replace theme job %s failed", job["id"])
            record_fail(job, exc, db=db)
        finally:
            db.close()
            with _lock:
                _replace_last_persist.pop(job["id"], None)
                if _replace_running.get(date_str) is job:
                    _replace_running.pop(date_str, None)

    try:
        _spawn(job["id"], run)
    except BaseException:
        with _lock:
            _replace_last_persist.pop(job["id"], None)
            if _replace_running.get(date_str) is job:
                _replace_running.pop(date_str, None)
            record_fail(job, "替换主题任务启动失败，请重试")
        raise
    return job


def _progress_updater(job: dict, db=None):
    """流式输出 → 任务进度；节流到 ~0.5s 一次，避免高频抢锁。"""
    state = {"last": 0.0}

    def on_progress(pct: int) -> None:
        now = time.monotonic()
        if pct < 95 and now - state["last"] < 0.5:
            return
        state["last"] = now
        update_progress(job, pct, db=db)

    return on_progress
