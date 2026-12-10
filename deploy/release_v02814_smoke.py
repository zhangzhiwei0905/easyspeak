"""Isolated no-network smoke check for v0.28.14 admin content review & date-aggregated library."""

from datetime import date
import json
import os
import socket

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02814-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    OTP_DEV_ALLOW="true",
    OSS_BUCKET="",
)


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.database as app_db
import app.main as app_main
import app.utils.conversation_schema as conv_schema
import app.utils.memory_schema as mem_schema
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.content_revision import ContentRevisionAudit
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.word import Word
from app.schemas.daily import ContentImport
from app.utils.content_audit import compute_payload_hash
from app.utils.publication import stage_content

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.14":
    raise RuntimeError(f"Expected APP_VERSION=0.28.14, got {settings.APP_VERSION}")

smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, autoflush=False)

orig_db_engine, orig_db_sessions = app_db.engine, app_db.SessionLocal
orig_main_engine = app_main.engine
app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine


def override_db():
    with smoke_sessions() as db:
        yield db


app_main.app.dependency_overrides[app_db.get_db] = override_db
ADMIN_HEADERS = {"X-API-Key": "v02814-smoke-admin"}


def _sample_day(target: date, difficulty: str, cefr: str, seed_prefix: str = "expr") -> dict:
    return {
        "date": target.isoformat(),
        "theme_zh": "机场安检",
        "theme_en": "Airport Security",
        "category": "travel",
        "category_zh": "旅行出行",
        "difficulty": difficulty,
        "cefr_level": cefr,
        "introduction": "围绕机场安检与海关申报练习核心口语表达。",
        "practice_tips": "结合登机安检对话节奏跟读。",
        "phrases": [
            {
                "phrase": f"{seed_prefix} {difficulty} {i}",
                "meaning": f"机场表达 {i}",
                "explanation": "机场出入境常用表达。",
                "examples": [{"en": f"Please use {seed_prefix} {difficulty} {i}.", "cn": "请使用该机场表达。"}],
                "source": "场景编写",
            }
            for i in range(10)
        ],
        "words": [
            {
                "word": f"luggage_{difficulty}_{i}",
                "phonetic": "/ˈlʌɡɪdʒ/",
                "part_of_speech": "n.",
                "meaning": "行李",
                "example": f"Place luggage_{difficulty}_{i} here.",
                "example_cn": "请把行李放在这里。",
                "usage_note": "不可数名词",
                "context_meanings": [{"context": "机场值机", "meaning": "随身与托运行李"}],
            }
            for i in range(10)
        ],
    }


