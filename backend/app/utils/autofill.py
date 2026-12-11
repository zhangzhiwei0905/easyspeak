"""自动补货：保证今天起 RUNWAY_DAYS 天内每天三档难度（初级/中级/高级）都有学习内容。

替代服务器 cron——后端进程内启动一个后台循环（见 main.py lifespan），
定期检查缺口并逐日逐档生成。生成一律走 content_gen（管理员在后台可改的那份
提示词）+ provider 配置（管理员配置的同一个模型），是唯一的生成入口。

同日先生成中级（确定当天唯一主题），随后生成初级与高级复用同主题，
且每日最多触发 1 次封面生图任务，其余两档自动复用同日封面。
"""

import asyncio
import json
import logging
import threading
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from app.database import SessionLocal
from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.schemas.daily import ContentImport
from app.utils import gen_jobs
from app.utils.activity import shanghai_today
from app.utils.content_gen import generate_day_content, resolve_content_provider
from app.utils.difficulty import cefr_for_difficulty, normalize_difficulty
from app.utils.provider import ProviderError, get_setting, set_setting
from app.utils.publication import stage_content
from app.utils.rotation import EPOCH

logger = logging.getLogger("easyspeak.autofill")

RUNWAY_DAYS = 4            # 今天之后保有的天数（共 5 天 × 3 档 = 15 份，控制 token 成本）
CHECK_INTERVAL = 6 * 3600  # 循环检查间隔（秒）
STARTUP_DELAY = 20         # 启动后先等数据库/网络就绪
LOCK_STALE_SECONDS = 30 * 60

# 先跑中级确定当天主题，再跑初级/高级复用同主题
AUTOFILL_DIFFICULTIES = ("intermediate", "beginner", "advanced")

ENABLED_KEY = "autofill.enabled"
LAST_RUN_KEY = "autofill.last_run"
LAST_RESULT_KEY = "autofill.last_result"
LOCK_KEY = "autofill.lock"

# 进程内运行状态（单 worker 部署；DB 锁兜底防多 worker 重复生成）
_running = False


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def is_enabled(db) -> bool:
    return (get_setting(db, ENABLED_KEY) or "1") == "1"


def _existing_slots(db, start: date, end: date) -> set[tuple[date, str]]:
    existing: set[tuple[date, str]] = {
        (row[0], normalize_difficulty(row[1]) or "intermediate")
        for row in db.query(DailyContent.date, DailyContent.difficulty)
        .filter(DailyContent.date >= start, DailyContent.date <= end)
        .all()
    }
    existing.update(
        (row[0], normalize_difficulty(row[1]) or "intermediate")
        for row in db.query(ContentRevision.target_date, ContentRevision.difficulty)
        .filter(
            ContentRevision.target_date >= start,
            ContentRevision.target_date <= end,
            ContentRevision.status.in_(("pending", "approved", "released")),
        )
        .all()
    )
    return existing


def missing_slots(db) -> list[tuple[date, str]]:
    """今天..今天+RUNWAY_DAYS 里缺失的 (日期, 难度) 槽位。"""
    today = shanghai_today()
    horizon = today + timedelta(days=RUNWAY_DAYS)
    existing = _existing_slots(db, today, horizon)
    slots: list[tuple[date, str]] = []
    for i in range(RUNWAY_DAYS + 1):
        d = today + timedelta(days=i)
        if d < EPOCH:
            continue
        for diff in AUTOFILL_DIFFICULTIES:
            if (d, diff) not in existing:
                slots.append((d, diff))
    return slots


def missing_dates(db) -> list[date]:
    """今天..今天+RUNWAY_DAYS 里至少缺一个难度档位的日期。"""
    seen: set[date] = set()
    dates: list[date] = []
    for d, _ in missing_slots(db):
        if d not in seen:
            seen.add(d)
            dates.append(d)
    return dates


def trim_beyond_horizon(db) -> int:
    """Compatibility entry point: publication history has no implicit deletion."""
    return 0


def _try_acquire_lock(db) -> bool:
    raw = get_setting(db, LOCK_KEY)
    if raw:
        try:
            locked_at = datetime.fromisoformat(raw)
            if locked_at.tzinfo is None:
                locked_at = locked_at.replace(tzinfo=timezone.utc)
            if (datetime.now(timezone.utc) - locked_at).total_seconds() < LOCK_STALE_SECONDS:
                return False
        except ValueError:
            pass
    set_setting(db, LOCK_KEY, _now_iso())
    db.commit()
    return True


def _release_lock(db) -> None:
    set_setting(db, LOCK_KEY, None)
    db.commit()


def _day_has_cover(db, target: date) -> bool:
    has_live = (
        db.query(DailyContent.id)
        .filter(DailyContent.date == target, DailyContent.image_path.isnot(None))
        .first()
        is not None
    )
    if has_live:
        return True
    return (
        db.query(ContentRevision.id)
        .filter(
            ContentRevision.target_date == target,
            ContentRevision.status != "rejected",
            ContentRevision.image_path.isnot(None),
        )
        .first()
        is not None
    )


