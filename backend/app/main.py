"""EasySpeak - English Oral Practice Mini Program Backend"""
import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.config import get_settings
from app.database import engine, Base
from sqlalchemy import inspect, text
from sqlalchemy.exc import SQLAlchemyError

settings = get_settings()


def _ensure_word_enrichment_columns():
    """Add new nullable word enrichment columns for existing non-migrated DBs."""
    inspector = inspect(engine)
    if "words" not in inspector.get_table_names():
        return

    existing = {column["name"] for column in inspector.get_columns("words")}
    missing = [
        column for column in ("usage_note", "context_meanings")
        if column not in existing
    ]
    if not missing:
        return

    with engine.begin() as conn:
        for column in missing:
            try:
                conn.execute(text(f"ALTER TABLE words ADD COLUMN {column} TEXT"))
            except SQLAlchemyError as exc:
                # Multiple uvicorn workers can race during first deploy. Re-check
                # before surfacing the error so startup remains idempotent.
                refreshed = {
                    col["name"] for col in inspect(conn).get_columns("words")
                }
                if column not in refreshed:
                    raise exc


def _ensure_daily_image_column():
    inspector = inspect(engine)
    if "daily_content" not in inspector.get_table_names():
        return
    existing = {column["name"] for column in inspector.get_columns("daily_content")}
    if "image_path" in existing:
        return
    try:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE daily_content ADD COLUMN image_path VARCHAR(255)"))
    except SQLAlchemyError:
        refreshed = {col["name"] for col in inspect(engine).get_columns("daily_content")}
        if "image_path" not in refreshed:
            raise


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup: create all tables if they don't exist."""
    # Import all models to register them with Base
    import app.models  # noqa: F401
    Base.metadata.create_all(bind=engine)
    _ensure_word_enrichment_columns()
    _ensure_daily_image_column()
    # 内容自动补货（替代服务器 cron，生成走后台管理的提示词与模型）
    from app.utils.autofill import autofill_loop
    autofill_task = asyncio.ensure_future(autofill_loop())
    yield
    autofill_task.cancel()


def create_app() -> FastAPI:
    app = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        docs_url="/docs" if settings.DEBUG else None,
        redoc_url="/redoc" if settings.DEBUG else None,
        lifespan=lifespan,
    )

    # CORS
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],  # TODO: restrict in production
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Register routers
    from app.routers import daily, auth, review, quiz, admin, learn, user, tts, favorites, dictionary, sms_auth, conversation

    app.include_router(daily.router, prefix="/api/v1/daily", tags=["daily"])
    app.include_router(auth.router, prefix="/api/v1/auth", tags=["auth"])
    app.include_router(sms_auth.router, prefix="/api/v1/auth", tags=["auth"])
    app.include_router(review.router, prefix="/api/v1/review", tags=["review"])
    app.include_router(quiz.router, prefix="/api/v1/quiz", tags=["quiz"])
    app.include_router(learn.router, prefix="/api/v1/learn", tags=["learn"])
    app.include_router(admin.router, prefix="/api/v1/admin", tags=["admin"])
    app.include_router(user.router, prefix="/api/v1/user", tags=["user"])
    app.include_router(tts.router, prefix="/api/v1/tts", tags=["tts"])
    app.include_router(favorites.router, prefix="/api/v1/favorites", tags=["favorites"])
    app.include_router(dictionary.router, prefix="/api/v1/dict", tags=["dict"])
    app.include_router(conversation.router, prefix="/api/v1/conversation", tags=["conversation"])

    @app.get("/api/v1/health")
    async def health_check():
        return {"status": "ok", "version": settings.APP_VERSION}

    return app


app = create_app()
