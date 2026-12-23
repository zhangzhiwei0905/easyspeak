"""EasySpeak - English Oral Practice Mini Program Backend"""
import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, Depends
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


def _ensure_ai_provider_thinking_column():
    inspector = inspect(engine)
    if "ai_providers" not in inspector.get_table_names():
        return
    existing = {column["name"] for column in inspector.get_columns("ai_providers")}
    if "thinking_enabled" in existing:
        return
    try:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE ai_providers ADD COLUMN thinking_enabled BOOLEAN NOT NULL DEFAULT TRUE"))
    except SQLAlchemyError:
        refreshed = {col["name"] for col in inspect(engine).get_columns("ai_providers")}
        if "thinking_enabled" not in refreshed:
            raise


def _ensure_generation_revision_column():
    inspector = inspect(engine)
    if "generation_jobs" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("generation_jobs")}
    if "revision_id" not in columns:
        try:
            with engine.begin() as connection:
                connection.execute(text("ALTER TABLE generation_jobs ADD COLUMN revision_id VARCHAR(32)"))
        except SQLAlchemyError:
            refreshed = {column["name"] for column in inspect(engine).get_columns("generation_jobs")}
            if "revision_id" not in refreshed:
                raise
    with engine.begin() as connection:
        connection.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_generation_jobs_revision_id ON generation_jobs (revision_id)"
        ))


def _ensure_revision_image_column():
    inspector = inspect(engine)
    if "content_revisions" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("content_revisions")}
    if "image_path" in columns:
        return
    try:
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE content_revisions ADD COLUMN image_path VARCHAR(255)"))
    except SQLAlchemyError:
        refreshed = {column["name"] for column in inspect(engine).get_columns("content_revisions")}
        if "image_path" not in refreshed:
            raise


def _ensure_user_email_and_preference_columns():
    """Idempotently add email auth and difficulty preference columns to users."""
    inspector = inspect(engine)
    if "users" not in inspector.get_table_names():
        return
    existing = {column["name"] for column in inspector.get_columns("users")}
    is_sqlite = engine.dialect.name == "sqlite"
    ts_type = "DATETIME" if is_sqlite else "TIMESTAMP WITH TIME ZONE"
    added_onboarding = "onboarding_completed_at" not in existing
    additions = [
        ("email", "VARCHAR(255)"),
        ("difficulty_preference", "VARCHAR(20)"),
        ("previous_difficulty_preference", "VARCHAR(20)"),
        ("difficulty_effective_date", "DATE"),
        ("onboarding_completed_at", ts_type),
        ("learning_scenarios", "TEXT"),
        ("survey_version", "VARCHAR(16)"),
        ("survey_completed_at", ts_type),
        ("survey_skipped", "BOOLEAN"),
        ("register_platform", "VARCHAR(16)"),
        ("last_study_platform", "VARCHAR(16)"),
        ("study_platforms", "TEXT"),
        ("reminder_enabled", "BOOLEAN NOT NULL DEFAULT FALSE"),
        ("morning_reminder_enabled", "BOOLEAN NOT NULL DEFAULT TRUE"),
        ("reminder_time", "VARCHAR(5) NOT NULL DEFAULT '09:00'"),
        ("evening_nudge_enabled", "BOOLEAN NOT NULL DEFAULT TRUE"),
        ("evening_nudge_time", "VARCHAR(5) NOT NULL DEFAULT '20:30'"),
        ("ai_practice_reminder_enabled", "BOOLEAN NOT NULL DEFAULT TRUE"),
        ("reminder_prompted_at", ts_type),
        ("reminder_permission", "VARCHAR(16)"),
        ("last_client_platform", "VARCHAR(16)"),
        ("client_native_platform", "VARCHAR(16)"),
        ("client_native_version", "VARCHAR(32)"),
        ("client_native_build", "INTEGER"),
        ("client_ota_version", "VARCHAR(32)"),
        ("client_web_version", "VARCHAR(32)"),
        ("client_version_updated_at", ts_type),
    ]
    for column, ddl in additions:
        if column in existing:
            continue
        try:
            with engine.begin() as conn:
                conn.execute(text(f"ALTER TABLE users ADD COLUMN {column} {ddl}"))
        except SQLAlchemyError as exc:
            refreshed = {col["name"] for col in inspect(engine).get_columns("users")}
            if column not in refreshed:
                raise exc

    with engine.begin() as conn:
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email ON users (email)"
        ))
        conn.execute(text(
            "UPDATE users SET register_platform = 'web' "
            "WHERE openid = 'web_owner' AND register_platform IS NULL"
        ))
        if added_onboarding:
            conn.execute(text(
                "UPDATE users SET difficulty_preference = COALESCE(difficulty_preference, 'intermediate'), "
                "onboarding_completed_at = COALESCE(onboarding_completed_at, CURRENT_TIMESTAMP)"
            ))


