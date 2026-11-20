"""Additive speaking category schema and canonical category seed."""
from datetime import datetime, timezone

from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.categories import CATEGORY_LABELS, SPEAKING_CATEGORY_DESCRIPTIONS
from app.models.speaking import SpeakingPrompt, SpeakingScene


PROMPT_COLUMNS = {
    "status": "VARCHAR(24) NOT NULL DEFAULT 'legacy'",
    "source": "VARCHAR(24) NOT NULL DEFAULT 'legacy'",
    "source_job_id": "VARCHAR(32)",
    "difficulty": "VARCHAR(24) NOT NULL DEFAULT 'basic'",
    "subscene_tags_json": "JSON",
    "register": "VARCHAR(24) NOT NULL DEFAULT 'neutral'",
    "normalized_chinese": "VARCHAR(320)",
    "version": "INTEGER NOT NULL DEFAULT 1",
    "reviewed_at": "TIMESTAMP",
    "published_at": "TIMESTAMP",
    "rejection_reason": "TEXT",
    "created_at": "TIMESTAMP",
    "updated_at": "TIMESTAMP",
}


def _refresh_columns(connection, table_name: str) -> set[str]:
    return {
        column["name"]
        for column in inspect(connection).get_columns(table_name)
    }


def _ensure_prompt_columns(connection) -> None:
    columns = _refresh_columns(connection, "speaking_prompts")
    for name, ddl in PROMPT_COLUMNS.items():
        if name in columns:
            continue
        connection.execute(text(
            f"ALTER TABLE speaking_prompts ADD COLUMN {name} {ddl}"
        ))
        columns.add(name)
    now = datetime.now(timezone.utc)
    connection.execute(
        text(
            "UPDATE speaking_prompts SET "
            "subscene_tags_json = COALESCE(subscene_tags_json, '[]'), "
            "created_at = COALESCE(created_at, :now), "
            "updated_at = COALESCE(updated_at, :now)"
        ),
        {"now": now},
    )
    connection.execute(text(
        "CREATE INDEX IF NOT EXISTS ix_speaking_prompts_status "
        "ON speaking_prompts (status)"
    ))
    connection.execute(text(
        "CREATE INDEX IF NOT EXISTS ix_speaking_prompts_source_job_id "
        "ON speaking_prompts (source_job_id)"
    ))
    connection.execute(text(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_speaking_prompts_category_text "
        "ON speaking_prompts (scene_id, normalized_chinese)"
    ))


def _category_row(key: str, label: str) -> SpeakingScene:
    description = SPEAKING_CATEGORY_DESCRIPTIONS[key]
    return SpeakingScene(
        slug=key,
        title=label,
        description=description,
        setting="日常交流",
        user_role="表达者",
        counterpart_role="交流对象",
        register="自然口语",
        difficulty="mixed",
        communicative_goal=description,
        objectives_json=[],
        version=1,
        enabled=True,
    )


def _seed_categories(engine) -> None:
    with Session(engine) as db:
        for key, label in CATEGORY_LABELS.items():
            scene = db.query(SpeakingScene).filter(SpeakingScene.slug == key).first()
            if scene is None:
                db.add(_category_row(key, label))
            else:
                scene.title = label
                scene.description = scene.description or SPEAKING_CATEGORY_DESCRIPTIONS[key]
                scene.enabled = True
        legacy = db.query(SpeakingScene).filter(
            SpeakingScene.slug == "hotel-check-in",
        ).first()
        if legacy is not None:
            legacy.enabled = False
            db.query(SpeakingPrompt).filter(
                SpeakingPrompt.scene_id == legacy.id,
            ).update(
                {
                    SpeakingPrompt.status: "legacy",
                    SpeakingPrompt.source: "legacy",
                },
                synchronize_session=False,
            )
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            # Another startup worker may have inserted the same category rows.
            for key, label in CATEGORY_LABELS.items():
                scene = db.query(SpeakingScene).filter(SpeakingScene.slug == key).first()
                if scene is None:
                    raise
                scene.title = label
                scene.enabled = True
            db.commit()


def ensure_speaking_schema(engine) -> None:
    from app.models.speaking import (
        SpeakingAttempt, SpeakingGenerationJob, SpeakingPrompt, SpeakingScene,
        SpeakingSession,
    )

    tables = [
        SpeakingScene.__table__,
        SpeakingPrompt.__table__,
        SpeakingSession.__table__,
        SpeakingAttempt.__table__,
        SpeakingGenerationJob.__table__,
    ]
    with engine.begin() as connection:
        if engine.dialect.name == "postgresql":
            connection.execute(text("SELECT pg_advisory_xact_lock(749312806)"))
        for table in tables:
            table.create(connection, checkfirst=True)
        attempt_columns = _refresh_columns(connection, "speaking_attempts")
        if "status" not in attempt_columns:
            connection.execute(text(
                "ALTER TABLE speaking_attempts "
                "ADD COLUMN status VARCHAR(24) NOT NULL DEFAULT 'ready'"
            ))
        connection.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_speaking_attempts_status "
            "ON speaking_attempts (status)"
        ))
        _ensure_prompt_columns(connection)

    _seed_categories(engine)
