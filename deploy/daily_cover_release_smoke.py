"""Network-free smoke for draft cover migration, metadata and association."""

import asyncio
from datetime import date, datetime, timezone
import json
import os
import socket
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch


if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Daily cover smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in daily cover smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

import app.models  # noqa: E402,F401
from app.database import Base  # noqa: E402
from app.main import _ensure_revision_image_column  # noqa: E402
from app.models.content_revision import ContentRevision, GenerationJob  # noqa: E402
from app.utils.image_gen import generate_revision_image  # noqa: E402
from app.utils.publication import revision_outputs  # noqa: E402
from sqlalchemy import create_engine, inspect, text  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402


migration_engine = create_engine("sqlite://")
with migration_engine.begin() as connection:
    connection.execute(text("CREATE TABLE content_revisions (id VARCHAR(32) PRIMARY KEY)"))
with patch("app.main.engine", migration_engine):
    _ensure_revision_image_column()
    _ensure_revision_image_column()
assert "image_path" in {
    column["name"] for column in inspect(migration_engine).get_columns("content_revisions")
}

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)
db = Session(engine)
now = datetime(2026, 11, 13, 8, tzinfo=timezone.utc)
revision = ContentRevision(
    id="cover-smoke",
    target_date=date(2026, 11, 20),
    payload_json=json.dumps({
        "theme_zh": "周末早午餐",
        "theme_en": "Weekend Brunch",
        "category": "life",
    }),
    base_hash="absent",
    status="pending",
    created_at=now,
)
text_job = {
    "id": "text-job", "kind": "preview", "status": "done", "model": "text-model",
    "started_at": now.isoformat(), "finished_at": now.isoformat(), "duration_ms": 1200,
}
cover_job = {
    "id": "cover-job", "kind": "revision_image", "status": "done", "model": "image-model",
    "started_at": now.isoformat(), "finished_at": now.isoformat(), "duration_ms": 2300,
}
db.add_all([
    revision,
    GenerationJob(id="text-job", revision_id=revision.id, started_at=now,
                  snapshot_json=json.dumps(text_job)),
    GenerationJob(id="cover-job", revision_id=revision.id, started_at=now,
                  snapshot_json=json.dumps(cover_job)),
])
db.commit()

output = revision_outputs(db, [revision])[0]
assert output["generation_model"] == "text-model"
assert output["generation_duration_ms"] == 1200
assert output["cover_model"] == "image-model"
assert output["cover_duration_ms"] == 2300
assert output["cover_image_url"] is None
assert output["effective_cover_url"] == "/api/v1/daily/category-image/life"

provider = SimpleNamespace(enabled=True, api_key="isolated-smoke", model="image-model")
with (
    patch("app.utils.image_gen.resolve_image_provider", return_value=provider),
    patch("app.utils.image_gen.generate_image", new=AsyncMock(return_value=(b"image", "image/png"))),
    patch("app.utils.image_gen.store_image", return_value="cover-smoke.webp"),
):
    assert asyncio.run(generate_revision_image(db, revision)) is True
assert revision.image_path == "cover-smoke.webp"
output = revision_outputs(db, [revision])[0]
assert output["cover_image_url"].endswith("/cover-smoke/cover-smoke.webp")
assert output["generation_model"] == "text-model"

print(json.dumps({
    "isolated_daily_cover_smoke": "passed",
    "idempotent_nullable_migration": True,
    "independent_text_and_cover_metadata": True,
    "dynamic_category_fallback": True,
    "draft_cover_association": True,
    "provider_or_production_database_touched": False,
}))
