"""自动补货：保证今天起 RUNWAY_DAYS 天内每天都有学习内容。

替代服务器 cron——后端进程内启动一个后台循环（见 main.py lifespan），
定期检查缺口并逐日生成。生成一律走 content_gen（管理员在后台可改的那份
提示词）+ provider 配置（管理员配置的同一个模型），是唯一的生成入口。

无 API Key 时静默记日志，不影响服务。

生成窗口仅控制补货范围，不再删除远期内容或待审核草稿。
审核与定时发布由 publication 模块负责。
"""

import asyncio
import json
import logging
import threading
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from app.database import SessionLocal
from app.models.daily import DailyContent
from app.schemas.daily import ContentImport
from app.utils import gen_jobs
from app.utils.content_gen import generate_day_content
from app.utils.provider import ProviderError, get_setting, resolve_provider, set_setting
from app.utils.rotation import EPOCH
from app.utils.activity import shanghai_today
from app.models.content_revision import ContentRevision
from app.utils.publication import stage_content

logger = logging.getLogger("easyspeak.autofill")

RUNWAY_DAYS = 7            # 今天之后保有的天数（提示词稳定后可放宽）
CHECK_INTERVAL = 6 * 3600  # 循环检查间隔（秒）
STARTUP_DELAY = 20         # 启动后先等数据库/网络就绪
LOCK_STALE_SECONDS = 30 * 60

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


def missing_dates(db) -> list[date]:
    """今天..今天+RUNWAY_DAYS 里缺内容的日期。"""
    today = shanghai_today()
    horizon = today + timedelta(days=RUNWAY_DAYS)
    existing = {
        row[0] for row in db.query(DailyContent.date)
        .filter(DailyContent.date >= today, DailyContent.date <= horizon).all()
    }
    existing.update(row[0] for row in db.query(ContentRevision.target_date).filter(
        ContentRevision.target_date >= today, ContentRevision.target_date <= horizon,
        ContentRevision.status.in_(("pending", "approved", "released")),
    ).all())
    return [
        d for d in (today + timedelta(days=i) for i in range(RUNWAY_DAYS + 1))
        if d not in existing and d >= EPOCH
    ]


def trim_beyond_horizon(db) -> int:
    """Compatibility entry point: publication history has no implicit deletion."""
    # Review history and scheduled lessons must not disappear as the window moves.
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
            pass  # 脏数据视为无锁
    set_setting(db, LOCK_KEY, _now_iso())
    db.commit()
    return True


def _release_lock(db) -> None:
    set_setting(db, LOCK_KEY, None)
    db.commit()


async def _pass_async(db) -> dict:
    """补货核心：拿锁 → 逐日生成缺失日期 → 记录结果。"""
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
    targets = missing_dates(db)
    try:
        for d in targets:
            job = gen_jobs.new_job("autofill", d.isoformat(), db=db)
            try:
                day = await generate_day_content(db, d)
                revision = stage_content(db, ContentImport(**day), job["base_hash"])
                job["revision_id"] = revision.id
                filled += 1
                logger.info("autofill: %s 已生成（%s）", d, day.get("theme_zh"))
                gen_jobs.record_done(
                    job,
                    {"date": d.isoformat(), "theme_zh": day.get("theme_zh"), "revision_id": revision.id},
                    f"待审核 {len(day['phrases'])} 短语 / {len(day['words'])} 单词",
                    model=resolve_provider(db).model, db=db,
                )
                gen_jobs.start_revision_image_job_safely(revision.id)
            except ProviderError as exc:
                db.rollback()
                failed += 1
                errors.append(f"{d}: {exc}")
                logger.warning("autofill: %s 生成失败：%s", d, exc)
                gen_jobs.record_fail(job, exc, db=db)
                if "API Key" in str(exc):
                    break  # 没配 Key，继续试也没意义
            except Exception as exc:  # noqa: BLE001
                db.rollback()
                failed += 1
                errors.append(f"{d}: {exc}")
                logger.exception("autofill: %s 生成异常", d)
                gen_jobs.record_fail(job, exc, db=db)

        result = {
            "started": True, "running": False,
            "filled": filled, "failed": failed, "errors": errors[:10],
            "missing_before": len(targets), "trimmed": trimmed,
        }
        set_setting(db, LAST_RUN_KEY, _now_iso())
        set_setting(db, LAST_RESULT_KEY, json.dumps(result, ensure_ascii=False))
        db.commit()
        return result
    finally:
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
        "missing_count": len(missing_dates(db)),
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
                # 裁剪不依赖缺口：窗口收缩或提示词调整后，即使没有缺口也要把远期存量删掉
                trimmed = trim_beyond_horizon(db) if enabled else 0
                if trimmed:
                    logger.info("autofill: 裁掉 %d 天超出 %d 天窗口的未来内容", trimmed, RUNWAY_DAYS)
                missing = missing_dates(db)
            finally:
                db.close()
            if enabled and missing:
                logger.info("autofill: 发现 %d 天缺口，开始补货", len(missing))
                run_db = SessionLocal()
                try:
                    await _pass_async(run_db)
                finally:
                    run_db.close()
            elif missing:
                logger.info("autofill: 有 %d 天缺口但自动补货已关闭", len(missing))
        except Exception:  # noqa: BLE001 — 循环不能死
            logger.exception("autofill loop error")
        await asyncio.sleep(CHECK_INTERVAL)
