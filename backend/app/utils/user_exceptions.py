"""Fail-open persistence and retention for ordinary-user exception events."""
import asyncio
import json
import logging
import queue
import threading
from datetime import datetime, timedelta
from typing import Any, Optional

from sqlalchemy import delete
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.database import SessionLocal
from app.models.user_exception import UserExceptionLog
from app.utils.user_exception_events import UserExceptionEvent, sanitize_metadata

logger = logging.getLogger("easyspeak.user_exceptions")

QUEUE_CAPACITY = 1000
BATCH_SIZE = 100
RETENTION_DAYS = 30
RETENTION = timedelta(days=RETENTION_DAYS)
CLEANUP_INTERVAL_SECONDS = 6 * 60 * 60

_queue: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=QUEUE_CAPACITY)
_worker_task: Optional[asyncio.Task] = None
_stopping = False
_state_lock = threading.Lock()
_state: dict[str, Any] = {
    "persisted_count": 0,
    "dropped_count": 0,
    "failed_batches": 0,
    "last_success_at": None,
    "last_error_at": None,
}


def utc_now() -> datetime:
    return datetime.utcnow()


def retention_cutoff(at: Optional[datetime] = None) -> datetime:
    return (at or utc_now()) - RETENTION


def _iso(value: Optional[datetime]) -> Optional[str]:
    return value.isoformat() + "Z" if value else None


def _set_state(**changes: Any) -> None:
    with _state_lock:
        _state.update(changes)


def _mark_dropped(count: int = 1) -> None:
    with _state_lock:
        _state["dropped_count"] += count
        _state["last_error_at"] = utc_now()


def _event_to_row(event: UserExceptionEvent) -> dict[str, Any]:
    metadata = sanitize_metadata(event.metadata)
    try:
        metadata_json = json.dumps(metadata, ensure_ascii=False, separators=(",", ":"))
    except (TypeError, ValueError):
        metadata_json = "{}"
    return {
        "event_id": event.event_id[:64],
        "occurred_at": event.occurred_at,
        "received_at": utc_now(),
        "user_id": event.identity.user_id,
        "authenticated": event.identity.authenticated,
        "account_type": event.identity.account_type[:16],
        "account_label": event.identity.account_label[:100],
        "phone": event.identity.phone,
        "source": event.source[:16],
        "module": event.definition.module[:32],
        "kind": event.definition.kind[:16],
        "severity": event.definition.severity[:16],
        "error_code": event.definition.code[:120],
        "reason": event.definition.reason[:240],
        "request_id": event.request_id[:36] if event.request_id else None,
        "session_id": event.session_id[:36] if event.session_id else None,
        "method": event.method[:8] if event.method else None,
        "route": event.route[:240] if event.route else None,
        "status_code": event.status_code,
        "app_version": event.app_version[:32] if event.app_version else None,
        "client_build": event.client_build[:40] if event.client_build else None,
        "metadata_json": metadata_json if len(metadata_json.encode("utf-8")) <= 4096 else "{}",
    }


def enqueue_user_exception(event: UserExceptionEvent) -> bool:
    """O(1) safe enqueue. Capture failures never propagate into business code."""
    if _stopping:
        _mark_dropped()
        return False
    try:
        _queue.put_nowait(_event_to_row(event))
        return True
    except (queue.Full, TypeError, ValueError):
        _mark_dropped()
        return False
    except Exception as exc:
        _mark_dropped()
        logger.warning("User exception enqueue failed: %s", type(exc).__name__)
        return False


def persist_rows(rows: list[dict[str, Any]]) -> int:
    """Idempotently write one batch and return the number of new rows."""
    if not rows:
        return 0
    with SessionLocal() as db:
        dialect = db.get_bind().dialect.name
        if dialect == "postgresql":
            statement = postgresql_insert(UserExceptionLog).values(rows)
        elif dialect == "sqlite":
            statement = sqlite_insert(UserExceptionLog).values(rows)
        else:
            existing = {
                value for (value,) in db.query(UserExceptionLog.event_id).filter(
                    UserExceptionLog.event_id.in_([row["event_id"] for row in rows]),
                ).all()
            }
            fresh = [row for row in rows if row["event_id"] not in existing]
            db.add_all(UserExceptionLog(**row) for row in fresh)
            db.commit()
            return len(fresh)
        result = db.execute(statement.on_conflict_do_nothing(index_elements=["event_id"]))
        db.commit()
        return max(0, int(result.rowcount or 0))