def _ensure_difficulty_columns_and_constraints():
    """Idempotently add difficulty/cefr_level columns and upgrade unique constraints."""
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())
    for table_name in ("daily_content", "content_revisions"):
        if table_name not in table_names:
            continue
        existing = {col["name"] for col in inspector.get_columns(table_name)}
        for column, ddl in (
            ("difficulty", "VARCHAR(20) NOT NULL DEFAULT 'intermediate'"),
            ("cefr_level", "VARCHAR(16) NOT NULL DEFAULT 'B1-B2'"),
        ):
            if column in existing:
                continue
            try:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {column} {ddl}"))
            except SQLAlchemyError as exc:
                refreshed = {col["name"] for col in inspect(engine).get_columns(table_name)}
                if column not in refreshed:
                    raise exc

    if engine.dialect.name == "postgresql":
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE daily_content DROP CONSTRAINT IF EXISTS uq_date"))
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_date_difficulty ON daily_content (date, difficulty)"
            ))
            # Drop single-column unique constraint/index on content_revisions.scheduled_date
            rows = conn.execute(text(
                "SELECT c.conname FROM pg_constraint c "
                "JOIN pg_class t ON c.conrelid = t.oid "
                "JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey) "
                "WHERE t.relname = 'content_revisions' AND c.contype = 'u' "
                "GROUP BY c.conname HAVING array_agg(a.attname::text) = ARRAY['scheduled_date']"
            )).fetchall()
            for (conname,) in rows:
                conn.execute(text(f'ALTER TABLE content_revisions DROP CONSTRAINT IF EXISTS "{conname}"'))
            conn.execute(text("DROP INDEX IF EXISTS ix_content_revisions_scheduled_date"))
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_revision_scheduled_date_difficulty "
                "ON content_revisions (scheduled_date, difficulty)"
            ))
    else:
        with engine.begin() as conn:
            if "daily_content" in table_names:
                conn.execute(text(
                    "CREATE INDEX IF NOT EXISTS ix_daily_content_difficulty ON daily_content (difficulty)"
                ))
            if "content_revisions" in table_names:
                conn.execute(text(
                    "CREATE INDEX IF NOT EXISTS ix_content_revisions_difficulty ON content_revisions (difficulty)"
                ))


