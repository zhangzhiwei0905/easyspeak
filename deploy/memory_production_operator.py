"""Explicit one-shot operator. Input configuration is server-private environment only.

Never import app.main: no lifespan, provider, scheduler or startup backfill.
The release controller, not a CLI assertion, stops and verifies legacy writers.
"""
import argparse
from datetime import date, datetime, timezone
import json
import os
import sys

LOCK = 749312806
ACTIONS = ("report", "apply", "enable", "audit", "freeze")


def reconcile(db, day, now):
    from app.models.user import User
    from app.utils.memory import _state
    from app.utils.memory_migration import _plan_user, memory_migration_report
    report = memory_migration_report(db, day, now)
    mismatches = 0
    for user in db.query(User):
        plans, _ = _plan_user(db, user, day, now)
        for plan in plans:
            state = _state(db, user.openid, plan["kind"], plan["item_id"])
            if state and state.version == 1 and state.origin.startswith("legacy_"):
                mismatches += int(state.due_on != plan["due"])
    report["preserved_date_mismatches"] = mismatches
    return report


def require_complete(report):
    if any(report.get(key, 0) for key in (
        "would_seed", "mastered_losses", "preserved_date_mismatches",
    )):
        raise RuntimeError("Reconciliation incomplete; activation blocked")


def operate(engine, action, checkpoint):
    """SQLite is fixture-only; entrypoint below requires validated PostgreSQL."""
    from sqlalchemy import inspect, text
    from sqlalchemy.orm import Session
    from app.models.memory import MemoryMigration, MemoryPolicy
    from app.models.user import User
    from app.utils.memory import freeze_memory_policy
    from app.utils.memory_migration import (
        MIGRATION_VERSION, finish_memory_migration, memory_migration_report,
        migrate_memory_user, migration_checkpoint,
    )
    from app.utils.memory_schema import ensure_memory_schema
    if action not in ACTIONS:
        raise ValueError("Unknown operator action")
    now = datetime.now(timezone.utc)
    # A session-level lock survives the deliberately separate per-user commits.
    with engine.connect() as connection:
        postgres = engine.dialect.name == "postgresql"
        if postgres:
            if not connection.execute(text("SELECT pg_try_advisory_lock(:key)"), {"key": LOCK}).scalar():
                raise RuntimeError("Another memory operator is running")
            connection.commit()
        try:
            if postgres and action in ("apply", "enable"):
                # Controller has stopped API. Any additional client, even idle, blocks.
                count = connection.execute(text(
                    "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
                    "AND pid<>pg_backend_pid() AND backend_type='client backend'"
                )).scalar()
                connection.commit()
                if count:
                    raise RuntimeError("Other database clients remain; keep API stopped")
            has_schema = inspect(connection).has_table(MemoryMigration.__tablename__)
            connection.commit()
            with Session(bind=connection) as db:
                old = db.get(MemoryMigration, MIGRATION_VERSION) if has_schema else None
                day = old.checkpoint_on if old else checkpoint
                if action == "report":
                    return {"report": memory_migration_report(db, day, now), "read_only": True}
            if action == "freeze" and not has_schema:
                ensure_memory_schema(engine)
                has_schema = True
            if action == "apply":
                ensure_memory_schema(engine)
                with Session(bind=connection) as db, db.begin():
                    policy = db.get(MemoryPolicy, 1)
                    if policy and policy.mode != "disabled":
                        raise RuntimeError("Migration requires disabled policy")
                    day = migration_checkpoint(db, day).checkpoint_on
                with Session(bind=connection) as db:
                    users = [row.openid for row in db.query(User).order_by(User.openid)]
                for openid in users:
                    with Session(bind=connection) as db, db.begin():
                        migrate_memory_user(db, db.get(User, openid), day, now, apply=True)
                with Session(bind=connection) as db, db.begin():
                    report = reconcile(db, day, now)
                    require_complete(report)
                    finish_memory_migration(db, now)
                return {"report": report, "completed": True, "policy": "disabled"}
            if not has_schema:
                raise RuntimeError("Migration schema missing")
            if action == "freeze":
                with Session(bind=connection) as db, db.begin():
                    freeze_memory_policy(db)
                # Only emitted AFTER successful dedicated transaction COMMIT.
                return {"policy": "frozen", "freeze_committed": True, "frozen_at": datetime.now(timezone.utc).isoformat()}
            with Session(bind=connection) as db, db.begin():
                migration = db.get(MemoryMigration, MIGRATION_VERSION)
                if not migration or not migration.completed:
                    raise RuntimeError("Migration not complete")
                report = reconcile(db, migration.checkpoint_on, now)
                require_complete(report)
                query = db.query(MemoryPolicy).filter_by(id=1)
                policy = (query.with_for_update() if action == "enable" else query).one_or_none()
                if action == "enable":
                    if policy and policy.mode == "frozen":
                        raise RuntimeError("Frozen release requires explicit reconciliation; cannot re-enable")
                    if policy is None:
                        policy = MemoryPolicy(id=1, mode="active")
                        db.add(policy)
                    else:
                        policy.mode = "active"
                    db.flush()
                mode = policy.mode if policy else "disabled"
            result = {"report": report, "completed": True, "policy": mode}
            if action == "enable":
                result["enabled_at"] = datetime.now(timezone.utc).isoformat()
            return result
        finally:
            if postgres:
                connection.rollback()
                connection.execute(text("SELECT pg_advisory_unlock(:key)"), {"key": LOCK})
                connection.commit()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=ACTIONS)
    parser.add_argument("--checkpoint-date", type=date.fromisoformat, required=True)
    args = parser.parse_args()
    # No URL flag and no local-runner guard changes. Never display parse/connection errors.
    try:
        os.environ["DEBUG"] = "false"
        from sqlalchemy.engine import make_url
        url = make_url(os.environ["DATABASE_URL"])
        if url.get_backend_name() != "postgresql" or url.database != "easyspeak" or url.query:
            raise RuntimeError("Invalid operator database")
        import app.models  # noqa: F401
        from app.database import engine
        result = operate(engine, args.action, args.checkpoint_date)
        print(json.dumps(result, sort_keys=True))
    except Exception:
        print('{"error":"Memory operator failed; keep release fenced and inspect private database state"}', file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