def persist_user_exception_events(events: list[UserExceptionEvent]) -> int:
    """Persist already-built events synchronously. Intended for tests and recovery tools."""
    return persist_rows([_event_to_row(event) for event in events])


async def _write_rows(rows: list[dict[str, Any]]) -> None:
    count = await asyncio.to_thread(persist_rows, rows)
    with _state_lock:
        _state["persisted_count"] += count
        _state["last_success_at"] = utc_now()


async def writer_loop() -> None:
    delay = 0.5
    while True:
        if _queue.empty():
            if _stopping:
                return
            await asyncio.sleep(0.5)
            continue
        first = _queue.get_nowait()

        batch = [first]
        while len(batch) < BATCH_SIZE:
            try:
                batch.append(_queue.get_nowait())
            except queue.Empty:
                break

        try:
            await _write_rows(batch)
            delay = 0.5
        except asyncio.CancelledError:
            for _ in batch:
                _mark_dropped()
            raise
        except Exception as exc:
            with _state_lock:
                _state["failed_batches"] += 1
                _state["last_error_at"] = utc_now()
            logger.warning("User exception batch write failed: %s", type(exc).__name__)
            for row in batch:
                try:
                    _queue.put_nowait(row)
                except queue.Full:
                    _mark_dropped()
            await asyncio.sleep(delay)
            delay = min(30.0, delay * 2)


def start_user_exception_worker() -> asyncio.Task:
    global _worker_task, _stopping
    _stopping = False
    if _worker_task is None or _worker_task.done():
        _worker_task = asyncio.create_task(writer_loop(), name="user-exception-writer")
    return _worker_task


async def stop_user_exception_worker() -> None:
    global _stopping, _worker_task
    _stopping = True
    deadline = asyncio.get_running_loop().time() + 5
    while not _queue.empty() and asyncio.get_running_loop().time() < deadline:
        await asyncio.sleep(0.05)
    worker = _worker_task
    _worker_task = None
    if worker:
        worker.cancel()
        await asyncio.gather(worker, return_exceptions=True)
    while not _queue.empty():
        try:
            _queue.get_nowait()
            _mark_dropped()
        except queue.Empty:
            break


def cleanup_expired_user_exceptions() -> int:
    cutoff = retention_cutoff()
    with SessionLocal() as db:
        result = db.execute(delete(UserExceptionLog).where(UserExceptionLog.occurred_at < cutoff))
        db.commit()
        return max(0, int(result.rowcount or 0))


async def cleanup_loop() -> None:
    while True:
        try:
            removed = await asyncio.to_thread(cleanup_expired_user_exceptions)
            if removed:
                logger.info("Removed %s expired user exception logs", removed)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("User exception cleanup failed: %s", type(exc).__name__)
        await asyncio.sleep(CLEANUP_INTERVAL_SECONDS)


def get_collector_health() -> dict[str, Any]:
    with _state_lock:
        failed_batches = _state["failed_batches"]
        dropped_count = _state["dropped_count"]
        last_success = _state["last_success_at"]
        last_error = _state["last_error_at"]
        persisted_count = _state["persisted_count"]
    degraded = bool(
        dropped_count
        or (last_error and (last_success is None or last_error >= last_success))
        or _queue.qsize() >= int(QUEUE_CAPACITY * 0.9)
    )
    return {
        "status": "degraded" if degraded else "ok",
        "queued": _queue.qsize(),
        "dropped_count": dropped_count,
        "failed_batches": failed_batches,
        "persisted_count": persisted_count,
        "last_success_at": _iso(last_success),
        "last_error_at": _iso(last_error),
    }


def reset_user_exception_state_for_tests() -> None:
    """Test seam: discard process-local state without touching persisted rows."""
    global _worker_task, _stopping
    if _worker_task is not None and _worker_task.done():
        _worker_task = None
    _stopping = False
    while not _queue.empty():
        try:
            _queue.get_nowait()
        except queue.Empty:
            break
    _set_state(
        persisted_count=0,
        dropped_count=0,
        failed_batches=0,
        last_success_at=None,
        last_error_at=None,
    )