async def _pass_async(db) -> dict:
    """补货核心：拿锁 → 逐日逐档生成缺失槽位 → 每日共享 1 次封面生图 → 记录结果。"""
    global _running
    if not _try_acquire_lock(db):
        logger.info("autofill: 另一进程持有锁，跳过本轮")
        return {"started": False, "running": False, "filled": 0, "failed": 0,
                "errors": ["另一进程正在补货"]}

    _running = True
    filled, failed, errors = 0, 0, []
    trimmed = trim_beyond_horizon(db)
    if trimmed:
        logger.info("autofill: 裁掉 %d 天超出 %d 天窗口的未来内容", trimmed, RUNWAY_DAYS)

    dates = missing_dates(db)
    existing = _existing_slots(db, min(dates), max(dates)) if dates else set()
    planned_slots = [
        (d, diff)
        for d in dates
        for diff in AUTOFILL_DIFFICULTIES
        if (d, diff) not in existing
    ]
    missing_before = len(planned_slots)
    stop_early = False

    try:
        for d in dates:
            if stop_early:
                break
            day_diffs = [diff for diff in AUTOFILL_DIFFICULTIES if (d, diff) not in existing]
            cover_scheduled = _day_has_cover(db, d)
            for diff in day_diffs:
                job = gen_jobs.new_job("autofill", d.isoformat(), db=db, difficulty=diff)
                try:
                    gen_kwargs = {"difficulty": diff}
                    if gen_jobs._accepts_kwarg(generate_day_content, "on_progress"):
                        gen_kwargs["on_progress"] = gen_jobs._progress_updater(job, db=db)
                    if gen_jobs._accepts_kwarg(generate_day_content, "on_status"):
                        gen_kwargs["on_status"] = lambda **kw: gen_jobs.update_job_status(job, **kw, db=db)
                    day = await generate_day_content(db, d, **gen_kwargs)
                    gen_jobs.update_job_status(job, pct=95, stage="saving", stage_label="正在写入待审核草稿…", force_persist=True, db=db)
                    day = {**day, "difficulty": diff, "cefr_level": cefr_for_difficulty(diff)}
                    revision = stage_content(db, ContentImport(**day), job["base_hash"])
                    job["revision_id"] = revision.id
                    filled += 1
                    logger.info("autofill: %s [%s] 已生成（%s）", d, diff, day.get("theme_zh"))
                    gen_jobs.record_done(
                        job,
                        {
                            "date": d.isoformat(),
                            "difficulty": diff,
                            "cefr_level": cefr_for_difficulty(diff),
                            "theme_zh": day.get("theme_zh"),
                            "revision_id": revision.id,
                        },
                        f"待审核 {len(day['phrases'])} 短语 / {len(day['words'])} 单词",
                        model=resolve_content_provider(db, diff).model, db=db,
                    )
                    if not cover_scheduled:
                        gen_jobs.start_revision_image_job_safely(revision.id)
                        cover_scheduled = True
                except ProviderError as exc:
                    db.rollback()
                    failed += 1
                    errors.append(f"{d} [{diff}]: {exc}")
                    logger.warning("autofill: %s [%s] 生成失败：%s", d, diff, exc)
                    gen_jobs.record_fail(job, exc, db=db)
                    if "API Key" in str(exc):
                        stop_early = True
                        break
                except Exception as exc:  # noqa: BLE001
                    db.rollback()
                    failed += 1
                    errors.append(f"{d} [{diff}]: {exc}")
                    logger.exception("autofill: %s [%s] 生成异常", d, diff)
                    gen_jobs.record_fail(job, exc, db=db)

        result = {
            "started": True, "running": False,
            "filled": filled, "failed": failed, "errors": errors[:10],
            "missing_before": missing_before, "trimmed": trimmed,
        }
        set_setting(db, LAST_RUN_KEY, _now_iso())
        set_setting(db, LAST_RESULT_KEY, json.dumps(result, ensure_ascii=False))
        db.commit()
        return result
    finally:
        try:
            db.rollback()
        except Exception:  # noqa: BLE001
            pass
        _release_lock(db)
        _running = False


def run_fill_pass() -> dict:
    """同步入口（线程里跑，如管理页「立即补货」/测试），阻塞至完成。"""
    db = SessionLocal()
    try:
        if _running:
            return {"started": False, "running": True, "filled": 0, "failed": 0,
                    "errors": ["已有补货任务在运行"]}
        return asyncio.run(_pass_async(db))
    finally:
        db.close()


def start_background_pass() -> bool:
    """后台线程启动一轮补货。已在运行则返回 False。"""
    if _running:
        return False
    threading.Thread(target=run_fill_pass, daemon=True, name="autofill-run").start()
    return True


def get_status(db) -> dict:
    raw_result: Optional[str] = get_setting(db, LAST_RESULT_KEY)
    try:
        last_result = json.loads(raw_result) if raw_result else None
    except ValueError:
        last_result = None
    return {
        "enabled": is_enabled(db),
        "running": _running,
        "runway_days": RUNWAY_DAYS,
        "missing_count": len(missing_slots(db)),
        "last_run": get_setting(db, LAST_RUN_KEY),
        "last_result": last_result,
    }


async def autofill_loop() -> None:
    """进程内后台循环：启动后先检查一轮，之后每 CHECK_INTERVAL 秒检查。"""
    await asyncio.sleep(STARTUP_DELAY)
    while True:
        try:
            db = SessionLocal()
            try:
                enabled = is_enabled(db)
                trimmed = trim_beyond_horizon(db) if enabled else 0
                if trimmed:
                    logger.info("autofill: 裁掉 %d 天超出 %d 天窗口的未来内容", trimmed, RUNWAY_DAYS)
                missing = missing_slots(db)
            finally:
                db.close()
            if enabled and missing:
                logger.info("autofill: 发现 %d 个缺失槽位，开始补货", len(missing))
                run_db = SessionLocal()
                try:
                    await _pass_async(run_db)
                finally:
                    run_db.close()
            elif missing:
                logger.info("autofill: 有 %d 个缺失槽位但自动补货已关闭", len(missing))
        except Exception:  # noqa: BLE001 — 循环不能死
            logger.exception("autofill loop error")
        await asyncio.sleep(CHECK_INTERVAL)
