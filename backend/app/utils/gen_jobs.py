"""生成任务：LLM 生成放后台线程跑，任务状态进程内可查。

动机：预览/重新生成是同步长请求（慢模型 1-5 分钟），经 nginx 默认
60s proxy_read_timeout 必然 504。改为「POST 立即返回 job_id + 前端轮询」，
任何一层都不会超时，且每次生成（含自动补货）都留有可查的记录。

任务表在进程内存里（单 worker 部署足够），容器重启即清空——
它只用于观察近期生成，不是审计日志。
"""

import asyncio
import logging
import threading
import time
import uuid
from datetime import date, datetime, timezone
from typing import Optional

from app.database import SessionLocal  # 测试里替换为测试库
from app.config import get_settings
from app.utils.content_gen import generate_day_content
from app.utils.content_store import upsert_day_content
from app.utils.provider import resolve_provider
from app.schemas.daily import ContentImport
from app.models.daily import DailyContent
from app.utils.image_gen import generate_content_image, image_generation_enabled

logger = logging.getLogger("easyspeak.gen_jobs")

MAX_JOBS = 30  # 只保留最近 N 条记录

_jobs: dict[str, dict] = {}
_lock = threading.RLock()
_image_running: dict[int, dict] = {}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def reset() -> None:
    """测试隔离用。"""
    with _lock:
        _jobs.clear()


def find_running(date_str: str, kind: str) -> Optional[dict]:
    with _lock:
        for job in _jobs.values():
            if job["status"] == "running" and job["kind"] == kind and job["date"] == date_str:
                return job
    return None


def new_job(kind: str, date_str: str, model: str = "") -> dict:
    job = {
        "id": uuid.uuid4().hex[:12],
        "kind": kind,  # preview 预览草稿 / regenerate 覆盖生成 / autofill 自动补货
        "date": date_str,
        "model": model,
        "status": "running",
        "progress": 0,  # 0-95 由流式输出估算，100 = 完成
        "started_at": _now_iso(),
        "finished_at": None,
        "duration_ms": None,
        "summary": "",
        "result": None,
        "error": None,
    }
    with _lock:
        _jobs[job["id"]] = job
        while len(_jobs) > MAX_JOBS:
            oldest = min(_jobs, key=lambda k: _jobs[k]["started_at"])
            del _jobs[oldest]
    return job


def update_progress(job: dict, pct: int) -> None:
    with _lock:
        if job["status"] == "running":
            job["progress"] = max(job["progress"], min(95, int(pct)))


def record_done(job: dict, result: dict, summary: str, model: str = "") -> dict:
    with _lock:
        job.update(status="done", result=result, summary=summary,
                   finished_at=_now_iso(), error=None, progress=100)
        if model:
            job["model"] = model
        job["duration_ms"] = int((time.time() - _started_ts(job)) * 1000)
    return job


def record_fail(job: dict, error: object) -> dict:
    # 带异常类型名，避免再出现只有一个 "0" 的错误（那其实是 KeyError(0)）
    text = f"{type(error).__name__}: {error}" if isinstance(error, BaseException) else str(error)
    with _lock:
        job.update(status="failed", error=text[:500], finished_at=_now_iso())
        job["duration_ms"] = int((time.time() - _started_ts(job)) * 1000)
    return job


def _started_ts(job: dict) -> float:
    started = datetime.fromisoformat(job["started_at"])
    if started.tzinfo is None:
        started = started.replace(tzinfo=timezone.utc)
    return started.timestamp()


def get_job(job_id: str) -> Optional[dict]:
    with _lock:
        job = _jobs.get(job_id)
        return dict(job) if job else None


def list_jobs(limit: int = 10) -> list[dict]:
    with _lock:
        jobs = sorted(_jobs.values(), key=lambda j: j["started_at"], reverse=True)[:limit]
        # 列表不带大 result，只留摘要
        return [{k: v for k, v in job.items() if k != "result"} for job in jobs]


def _spawn(job_id: str, run) -> None:
    threading.Thread(target=run, daemon=True, name=f"gen-job-{job_id}").start()


def start_image_job(content_id: int, target_date: Optional[date] = None) -> Optional[dict]:
    """Generate artwork after content commit without delaying the API request."""
    if not image_generation_enabled():
        return None
    with _lock:
        existing = _image_running.get(content_id)
        if existing:
            return existing
        job = new_job("image", str(target_date or content_id), get_settings().ELEVENLABS_IMAGE_MODEL)
        _image_running[content_id] = job

    def run():
        db = SessionLocal()
        try:
            content = db.query(DailyContent).filter_by(id=content_id).first()
            if content:
                ok = asyncio.run(generate_content_image(db, content))
                if ok:
                    record_done(job, {"content_id": content_id}, "主题配图已就绪",
                                model=get_settings().ELEVENLABS_IMAGE_MODEL)
                else:
                    record_fail(job, "配图不可用，请检查 ElevenLabs Pro 套餐与图像权限；已保留兜底图")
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


def start_preview_job(target: date) -> dict:
    """生成替换草稿（不落库）。同日同类型任务在跑则复用。"""
    existing = find_running(target.isoformat(), "preview")
    if existing:
        return existing
    job = new_job("preview", target.isoformat())

    def run():
        db = SessionLocal()
        try:
            day = asyncio.run(generate_day_content(db, target, on_progress=_progress_updater(job)))
            model = resolve_provider(db).model
            day["model"] = model
            record_done(job, day, f"草稿 {len(day['phrases'])} 短语 / {len(day['words'])} 单词", model)
        except BaseException as exc:  # noqa: BLE001 — 任务线程里任何异常都要落进记录
            logger.exception("preview job %s failed", job["id"])
            record_fail(job, exc)
        finally:
            db.close()

    _spawn(job["id"], run)
    return job


def start_regenerate_job(target: date) -> dict:
    """覆盖式重新生成并入库。同日同类型任务在跑则复用。"""
    existing = find_running(target.isoformat(), "regenerate")
    if existing:
        return existing
    job = new_job("regenerate", target.isoformat())

    def run():
        db = SessionLocal()
        try:
            day = asyncio.run(generate_day_content(db, target, on_progress=_progress_updater(job)))
            result = upsert_day_content(db, ContentImport(**day))
            start_image_job(result["content_id"], target)
            model = resolve_provider(db).model
            record_done(job, result, f"已入库 {result['phrases']} 短语 / {result['words']} 单词", model)
        except BaseException as exc:  # noqa: BLE001
            logger.exception("regenerate job %s failed", job["id"])
            record_fail(job, exc)
        finally:
            db.close()

    _spawn(job["id"], run)
    return job


def _progress_updater(job: dict):
    """流式输出 → 任务进度；节流到 ~0.5s 一次，避免高频抢锁。"""
    state = {"last": 0.0}

    def on_progress(pct: int) -> None:
        now = time.monotonic()
        if pct < 95 and now - state["last"] < 0.5:
            return
        state["last"] = now
        update_progress(job, pct)

    return on_progress
