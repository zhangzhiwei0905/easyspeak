"""Admin endpoints for querying and pruning system-wide AI call logs."""
from __future__ import annotations

from datetime import datetime, timedelta
import re
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.ai_call_log import AICallLog
from app.routers.admin import verify_admin
from app.utils.activity import utc_iso
from app.utils.ai_call_log import cleanup_old_ai_call_logs

router = APIRouter(dependencies=[Depends(verify_admin)])


def _preview(text: Optional[str], limit: int = 180) -> str:
    collapsed = re.sub(r"\s+", " ", (text or "").strip())
    if len(collapsed) <= limit:
        return collapsed
    return collapsed[:limit] + "…"


@router.get("/ai/call-logs")
def list_ai_call_logs(
    days: int = Query(7, ge=0, le=90),
    status: Optional[str] = Query(None),
    model: Optional[str] = Query(None),
    scene: Optional[str] = Query(None),
    q: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    window_query = db.query(AICallLog)
    if days > 0:
        cutoff = datetime.utcnow() - timedelta(days=days)
        window_query = window_query.filter(AICallLog.created_at >= cutoff)

    total_calls = window_query.count()
    success_count = window_query.filter(AICallLog.status == "success").count()
    error_count = window_query.filter(AICallLog.status == "error").count()
    avg_raw = window_query.with_entities(func.avg(AICallLog.duration_ms)).scalar()
    avg_duration_ms = int(round(float(avg_raw))) if avg_raw is not None else 0
    success_rate = round(success_count / total_calls * 100, 1) if total_calls > 0 else 0.0

    models = sorted(
        {
            row[0]
            for row in window_query.with_entities(AICallLog.model).distinct().all()
            if row[0]
        }
    )
    scenes = sorted(
        {
            row[0]
            for row in window_query.with_entities(AICallLog.scene).distinct().all()
            if row[0]
        }
    )

    filtered = window_query
    if status in ("success", "error"):
        filtered = filtered.filter(AICallLog.status == status)
    if model and model.strip():
        filtered = filtered.filter(AICallLog.model == model.strip())
    if scene and scene.strip():
        filtered = filtered.filter(AICallLog.scene == scene.strip())
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        filtered = filtered.filter(
            or_(
                AICallLog.scene.ilike(pattern),
                AICallLog.model.ilike(pattern),
                AICallLog.provider_name.ilike(pattern),
                AICallLog.prompt_text.ilike(pattern),
                AICallLog.error_log.ilike(pattern),
            )
        )

    total = filtered.count()
    pages = max(1, (total + size - 1) // size)
    rows = (
        filtered.order_by(AICallLog.id.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )

    return {
        "summary": {
            "total_calls": total_calls,
            "success_count": success_count,
            "error_count": error_count,
            "success_rate": success_rate,
            "avg_duration_ms": avg_duration_ms,
            "models": models,
            "scenes": scenes,
        },
        "items": [
            {
                "id": row.id,
                "created_at": utc_iso(row.created_at),
                "scene": row.scene,
                "provider_id": row.provider_id,
                "provider_name": row.provider_name,
                "protocol": row.protocol,
                "model": row.model,
                "stream": bool(row.stream),
                "status": row.status,
                "duration_ms": row.duration_ms,
                "prompt_preview": _preview(row.prompt_text),
                "error_preview": None if row.status == "success" else _preview(row.error_log),
            }
            for row in rows
        ],
        "total": total,
        "page": page,
        "pages": pages,
        "size": size,
    }


@router.get("/ai/call-logs/{log_id}")
def get_ai_call_log_detail(
    log_id: int,
    db: Session = Depends(get_db),
):
    row = db.query(AICallLog).filter(AICallLog.id == log_id).first()
    if row is None:
        raise HTTPException(status_code=404, detail="调用记录不存在")
    return {
        "id": row.id,
        "created_at": utc_iso(row.created_at),
        "scene": row.scene,
        "provider_id": row.provider_id,
        "provider_name": row.provider_name,
        "protocol": row.protocol,
        "model": row.model,
        "stream": bool(row.stream),
        "status": row.status,
        "duration_ms": row.duration_ms,
        "prompt_text": row.prompt_text,
        "error_log": None if row.status == "success" else row.error_log,
    }


@router.delete("/ai/call-logs")
def prune_ai_call_logs(
    older_than_days: int = Query(30, ge=0, le=365),
    db: Session = Depends(get_db),
):
    deleted = cleanup_old_ai_call_logs(db, retain_days=older_than_days)
    return {"deleted": deleted}
