"""Additive tables only. Never seed historical state or enable policy on startup."""
from sqlalchemy import inspect, text
from app.models.memory_activity import MemoryActivity, MemoryActivityAnswer
from app.models.memory import (
    MemoryActivityReceipt, MemoryAssessment, MemoryEvent, MemoryMigration,
    MemoryPolicy, MemoryState,
)

MEMORY_TABLES = [model.__table__ for model in (
    MemoryState, MemoryAssessment, MemoryEvent, MemoryActivityReceipt,
    MemoryMigration, MemoryPolicy, MemoryActivity, MemoryActivityAnswer,
)]


def ensure_memory_schema(engine) -> None:
    with engine.begin() as connection:
        if engine.dialect.name == "postgresql":
            # Narrow transaction-scoped DDL lock, shared by repeated startup workers.
            connection.execute(text("SELECT pg_advisory_xact_lock(749312805)"))
        for table in MEMORY_TABLES:
            table.create(connection, checkfirst=True)
        if "memory_states" in set(inspect(connection).get_table_names()):
            cols = {col["name"] for col in inspect(connection).get_columns("memory_states")}
            if "review_excluded" not in cols:
                connection.execute(text(
                    "ALTER TABLE memory_states ADD COLUMN review_excluded BOOLEAN NOT NULL DEFAULT FALSE"
                ))
