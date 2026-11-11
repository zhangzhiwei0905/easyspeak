"""Explicit LOCAL disposable migration runner; production execution is not authorized.

Run from repository root with backend/.venv/bin/python backend/scripts/migrate_memory.py --help.
"""
import argparse
import json
import os
from pathlib import Path
import sys
from datetime import date, datetime, timezone


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database-url", required=True, help="Disposable local DB ONLY")
    parser.add_argument("--checkpoint-date", type=date.fromisoformat, required=True)
    parser.add_argument("--apply", action="store_true", help="Default is read-only dry-run")
    parser.add_argument("--legacy-writers-stopped", action="store_true")
    args = parser.parse_args()
    from sqlalchemy import inspect
    from sqlalchemy.engine import make_url
    url = make_url(args.database_url)
    if url.get_backend_name() == "sqlite":
        path = Path(url.database or "").resolve()
        if not str(path).startswith(("/private/tmp/", "/tmp/")) or not path.name.startswith("easyspeak_memory_"):
            parser.error("SQLite must be a disposable /tmp/easyspeak_memory_* database")
    elif url.get_backend_name() == "postgresql":
        if (url.host not in ("127.0.0.1", "localhost") or not url.database
                or not url.database.startswith("easyspeak_memory_")
                or url.query):
            parser.error("PostgreSQL must be localhost with disposable easyspeak_memory_* DB and no query overrides")
    else:
        parser.error("only local SQLite/PostgreSQL are supported")
    if args.apply and not args.legacy_writers_stopped:
        parser.error("apply requires --legacy-writers-stopped (verified quiescent legacy writers)")
    os.environ["DATABASE_URL"] = args.database_url
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    import app.models  # noqa: F401
    from app.database import SessionLocal, engine
    from app.models.memory import MemoryMigration
    from app.models.user import User
    from app.utils.memory_migration import (
        MIGRATION_VERSION, finish_memory_migration, memory_migration_report,
        migrate_memory_user, migration_checkpoint,
    )
    from app.utils.memory_schema import ensure_memory_schema
    now = datetime.now(timezone.utc)
    # Dry-run never creates tables. Initialize additive schema explicitly at startup first.
    with SessionLocal() as db:
        old = (db.get(MemoryMigration, MIGRATION_VERSION)
               if inspect(engine).has_table(MemoryMigration.__tablename__) else None)
        day = old.checkpoint_on if old else args.checkpoint_date
        print(json.dumps({"dry_run": memory_migration_report(db, day, now)}, sort_keys=True))
    if not args.apply:
        return
    ensure_memory_schema(engine)
    with SessionLocal.begin() as db:
        day = migration_checkpoint(db, day).checkpoint_on
    with SessionLocal() as db:
        users = [row.openid for row in db.query(User).order_by(User.openid)]
    for openid in users:
        with SessionLocal.begin() as db:
            migrate_memory_user(db, db.get(User, openid), day, now, apply=True)
    with SessionLocal.begin() as db:
        report = finish_memory_migration(db, now)
    print(json.dumps({"applied": report, "policy": "unchanged; never automatically enabled"}, sort_keys=True))


if __name__ == "__main__":
    main()