try:
    with TestClient(app_main.app) as client:
        resp = client.get("/api/v1/health")
        if resp.status_code != 200 or resp.json() != {"status": "ok", "version": "0.28.14"}:
            raise RuntimeError(f"Unexpected health response: {resp.status_code} {resp.text}")

        d1 = date(2099, 12, 27)
        with smoke_sessions() as db:
            rev_beg = stage_content(db, ContentImport.model_validate(_sample_day(d1, "beginner", "A1-A2")))
            rev_int = stage_content(db, ContentImport.model_validate(_sample_day(d1, "intermediate", "B1-B2")))
            rev_adv = stage_content(db, ContentImport.model_validate(_sample_day(d1, "advanced", "C1-C2")))
            rev_adv_id = rev_adv.id
            for idx, (rev, verdict, score, post_score) in enumerate([
                (rev_beg, "pass", 90, None),
                (rev_int, "revised", 75, 92),
                (rev_adv, "pass", 93, None),
            ]):
                h = compute_payload_hash(json.loads(rev.payload_json))
                db.add(ContentRevisionAudit(
                    id=f"smoke-audit-{idx}",
                    revision_id=rev.id,
                    auditor_model="smoke-auditor",
                    generator_model="smoke-generator",
                    verdict=verdict,
                    overall_score=score,
                    post_revision_score=post_score,
                    dimension_scores_json=json.dumps({
                        "topic_relevance": 90,
                        "difficulty_fit": 90,
                        "authenticity": 90,
                        "quiz_readiness": 90,
                        "accuracy": 90,
                    }),
                    summary="smoke audit summary",
                    cross_tier_note="clear progression",
                    replaced_phrase_count=1 if verdict == "revised" else 0,
                    replaced_word_count=0,
                    report_json=json.dumps({"phrase_reviews": [], "word_reviews": []}),
                    payload_before_json=None,
                    payload_hash_before=h,
                    payload_hash_after=h,
                ))
            db.commit()

        pub = client.post(f"/api/v1/admin/content/revisions/{rev_adv_id}/publish", headers=ADMIN_HEADERS)
        if pub.status_code != 200:
            raise RuntimeError(f"Publish advanced failed: {pub.status_code} {pub.text}")

        listed = client.get(
            "/api/v1/admin/content/revisions?page=1&limit=60&status=pending&audit_state=passed",
            headers=ADMIN_HEADERS,
        )
        if listed.status_code != 200:
            raise RuntimeError(f"List revisions failed: {listed.status_code} {listed.text}")
        body = listed.json()
        items = body.get("items") or []
        if len(items) != 2:
            raise RuntimeError(f"Expected 2 pending+passed revisions, got {len(items)}")
        summary = (body.get("day_summaries") or {}).get(d1.isoformat()) or {}
        if (
            summary.get("generated_count") != 3
            or summary.get("audited_count") != 3
            or summary.get("ai_pass_count") != 3
            or summary.get("pending_count") != 2
            or summary.get("approved_count") != 1
        ):
            raise RuntimeError(f"Unexpected day_summaries payload: {summary}")

        d2 = date(2099, 12, 26)
        with smoke_sessions() as db:
            for diff, cefr, phrase_txt in [
                ("beginner", "A1-A2", "show your passport"),
                ("intermediate", "B1-B2", "declare at customs"),
                ("advanced", "C1-C2", "expedite screening"),
            ]:
                dc = DailyContent(
                    date=d2,
                    difficulty=diff,
                    cefr_level=cefr,
                    theme_zh="机场安检",
                    theme_en="Airport Security",
                    category="travel",
                    category_zh="旅行出行",
                    introduction="机场通关实用表达。",
                    status="published",
                )
                db.add(dc)
                db.flush()
                db.add(Phrase(content_id=dc.id, phrase=phrase_txt, meaning="通关表达", explanation="说明", sort_order=0))
                db.add(Word(content_id=dc.id, word=f"term_{diff}", part_of_speech="n.", meaning="术语", sort_order=0))
            db.commit()

        lib_all = client.get("/api/v1/admin/content/library/days?size=10", headers=ADMIN_HEADERS)
        if lib_all.status_code != 200:
            raise RuntimeError(f"Library days failed: {lib_all.status_code} {lib_all.text}")
        lib_data = lib_all.json()
        if lib_data.get("total") != 1 or len(lib_data.get("items") or []) != 1:
            raise RuntimeError(f"Unexpected library days count: {lib_data}")
        day_card = lib_data["items"][0]
        if day_card.get("tier_count") != 3 or not day_card["tiers"][0].get("phrases_preview") or not day_card["tiers"][0].get("words_preview"):
            raise RuntimeError(f"Unexpected library day card: {day_card}")

        lib_search = client.get("/api/v1/admin/content/library/days?q=expedite%20screening", headers=ADMIN_HEADERS)
        if lib_search.status_code != 200:
            raise RuntimeError(f"Library days search failed: {lib_search.status_code} {lib_search.text}")
        search_tiers = {t["difficulty"]: t["matched"] for t in lib_search.json()["items"][0]["tiers"]}
        if search_tiers != {"beginner": False, "intermediate": False, "advanced": True}:
            raise RuntimeError(f"Unexpected search match flags: {search_tiers}")
finally:
    app_main.app.dependency_overrides.clear()
    app_db.engine, app_db.SessionLocal = orig_db_engine, orig_db_sessions
    app_main.engine = orig_main_engine
    smoke_engine.dispose()

print(json.dumps({
    "status": "ok",
    "version": settings.APP_VERSION,
    "health": {"status": "ok", "version": "0.28.14"},
    "revision_day_summary_verified": True,
    "library_days_verified": True,
}, ensure_ascii=False))