def _ensure_feedback_conversation_columns():
    """Idempotently add feedback image & conversation columns and indexes."""
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())
    if "user_feedbacks" not in table_names:
        return
    existing = {col["name"] for col in inspector.get_columns("user_feedbacks")}
    is_sqlite = engine.dialect.name == "sqlite"
    ts_type = "DATETIME" if is_sqlite else "TIMESTAMP"
    additions = [
        ("image_paths", "TEXT"),
        ("user_unread_count", "INTEGER NOT NULL DEFAULT 0"),
        ("admin_unread_count", "INTEGER NOT NULL DEFAULT 0"),
        ("last_sender_role", "VARCHAR(16) NOT NULL DEFAULT 'user'"),
        ("last_message_at", ts_type),
    ]
    for column, ddl in additions:
        if column in existing:
            continue
        try:
            with engine.begin() as conn:
                conn.execute(text(f"ALTER TABLE user_feedbacks ADD COLUMN {column} {ddl}"))
        except SQLAlchemyError as exc:
            refreshed = {col["name"] for col in inspect(engine).get_columns("user_feedbacks")}
            if column not in refreshed:
                raise exc

    with engine.begin() as conn:
        conn.execute(text(
            "UPDATE user_feedbacks "
            "SET last_message_at = COALESCE(reviewed_at, created_at) "
            "WHERE last_message_at IS NULL"
        ))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_user_feedback_openid_unread "
            "ON user_feedbacks (openid, user_unread_count)"
        ))
        conn.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_user_feedback_last_msg "
            "ON user_feedbacks (last_message_at)"
        ))


def _ensure_review_excluded_columns():
    """Idempotently add review_excluded to user_progress and memory_states."""
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())
    for table_name in ("user_progress", "memory_states"):
        if table_name not in table_names:
            continue
        existing = {col["name"] for col in inspector.get_columns(table_name)}
        if "review_excluded" in existing:
            continue
        try:
            with engine.begin() as conn:
                conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN review_excluded BOOLEAN NOT NULL DEFAULT FALSE"))
        except SQLAlchemyError as exc:
            refreshed = {col["name"] for col in inspect(engine).get_columns(table_name)}
            if "review_excluded" not in refreshed:
                raise exc


def _ensure_review_log_columns():
    """Idempotently add question_type column to review_logs."""
    inspector = inspect(engine)
    if "review_logs" not in set(inspector.get_table_names()):
        return
    existing = {col["name"] for col in inspector.get_columns("review_logs")}
    if "question_type" in existing:
        return
    try:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE review_logs ADD COLUMN question_type VARCHAR(64)"))
    except SQLAlchemyError as exc:
        refreshed = {col["name"] for col in inspect(engine).get_columns("review_logs")}
        if "question_type" not in refreshed:
            raise exc


def _ensure_notification_push_columns():
    """Idempotently add APNs delivery columns and unique dispatch key index on existing DBs."""
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())
    if "user_notification_logs" not in table_names:
        return
    existing = {col["name"] for col in inspector.get_columns("user_notification_logs")}
    for column, ddl in (
        ("delivery_channel", "VARCHAR(16)"),
        ("dispatch_key", "VARCHAR(96)"),
    ):
        if column in existing:
            continue
        try:
            with engine.begin() as conn:
                conn.execute(text(f"ALTER TABLE user_notification_logs ADD COLUMN {column} {ddl}"))
        except SQLAlchemyError as exc:
            refreshed = {col["name"] for col in inspect(engine).get_columns("user_notification_logs")}
            if column not in refreshed:
                raise exc
    with engine.begin() as conn:
        conn.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS ux_user_notif_dispatch_key "
            "ON user_notification_logs (dispatch_key)"
        ))


