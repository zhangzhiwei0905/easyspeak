"""Tests for batch content revision review endpoint and list metadata."""
from datetime import date
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.models import (  # noqa: F401
    AppSetting, ContentRevision, DailyContent, DistractorCache,
    GenerationJob, Phrase, Word,
)
from app.routers import admin
from app.schemas.daily import ContentImport
from app.utils.publication import stage_content


def _sample_import(target: date, theme_zh: str) -> ContentImport:
    return ContentImport.model_validate({
        "date": str(target),
        "theme_zh": theme_zh,
        "theme_en": f"Theme {target}",
        "category": "life",
        "category_zh": "生活场景",
        "introduction": "Intro",
        "practice_tips": "Tips",
        "phrases": [
            {
                "phrase": "grab a coffee",
                "meaning": "买杯咖啡",
                "explanation": "Casual way to say get coffee.",
                "examples": [{"en": "Let's grab a coffee.", "cn": "我们去买杯咖啡吧。"}],
                "source": "日常对话",
            },
        ],
        "words": [
            {
                "word": "barista",
                "phonetic": "/bəˈriːstə/",
                "part_of_speech": "n.",
                "meaning": "咖啡师",
                "example": "The barista made a latte.",
                "example_cn": "咖啡师做了一杯拿铁。",
                "usage_note": "Common cafe word",
                "context_meanings": [],
            },
            {
                "word": "roast",
                "phonetic": "/roʊst/",
                "part_of_speech": "n.",
                "meaning": "烘焙度",
                "example": "I prefer a medium roast.",
                "example_cn": "我喜欢中度烘焙。",
                "usage_note": "Coffee term",
                "context_meanings": [],
            },
        ],
    })


class BatchRevisionReviewTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=self.engine)
        self.Session = sessionmaker(bind=self.engine)
        self.app = FastAPI()
        self.app.include_router(admin.router, prefix="/api/v1/admin")

        def override_db():
            db = self.Session()
            try:
                yield db
            finally:
                db.close()

        self.app.dependency_overrides[get_db] = override_db
        self.app.dependency_overrides[admin.verify_admin] = lambda: "admin"
        self.client = TestClient(self.app)

    def tearDown(self):
        self.engine.dispose()

    def _stage(self, target: date, theme: str) -> str:
        with self.Session() as db:
            rev = stage_content(db, _sample_import(target, theme))
            return rev.id

    def test_revision_list_includes_counts_and_batch_publish_handles_partial_failure(self):
        rev1 = self._stage(date(2099, 12, 1), "咖啡点单")
        rev2 = self._stage(date(2099, 12, 2), "超市结账")

        listed = self.client.get("/api/v1/admin/content/revisions?status=pending")
        self.assertEqual(listed.status_code, 200)
        items = listed.json()["items"]
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["phrase_count"], 1)
        self.assertEqual(items[0]["word_count"], 2)
        self.assertEqual(items[0]["category_zh"], "生活场景")
        self.assertEqual(items[0]["theme_en"], "Theme 2099-12-01")

        with patch.object(admin, "_try_prewarm_published") as prewarm:
            res = self.client.post(
                "/api/v1/admin/content/revisions/batch-review",
                json={"ids": [rev1, rev2, "missing-id"], "action": "publish"},
            )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["updated_count"], 2)
        self.assertEqual(body["failed_count"], 1)
        self.assertEqual(body["failed"][0]["id"], "missing-id")
        self.assertEqual(body["failed"][0]["status_code"], 404)
        self.assertEqual(prewarm.call_count, 2)

        with self.Session() as db:
            statuses = {r.id: r.status for r in db.query(ContentRevision).all()}
        self.assertEqual(statuses, {rev1: "approved", rev2: "approved"})

    def test_batch_reject_requires_reason_and_updates_all_selected(self):
        rev1 = self._stage(date(2099, 12, 3), "机场问路")
        rev2 = self._stage(date(2099, 12, 4), "酒店退房")

        missing_reason = self.client.post(
            "/api/v1/admin/content/revisions/batch-review",
            json={"ids": [rev1, rev2], "action": "reject", "reason": "   "},
        )
        self.assertEqual(missing_reason.status_code, 422)

        rejected = self.client.post(
            "/api/v1/admin/content/revisions/batch-review",
            json={"ids": [rev1, rev2], "action": "reject", "reason": "主题重复，重新生成"},
        )
        self.assertEqual(rejected.status_code, 200)
        self.assertEqual(rejected.json()["updated_count"], 2)
        self.assertEqual(rejected.json()["failed_count"], 0)

        with self.Session() as db:
            rows = {r.id: (r.status, r.rejection_reason) for r in db.query(ContentRevision).all()}
        self.assertEqual(rows[rev1], ("rejected", "主题重复，重新生成"))
        self.assertEqual(rows[rev2], ("rejected", "主题重复，重新生成"))


if __name__ == "__main__":
    unittest.main()
