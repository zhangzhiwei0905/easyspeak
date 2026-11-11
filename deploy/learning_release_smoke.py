"""Run only inside release images against the disposable PostgreSQL clone."""
import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from threading import Barrier
import uuid
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import func, inspect

import app.models
from app.database import Base, SessionLocal, engine
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers.auth import create_token
from app.utils.provider import get_setting, set_setting

MODE = os.environ["RELEASE_SMOKE_MODE"]
MARKER = "release.learning.synthetic"
HEADERS = {"X-API-Key": "isolated-release-admin"}
assert engine.url.get_backend_name() == "postgresql"
assert engine.url.host == "db", "Only the isolated clone alias is permitted"


def require(response, status=200):
    assert response.status_code == status, (response.status_code, response.text[:300])
    return response.json()


def progress_fingerprint(db, excluded_openid=None):
    query = db.query(UserProgress).order_by(UserProgress.id)
    if excluded_openid:
        query = query.filter(UserProgress.openid != excluded_openid)
    values = [
        (r.id, r.openid, r.phrase_id, r.word_id, r.mastery, r.review_count,
         str(r.last_review), str(r.next_review), str(r.created_at)) for r in query.all()
    ]
    return hashlib.sha256(json.dumps(values).encode()).hexdigest()


def new_image_smoke():
    from app.main import (
        app as application, _ensure_daily_image_column, _ensure_word_enrichment_columns,
        _ensure_generation_revision_column,
    )
    from app.models.content_revision import ContentRevision
    from app.schemas.daily import ContentImport
    from app.utils.activity import shanghai_today
    from app.utils.publication import (
        bootstrap_publication, content_payload, public_filters, release_due_content,
        release_time, review_revision, stage_content, visible_before,
    )

    Base.metadata.create_all(engine)
    _ensure_daily_image_column()
    _ensure_word_enrichment_columns()
    _ensure_generation_revision_column()
    _ensure_generation_revision_column()
    with SessionLocal() as db:
        tables = ("daily_content", "phrases", "words", "users", "user_progress",
                  "quiz_records", "review_logs", "learn_sessions", "favorites", "user_achievements")
        existing = set(inspect(engine).get_table_names())
        from sqlalchemy import text
        before = {
            table: db.execute(text(f"SELECT COUNT(*) FROM {table}")).scalar_one()
            for table in tables if table in existing
        }
        progress_before = progress_fingerprint(db)
        eligible = {
            row.id for row in db.query(DailyContent).filter(*public_filters()).all()
        }
        future = {
            row.id for row in db.query(DailyContent).filter(
                DailyContent.status.in_(("published", "scheduled")),
                DailyContent.date > visible_before(),
            ).all()
        }
        bootstrap_publication(db)
        bootstrap_publication(db)
        after = {
            table: db.execute(text(f"SELECT COUNT(*) FROM {table}")).scalar_one()
            for table in before
        }
        assert before == after, "Migration changed legacy row counts"
        assert progress_before == progress_fingerprint(db), "Migration altered review progress"
        assert eligible == {row.id for row in db.query(DailyContent).filter(*public_filters()).all()}
        if future:
            assert db.query(DailyContent).filter(
                DailyContent.id.in_(future), DailyContent.status != "hidden",
            ).count() == 0
            assert db.query(ContentRevision).filter(
                ContentRevision.content_id.in_(future), ContentRevision.status == "pending",
            ).count() == len(future)
        set_setting(db, "autofill.enabled", "0")
        synthetic = "release-check-" + uuid.uuid4().hex
        db.add(User(openid=synthetic))
        target = date(2000, 1, 1)
        while db.query(DailyContent.id).filter_by(date=target).first():
            target += timedelta(days=1)
        lesson = DailyContent(date=target, theme_zh="发布隔离检查", theme_en="Release Check",
                              category="life", category_zh="生活", status="published")
        hidden = DailyContent(date=target + timedelta(days=1), theme_zh="不可见审核草稿",
                              theme_en="Unpublished Secret", category="release-secret",
                              category_zh="审核隔离", status="hidden")
        while db.query(DailyContent.id).filter_by(date=hidden.date).first():
            hidden.date += timedelta(days=1)
        db.add_all([lesson, hidden])
        db.flush()
        for index, (phrase, meaning) in enumerate((
            ("check in", "办理入住"), ("check out", "办理退房"),
            ("come back", "回来"), ("head out", "出发"),
        )):
            db.add(Phrase(content_id=lesson.id, phrase=phrase, meaning=meaning,
                          explanation=meaning, example_1=f"We can {phrase} at the hotel.", sort_order=index))
        for index, (word, meaning) in enumerate((
            ("refill", "续杯"), ("coffee", "咖啡"), ("ticket", "票"), ("hotel", "酒店"),
        )):
            db.add(Word(content_id=lesson.id, word=word, meaning=meaning,
                        phonetic="/test/", example="Please help.", sort_order=index))
        secrets = [
            Word(content_id=hidden.id, word=word, meaning="不可见审核草稿")
            for word in ("release-secret-word", "unreleasedword", "futureword")
        ]
        db.add_all(secrets)
        db.commit()
        lesson_id, hidden_id, secret_id = lesson.id, hidden.id, secrets[0].id
        word_id = db.query(Word.id).filter_by(content_id=lesson_id, word="refill").scalar()
        payload = content_payload(db.get(DailyContent, lesson_id))
        replacement = stage_content(db, ContentImport.model_validate({**payload, "theme_en": "Reviewed Replacement"}))
        replacement_id = replacement.id
        from app.utils import gen_jobs
        generation = gen_jobs.new_job("autofill", str(target), model="isolated-smoke", db=db)
        generation["revision_id"] = replacement_id
        gen_jobs.record_done(generation, {"revision_id": replacement_id}, "待审核", db=db)
        future_day = date(2099, 1, 1)
        while db.query(DailyContent.id).filter_by(date=future_day).first():
            future_day += timedelta(days=1)
        revisions = [
            stage_content(db, ContentImport.model_validate({**payload, "date": str(future_day)})).id
            for _ in range(2)
        ]

    token = create_token(synthetic)
    with TestClient(application) as client:
        client.headers["Authorization"] = "Bearer " + token
        require(client.get("/api/v1/health"))
        today_response = require(client.get("/api/v1/daily/today"))
        assert today_response["availability"] in ("available", "before_release", "unavailable")
        assert today_response["release_at"]
        allowed_words = {"refill", "coffee", "ticket", "hotel"}
        forbidden_words = {"unreleasedword", "futureword", "release-secret-word"}
        for mode in ("random", "theme"):
            with patch("app.utils.distractors.generate_hard_distractors", new=AsyncMock(
                return_value=["unreleasedword", "futureword", "outsideword"],
            )):
                generated = require(client.post("/api/v1/quiz/generate", json={
                    "mode": mode, "content_ids": [lesson_id, hidden_id],
                    "question_count": 4, "question_types": ["meaning_to_word_choice"],
                }))
            assert len(generated) == 4
            assert all(question["tts_text"] in allowed_words for question in generated)
            assert all(
                any(option["text"] == question["tts_text"] for option in question["options"])
                for question in generated
            )
            assert all(
                option["text"] not in forbidden_words
                for question in generated for option in question["options"]
            )
        require(client.get("/api/v1/daily/themes"))
        library = require(client.get("/api/v1/admin/content/library?size=5", headers=HEADERS))
        assert len(library["items"]) <= 5
        for publication_state in ("pending", "approved", "published", "rejected", "hidden"):
            state_page = require(client.get(
                f"/api/v1/admin/content/library?publication_state={publication_state}", headers=HEADERS,
            ))
            assert all(item["publication_state"] == publication_state for item in state_page["items"])
            if publication_state == "approved":
                assert all(item["release_at"] and item["reviewed_at"] and item["state"] == "hidden"
                           for item in state_page["items"])
        filtered = require(client.get(
            "/api/v1/admin/content/library?q=refill&category=life&state=public", headers=HEADERS,
        ))
        assert any(item["id"] == lesson_id for item in filtered["items"])
        require(client.get("/api/v1/admin/content/categories", headers=HEADERS))
        issues = require(client.get("/api/v1/admin/generate/issues", headers=HEADERS))
        assert isinstance(issues["items"], list)
        review_page = require(client.get(
            "/api/v1/admin/content/revisions?status=pending&limit=200", headers=HEADERS,
        ))
        assert [row["date"] for row in review_page["items"]] == sorted(row["date"] for row in review_page["items"])
        require(client.get(f"/api/v1/daily/content/{hidden_id}"), 404)
        require(client.post("/api/v1/learn/session", json={"content_id": hidden_id}), 404)
        require(client.get(f"/api/v1/daily/content/{lesson_id}"))
        graded = require(client.post("/api/v1/quiz/submit", json={
            "answers": [{"question_id": word_id, "question_type": "word_meaning_choice", "answer": "续杯"}],
        }))
        assert graded["correct"] == 1, "Word grading must use word metadata"
        with SessionLocal() as db:
            assert db.query(UserProgress).filter_by(openid=synthetic).count() == 0
        require(client.post("/api/v1/quiz/submit", json={
            "answers": [{"question_id": secret_id, "question_type": "word_meaning_choice", "answer": "错误"}],
        }), 404)
        before_lesson = require(client.get(f"/api/v1/daily/content/{lesson_id}"))
        assert before_lesson["theme_en"] == "Release Check"
        detail = require(client.get(
            f"/api/v1/admin/content/revisions/{replacement_id}", headers=HEADERS,
        ))
        assert detail["generation_time_source"] == "generation_job"
        assert detail["generation_started_at"] == generation["started_at"]
        assert detail["generation_finished_at"] == generation["finished_at"]
        assert detail["generation_model"] == "isolated-smoke"
        response = require(client.post(
            f"/api/v1/admin/content/revisions/{replacement_id}/publish", headers=HEADERS,
        ))
        assert response["status"] == "released"
        new_lesson = require(client.get(f"/api/v1/daily/content/{lesson_id}"))
        assert new_lesson["theme_en"] == "Reviewed Replacement"
        assert [w["id"] for w in new_lesson["words"]] == [w["id"] for w in before_lesson["words"]]
        duplicate = require(client.post(
            f"/api/v1/admin/content/revisions/{replacement_id}/publish", headers=HEADERS,
        ))
        assert duplicate["released_at"] == response["released_at"]

    barrier = Barrier(2)

    def approve(revision_id):
        with SessionLocal() as db:
            barrier.wait(timeout=15)
            try:
                return review_revision(db, revision_id, "publish")["status"]
            except HTTPException as error:
                db.rollback()
                return error.status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(approve, revisions))
    assert sorted(map(str, results)) == ["409", "approved"], results
    with SessionLocal() as db:
        approved = db.query(ContentRevision).filter_by(target_date=future_day, status="approved").one()
        approved_id = approved.id
        release_due_content(db, release_time(future_day) - timedelta(seconds=1))
        assert db.query(DailyContent).filter_by(date=future_day).first() is None

    barrier = Barrier(2)

    def release(_):
        with SessionLocal() as db:
            barrier.wait(timeout=15)
            release_due_content(db, release_time(future_day))

    with ThreadPoolExecutor(max_workers=2) as executor:
        list(executor.map(release, (1, 2)))
    with SessionLocal() as db:
        assert db.get(ContentRevision, approved_id).status == "released"
        assert db.query(DailyContent).filter_by(date=future_day).count() == 1
        assert progress_before == progress_fingerprint(db, synthetic)
        set_setting(db, MARKER, json.dumps({
            "openid": synthetic, "lesson_id": lesson_id, "hidden_id": hidden_id,
            "secret_id": secret_id, "future_ids": list(future),
            "eligible_count": len(eligible), "migrated_future_count": len(future),
        }))
        db.commit()
    print(json.dumps({
        "mode": "new", "postgresql": True, "legacy_counts_preserved": before,
        "legacy_visible_lessons": len(eligible), "future_lessons_staged": len(future),
        "concurrent_approval": results, "concurrent_release": "one row",
        "review_progress_preserved": True, "public_gates": True,
        "generation_revision_upgrade": True, "generation_times_in_review": True,
        "admin_library_filters": True, "deadline_review_sort": True,
        "approval_publication_states": True,
        "quiz_public_targets_and_distractors": True,
        "today_release_state": True,
        "production_writes": 0, "paid_calls": 0,
    }))