def _ensure_performance_indexes():
    """Create composite indexes to eliminate full-table scans on hot endpoints."""
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())
    index_ddls = [
        ("user_progress", "idx_user_progress_openid_next_review", "user_progress (openid, next_review)"),
        ("user_progress", "idx_user_progress_openid_word", "user_progress (openid, word_id)"),
        ("user_progress", "idx_user_progress_openid_phrase", "user_progress (openid, phrase_id)"),
        ("quiz_records", "idx_quiz_records_openid_answered", "quiz_records (openid, answered_at)"),
        ("review_logs", "idx_review_logs_openid_item_reviewed", "review_logs (openid, item_type, item_id, reviewed_at)"),
        ("speaking_attempts", "idx_speaking_attempts_openid_status_prompt", "speaking_attempts (openid, status, prompt_id)"),
        ("user_notification_logs", "ix_user_notif_openid_status_sched", "user_notification_logs (openid, status, scheduled_at)"),
        ("favorite_sentences", "idx_favorite_sentences_openid_created", "favorite_sentences (openid, created_at)"),
    ]
    with engine.begin() as conn:
        for table_name, idx_name, cols in index_ddls:
            if table_name not in table_names:
                continue
            try:
                conn.execute(text(f"CREATE INDEX IF NOT EXISTS {idx_name} ON {cols}"))
            except SQLAlchemyError:
                pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup: create all tables if they don't exist."""
    # Import all models to register them with Base
    import app.models  # noqa: F401
    from app.utils.memory_schema import ensure_memory_schema, MEMORY_TABLES
    # Existing referenced tables first; memory DDL has its own PostgreSQL startup lock.
    Base.metadata.create_all(bind=engine, tables=[
        table for table in Base.metadata.sorted_tables if table not in MEMORY_TABLES
    ])
    ensure_memory_schema(engine)
    _ensure_word_enrichment_columns()
    _ensure_daily_image_column()
    _ensure_ai_provider_thinking_column()
    _ensure_generation_revision_column()
    _ensure_revision_image_column()
    _ensure_user_email_and_preference_columns()
    _ensure_review_excluded_columns()
    _ensure_review_log_columns()
    _ensure_difficulty_columns_and_constraints()
    _ensure_feedback_conversation_columns()
    _ensure_notification_push_columns()
    _ensure_performance_indexes()
    from app.utils.conversation_schema import ensure_conversation_schema
    ensure_conversation_schema(engine)
    from app.utils.speaking_seed import ensure_speaking_schema
    ensure_speaking_schema(engine)
    from app.database import SessionLocal
    from app.utils.publication import bootstrap_publication, release_due_content
    from app.utils.gen_jobs import backfill_revision_links, recover_interrupted_jobs
    from app.utils.ai_call_log import cleanup_old_ai_call_logs
    from app.utils.camp import normalize_legacy_camp_window
    with SessionLocal() as db:
        bootstrap_publication(db)
        backfill_revision_links(db)
        recover_interrupted_jobs(db)
        from app.utils.speaking_gen_jobs import recover_interrupted_jobs as recover_speaking_jobs
        recover_speaking_jobs(db)
        release_due_content(db)
        cleanup_old_ai_call_logs(db, retain_days=30)
        normalize_legacy_camp_window(db)
    # 内容自动补货（替代服务器 cron，生成走后台管理的提示词与模型）
    from app.utils.autofill import autofill_loop
    autofill_task = asyncio.ensure_future(autofill_loop())
    from app.utils.qwen_relay import recovery_loop, shutdown_relays
    recovery_task = asyncio.create_task(recovery_loop())
    from app.utils.fish_audio import fish_lifecycle_loop
    fish_lifecycle_task = asyncio.create_task(fish_lifecycle_loop())
    from app.utils.conversation_transcripts import drain_transcript_writes, elevenlabs_transcript_loop
    elevenlabs_transcript_task = asyncio.create_task(elevenlabs_transcript_loop())
    from app.utils.conversation_recap import drain_recap_tasks, recap_loop
    conversation_recap_task = asyncio.create_task(recap_loop())
    from app.utils.user_exceptions import (
        cleanup_loop,
        start_user_exception_worker,
        stop_user_exception_worker,
    )
    user_exception_task = start_user_exception_worker()
    user_exception_cleanup_task = asyncio.create_task(cleanup_loop())
    from app.utils.push_notifications import apns_reminder_loop
    apns_reminder_task = asyncio.create_task(apns_reminder_loop())
    try:
        yield
    finally:
        autofill_task.cancel()
        recovery_task.cancel()
        fish_lifecycle_task.cancel()
        elevenlabs_transcript_task.cancel()
        conversation_recap_task.cancel()
        user_exception_cleanup_task.cancel()
        apns_reminder_task.cancel()
        await shutdown_relays()
        await drain_transcript_writes()
        await drain_recap_tasks()
        await stop_user_exception_worker()
        from app.utils.provider import close_pooled_clients
        await close_pooled_clients()
        await asyncio.gather(
            autofill_task,
            recovery_task,
            fish_lifecycle_task,
            elevenlabs_transcript_task,
            conversation_recap_task,
            user_exception_task,
            user_exception_cleanup_task,
            apns_reminder_task,
            return_exceptions=True,
        )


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
    from app.middleware.user_exception import user_exception_middleware
    app.middleware("http")(user_exception_middleware)

    @app.middleware("http")
    async def speaking_no_store(request, call_next):
        result = await call_next(request)
        if request.url.path.startswith(("/api/v1/speaking", "/api/v1/admin/speaking")):
            result.headers["Cache-Control"] = "no-store"
        return result

    # Register routers
    from app.routers import (
        daily, auth, review, quiz, admin, admin_ai_logs, learn, user, tts, favorites,
        dictionary, sms_auth, email_auth, conversation, quota, checkin, feedback, user_exceptions,
        speaking, admin_speaking, app_release, camp, admin_camp,
    )
    from app.utils.publication import prepare_public_content
    public_dependencies = [Depends(prepare_public_content)]

    app.include_router(daily.router, prefix="/api/v1/daily", tags=["daily"], dependencies=public_dependencies)
    app.include_router(auth.router, prefix="/api/v1/auth", tags=["auth"])
    app.include_router(sms_auth.router, prefix="/api/v1/auth", tags=["auth"])
    app.include_router(email_auth.router, prefix="/api/v1/auth", tags=["auth"])
    app.include_router(review.router, prefix="/api/v1/review", tags=["review"], dependencies=public_dependencies)
    app.include_router(quiz.router, prefix="/api/v1/quiz", tags=["quiz"], dependencies=public_dependencies)
    app.include_router(learn.router, prefix="/api/v1/learn", tags=["learn"], dependencies=public_dependencies)
    from app.routers import memory_activity
    app.include_router(memory_activity.router, prefix="/api/v1/memory", tags=["memory"], dependencies=public_dependencies)
    app.include_router(admin.router, prefix="/api/v1/admin", tags=["admin"])
    app.include_router(admin_ai_logs.router, prefix="/api/v1/admin", tags=["admin-ai-logs"])
    app.include_router(admin_speaking.router, prefix="/api/v1/admin", tags=["admin-speaking"])
    app.include_router(feedback.admin_router, prefix="/api/v1/admin", tags=["admin-feedback"])
    app.include_router(user.router, prefix="/api/v1/user", tags=["user"])
    app.include_router(tts.router, prefix="/api/v1/tts", tags=["tts"])
    app.include_router(favorites.router, prefix="/api/v1/favorites", tags=["favorites"], dependencies=public_dependencies)
    app.include_router(dictionary.router, prefix="/api/v1/dict", tags=["dict"])
    app.include_router(conversation.router, prefix="/api/v1/conversation", tags=["conversation"])
    app.include_router(quota.router, prefix="/api/v1/quota", tags=["quota"])
    app.include_router(checkin.router, prefix="/api/v1/checkin", tags=["checkin"])
    app.include_router(feedback.router, prefix="/api/v1/feedback", tags=["feedback"])
    app.include_router(user_exceptions.router, prefix="/api/v1/user-exceptions", tags=["user-exceptions"])
    app.include_router(speaking.router, prefix="/api/v1/speaking", tags=["speaking"])
    app.include_router(app_release.router, prefix="/api/v1/app", tags=["app"])
    app.include_router(app_release.admin_router, prefix="/api/v1/admin", tags=["admin-app-release"])
    app.include_router(camp.router, prefix="/api/v1/camp", tags=["camp"], dependencies=public_dependencies)
    app.include_router(admin_camp.router, prefix="/api/v1/admin", tags=["admin-camp"])

    @app.get("/api/v1/health")
    async def health_check():
        return {"status": "ok", "version": settings.APP_VERSION}

    return app


app = create_app()
