"""Read-only production acceptance; execute inside the running API container."""
import hashlib
import json
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from sqlalchemy import text
from app.config import get_settings
from app.database import SessionLocal
from app.models.daily import DailyContent
from app.models.user import User
from app.routers.auth import create_token
from app.utils.publication import public_filters

settings = get_settings()
ORIGIN = "http://127.0.0.1:8000/api/v1"


def get(path, *, admin=False, token=None, expected=200):
    headers = {}
    if admin:
        headers["X-API-Key"] = settings.ADMIN_API_KEY
    if token:
        headers["Authorization"] = "Bearer " + token
    try:
        with urlopen(Request(ORIGIN + path, headers=headers), timeout=20) as response:
            status = response.status
            result = json.load(response)
    except HTTPError as error:
        status = error.code
        result = json.load(error)
    assert status == expected, (path, status)
    return result


with SessionLocal() as db:
    progress_before = db.execute(text(
        "SELECT md5(coalesce(string_agg(row_to_json(p)::text, '' ORDER BY p.id), '')) FROM user_progress p"
    )).scalar_one()
    counts = {}
    for table in ("daily_content", "phrases", "words", "users", "user_progress",
                  "quiz_records", "review_logs", "learn_sessions", "favorites", "user_achievements"):
        counts[table] = db.execute(text(f"SELECT count(*) FROM {table}")).scalar_one()
    published = db.query(DailyContent).filter(*public_filters()).order_by(DailyContent.date.desc()).all()
    hidden = db.query(DailyContent).filter(DailyContent.status == "hidden").all()
    user = db.query(User).first()
    token = create_token(user.openid) if user else None
    visible_ids = {row.id for row in published}

health = get("/health")
assert health["version"] == settings.APP_VERSION
require_today = get("/daily/today")
assert require_today["content"] is not None
assert require_today["availability"] == "available"
assert require_today["release_at"]
assert require_today["content"]["id"] in visible_ids
listing = get("/daily/list?size=50")
assert {row["id"] for row in listing["items"]} == visible_ids
get("/daily/themes")
themes = get("/quiz/themes")
assert all(row["content_id"] in visible_ids for row in themes)
get("/quiz/categories")
for row in hidden:
    get(f"/daily/content/{row.id}", expected=404)
revisions = get("/admin/content/revisions?limit=200", admin=True)
assert [row["date"] for row in revisions["items"]] == sorted(row["date"] for row in revisions["items"])
library = get("/admin/content/library?page=1&size=10", admin=True)
assert len(library["items"]) <= 10
assert library["total"] == counts["daily_content"]
categories = get("/admin/content/categories", admin=True)
assert len(categories) == 10
issues = get("/admin/generate/issues", admin=True)
assert isinstance(issues["items"], list)
publication_counts = {}
approved_schedules = []
for state in ("pending", "approved", "published", "rejected", "hidden"):
    page = get(f"/admin/content/library?size=100&publication_state={state}", admin=True)
    assert all(row["publication_state"] == state for row in page["items"])
    publication_counts[state] = page["total"]
    if state == "approved":
        for row in page["items"]:
            assert row["state"] == "hidden" and row["release_at"] and row["reviewed_at"]
            editor = get(f"/admin/content/day/{row['date']}", admin=True)
            assert editor["publication_state"] == "approved"
            approved_schedules.append({"date": row["date"], "theme": row["theme_zh"], "release_at": row["release_at"]})
assert sum(publication_counts.values()) == library["total"]
pending = [row for row in revisions["items"] if row["status"] == "pending"]
legacy_times = []
for row in pending:
    detail = get(f"/admin/content/revisions/{row['id']}", admin=True)
    if detail.get("generation_time_source") == "legacy_content":
        assert detail["original_stored_at"] is not None
        assert detail["generation_started_at"] is None
        assert detail["generation_finished_at"] is None
        legacy_times.append({
            "date": detail["date"], "theme": detail["theme_zh"],
            "original_stored_at": detail["original_stored_at"],
        })
get("/admin/generate/jobs", admin=True)
get("/admin/content/revisions", expected=422)
if token:
    ids = get("/favorites/ids", token=token)
    assert "word_forms" in ids
    get("/quiz/stats", token=token)
    get("/review/due", token=token)
with SessionLocal() as db:
    after = db.execute(text(
        "SELECT md5(coalesce(string_agg(row_to_json(p)::text, '' ORDER BY p.id), '')) FROM user_progress p"
    )).scalar_one()
    assert progress_before == after, "Read-only checks changed review progress"
print(json.dumps({
    "health": health, "published_lessons": len(published), "hidden_future_lessons": len(hidden),
    "pending_review_count": len(pending), "future_direct_access_rejected": True,
    "admin_auth_required": True, "review_progress_unchanged": True,
    "legacy_review_times": legacy_times,
    "admin_library_total": library["total"], "deadline_review_sorted": True,
    "generation_issues": issues["total"],
    "publication_state_counts": publication_counts, "approved_schedules": approved_schedules,
    "table_counts": counts, "production_user_writes": 0, "paid_calls": 0,
    "today_availability": require_today["availability"],
    "today_release_at": require_today["release_at"],
}, ensure_ascii=False))
