"""Compatibility guard for the previous backend after publication adoption.

Installed only in the rollback image. It preserves approved/released reads,
disables old automatic publishing, and rejects old administrative mutations.
"""
from contextvars import ContextVar
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi.responses import JSONResponse
from sqlalchemy import and_, event, func, select
from sqlalchemy.orm import Session, with_loader_criteria
from fastapi import Depends
from app.database import get_db

from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.word import Word

_public_request = ContextVar("publication_compat_public_request", default=False)
_installed = False


def _visible_before():
    now = datetime.now(ZoneInfo("Asia/Shanghai"))
    return now.date() if now.hour >= 9 else now.date() - timedelta(days=1)


def _filter_reads(execution):
    if not execution.is_select or not _public_request.get():
        return
    visible = and_(
        DailyContent.status.in_(("published", "scheduled")),
        DailyContent.date <= _visible_before(),
    )
    ids = select(DailyContent.id).where(visible)
    execution.statement = execution.statement.options(
        with_loader_criteria(DailyContent, visible, include_aliases=True),
        with_loader_criteria(Phrase, Phrase.content_id.in_(ids), include_aliases=True),
        with_loader_criteria(Word, Word.content_id.in_(ids), include_aliases=True),
    )


def install(application):
    global _installed
    if not _installed:
        event.listen(Session, "do_orm_execute", _filter_reads)
        _installed = True
    from app.utils import autofill
    autofill.is_enabled = lambda db: False

    async def guarded_themes(db: Session = Depends(get_db)):
        rows = db.query(DailyContent.theme_zh).filter(
            DailyContent.status.in_(("published", "scheduled")),
            DailyContent.date <= _visible_before(),
        ).group_by(DailyContent.theme_zh).order_by(func.max(DailyContent.date).desc()).all()
        return [row[0] for row in rows]

    for route in application.routes:
        if getattr(route, "path", None) == "/api/v1/daily/themes":
            # Same dependency signature as the previous endpoint.
            route.dependant.call = guarded_themes

    @application.middleware("http")
    async def protect_publication(request, call_next):
        path = request.url.path
        if path.startswith("/api/v1/admin/") and request.method not in ("GET", "HEAD", "OPTIONS"):
            return JSONResponse(
                {"detail": "回退保护模式：内容生成和管理写入暂时关闭，请等待恢复新版。"},
                status_code=503,
            )
        token = _public_request.set(any(
            path.startswith(f"/api/v1/{area}/") or path == f"/api/v1/{area}"
            for area in ("daily", "learn", "quiz", "review", "favorites")
        ))
        try:
            return await call_next(request)
        finally:
            _public_request.reset(token)
