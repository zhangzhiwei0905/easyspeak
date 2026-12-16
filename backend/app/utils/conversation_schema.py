"""Idempotent additive migration for pre-provider SQLite and PostgreSQL databases."""
import uuid
from sqlalchemy import inspect, text
from sqlalchemy.exc import SQLAlchemyError


SESSION_COLUMNS = {
    "session_id": "VARCHAR(36)", "provider": "VARCHAR(16) NOT NULL DEFAULT 'elevenlabs'",
    "provider_session_id": "TEXT", "provider_model": "VARCHAR(128)",
    "provider_region": "VARCHAR(32)", "session_limit_seconds": "INTEGER NOT NULL DEFAULT 600",
    "mode": "VARCHAR(16) NOT NULL DEFAULT 'free'",
    "content_id": "INTEGER",
    "scenario_snapshot_json": "TEXT",
    "policy_snapshot_json": "TEXT", "prompt_version": "VARCHAR(64)", "prompt_hash": "VARCHAR(64)",
    **{name: "TIMESTAMP" for name in (
        "started_at", "ended_at", "deadline_at", "last_activity_at", "stop_requested_at",
        "ticket_expires_at", "ticket_consumed_at", "transport_expires_at", "transport_closed_at")},
    "relay_active_seconds": "DOUBLE PRECISION NOT NULL DEFAULT 0",
    "duration_source": "VARCHAR(32)", "ticket_hash": "VARCHAR(64)",
    "accounted_seconds": "INTEGER NOT NULL DEFAULT 0", "provider_usage": "TEXT",
    "usage_complete": "BOOLEAN NOT NULL DEFAULT FALSE",
    "transcript_status": "VARCHAR(16)", "transcript_json": "TEXT",
    "transcript_synced_at": "TIMESTAMP", "transcript_deleted_at": "TIMESTAMP",
    "transcript_message_count": "INTEGER", "transcript_models_json": "TEXT",
    "transcript_attempts": "INTEGER NOT NULL DEFAULT 0", "transcript_next_attempt_at": "TIMESTAMP",
    "history_duration_seconds": "INTEGER",
    "transcript_revision": "INTEGER NOT NULL DEFAULT 0",
    "voice_connected_at": "TIMESTAMP", "wrap_cue_sent_at": "TIMESTAMP",
    "audio_diagnostics_json": "TEXT",
}


def ensure_conversation_schema(engine):
    from app.models.quota import ConversationStartAttempt
    from app.models.conversation_experience import (
        UserConversationPreference,
        ConversationTranslation,
        ConversationRecap,
    )
    ConversationStartAttempt.__table__.create(engine, checkfirst=True)
    UserConversationPreference.__table__.create(engine, checkfirst=True)
    ConversationTranslation.__table__.create(engine, checkfirst=True)
    ConversationRecap.__table__.create(engine, checkfirst=True)
    for table, columns in (
        ("conversation_sessions", SESSION_COLUMNS),
        ("user_quota", {"active_session_id": "VARCHAR(36)", "active_session_expires_at": "TIMESTAMP"}),
    ):
        if table not in inspect(engine).get_table_names():
            continue
        for name, sql_type in columns.items():
            if name in {col["name"] for col in inspect(engine).get_columns(table)}:
                continue
            try:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {sql_type}"))
            except SQLAlchemyError:
                if name not in {col["name"] for col in inspect(engine).get_columns(table)}:
                    raise
    session_columns = {col["name"] for col in inspect(engine).get_columns("conversation_sessions")}
    with engine.begin() as conn:
        if engine.dialect.name == "postgresql":
            # settled_unverified exceeds the legacy VARCHAR(16) declaration.
            conn.execute(text("ALTER TABLE conversation_sessions ALTER COLUMN status TYPE VARCHAR(32)"))
        conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_conversation_sessions_ticket_hash ON conversation_sessions(ticket_hash)"))
        for row in conn.execute(text("SELECT id FROM conversation_sessions WHERE session_id IS NULL")).fetchall():
            conn.execute(text("UPDATE conversation_sessions SET session_id=:sid WHERE id=:id AND session_id IS NULL"),
                         {"sid": str(uuid.uuid4()), "id": row[0]})
        conn.execute(text("UPDATE conversation_sessions SET provider_session_id=conversation_id WHERE provider='elevenlabs' AND provider_session_id IS NULL"))
        conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_conversation_sessions_session_id ON conversation_sessions(session_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_conversation_sessions_provider ON conversation_sessions(provider)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_conversation_transcript_due "
                          "ON conversation_sessions(transcript_next_attempt_at) "
                          "WHERE provider='elevenlabs' AND transcript_status='pending'"))
        if "openid" in session_columns:
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_conversation_sessions_owner_history ON conversation_sessions(openid, provider, ended_at)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_conversation_sessions_content_id ON conversation_sessions(content_id)"))
        # Old settlements keep their existing ledger; accounting snapshot is informational for ElevenLabs.
        conn.execute(text("UPDATE conversation_sessions SET duration_source='provider_reported' WHERE provider='elevenlabs' AND status='settled' AND duration_source IS NULL"))