def compatibility_smoke():
    from app.main import app as application
    from app.utils import autofill
    with SessionLocal() as db:
        data = json.loads(get_setting(db, MARKER))
        assert autofill.is_enabled(db) is False
        dates = {str(row.date) for row in db.query(DailyContent).filter(
            DailyContent.id == data["hidden_id"],
        )}
    with TestClient(application) as client:
        client.headers["Authorization"] = "Bearer " + create_token(data["openid"])
        require(client.get(f"/api/v1/daily/content/{data['lesson_id']}"))
        for content_id in [data["hidden_id"], *data["future_ids"]]:
            require(client.get(f"/api/v1/daily/content/{content_id}"), 404)
        require(client.post("/api/v1/learn/session", json={"content_id": data["hidden_id"]}), 404)
        require(client.post("/api/v1/quiz/submit", json={
            "answers": [{"question_id": data["secret_id"], "question_type": "word_meaning_choice", "answer": "错误"}],
        }), 404)
        for path in (
            "/daily/list", "/daily/search?q=release-secret", "/daily/themes",
            "/quiz/themes", "/quiz/categories", "/favorites?type=word", "/review/due",
        ):
            response = client.get("/api/v1" + path)
            require(response)
            assert "不可见审核草稿" not in response.text and "release-secret-word" not in response.text, path
        for value in dates:
            require(client.get(f"/api/v1/admin/content/day/{value}", headers=HEADERS))
        require(client.post("/api/v1/admin/generate/day/2099-01-02", headers=HEADERS), 503)
    print(json.dumps({
        "mode": "compat", "postgresql": True, "public_gates": True,
        "administrative_writes_blocked": True, "autofill_disabled": True,
        "production_writes": 0, "paid_calls": 0,
    }))


if MODE == "new":
    new_image_smoke()
elif MODE == "compat":
    compatibility_smoke()
else:
    raise RuntimeError("Unknown isolated smoke mode")
