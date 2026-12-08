"""Cross-device learning draft persistence and sync tests."""
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.config import get_settings
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.learn_session import LearnSessionDraft
from app.models.memory import MemoryPolicy
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.routers import admin, daily, learn
from app.routers.auth import get_current_user

SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")
_now_sh = datetime.now(SHANGHAI_TZ)
_open_sh = _now_sh if 9 <= _now_sh.hour < 23 else _now_sh.replace(hour=10, minute=0, second=0, microsecond=0)
NOW = _open_sh.astimezone(timezone.utc)
DAY = _open_sh.date()
OPENID = "draft-user"


class Clock(datetime):
    value = NOW

    @classmethod
    def now(cls, tz=None):
        return cls.value.astimezone(tz) if tz else cls.value.replace(tzinfo=None)


class LearnDraftSyncTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
        self.SessionLocal = sessionmaker(bind=self.engine, expire_on_commit=False, autoflush=False)
        Base.metadata.create_all(self.engine)
        with self.SessionLocal() as db:
            db.add_all([
                User(openid=OPENID),
                MemoryPolicy(id=1, mode="disabled"),
                DailyContent(
                    id=1,
                    date=DAY,
                    theme_zh="点餐",
                    theme_en="Ordering",
                    category="daily",
                    category_zh="日常",
                    status="published",
                ),
                Phrase(id=1, content_id=1, phrase="table for two", meaning="两位桌", explanation="点餐常用"),
                Word(id=1, content_id=1, word="menu", meaning="菜单"),
            ])
            db.commit()

        app = FastAPI()
        app.include_router(daily.router, prefix="/api/v1/daily")
        app.include_router(learn.router, prefix="/api/v1/learn")
        app.include_router(admin.router, prefix="/api/v1/admin")

        def override_db():
            with self.SessionLocal() as db:
                yield db

        def override_user(db=Depends(get_db)):
            return db.get(User, OPENID)

        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[get_current_user] = override_user
        app.dependency_overrides[daily.get_optional_user] = override_user
        self.client = TestClient(app)
        Clock.value = NOW
        self.patches = [
            patch("app.routers.daily.datetime", Clock),
            patch("app.routers.learn.datetime", Clock),
            patch("app.utils.publication.datetime", Clock),
            patch("app.routers.learn._learn_distractors", AsyncMock(return_value=["错误一", "错误二", "错误三"])),
        ]
        for item in self.patches:
            item.start()

    def tearDown(self):
        for item in reversed(self.patches):
            item.stop()
        self.client.close()
        self.engine.dispose()

    def test_draft_roundtrip_monotonic_guard_today_signal_and_completion_cleanup(self):
        saved_at_1 = int(NOW.timestamp() * 1000)
        draft_v1 = {
            "version": 1,
            "contentId": 1,
            "type": "word",
            "phase": "quiz",
            "idx": 0,
            "phaseResults": {"1": {"exposure": True}},
            "memoryDraft": {
                "content_id": 1,
                "mode": "word",
                "current_stage": 2,
                "answers": {"w1": "correct"},
            },
            "savedAt": saved_at_1,
        }

        put_res = self.client.put("/api/v1/learn/draft", json={
            "content_id": 1,
            "learn_type": "word",
            "phase": "quiz",
            "saved_at_ms": saved_at_1,
            "draft": draft_v1,
        })
        self.assertEqual(put_res.status_code, 200, put_res.text)
        self.assertEqual(put_res.json()["saved_at_ms"], saved_at_1)

        # Older client timestamp must NOT overwrite newer server draft
        stale_res = self.client.put("/api/v1/learn/draft", json={
            "content_id": 1,
            "learn_type": "word",
            "phase": "exposure",
            "saved_at_ms": saved_at_1 - 5000,
            "draft": {"phase": "exposure", "idx": 0},
        })
        self.assertEqual(stale_res.status_code, 200, stale_res.text)
        self.assertEqual(stale_res.json()["saved_at_ms"], saved_at_1)

        get_res = self.client.get("/api/v1/learn/draft", params={"content_id": 1, "learn_type": "word"})
        self.assertEqual(get_res.status_code, 200, get_res.text)
        get_body = get_res.json()
        self.assertFalse(get_body["already_completed"])
        self.assertEqual(get_body["saved_at_ms"], saved_at_1)
        self.assertEqual(get_body["draft"]["phase"], "quiz")
        self.assertEqual(get_body["draft"]["memoryDraft"]["current_stage"], 2)

        # GET /daily/today exposes active_draft_type & active_draft_updated_at
        today_res = self.client.get("/api/v1/daily/today")
        self.assertEqual(today_res.status_code, 200, today_res.text)
        progress = today_res.json()["progress"]
        self.assertEqual(progress["active_draft_type"], "word")
        self.assertEqual(progress["active_draft_updated_at"], saved_at_1)

        # Completing the word lesson via /learn/report clears the draft & sets already_completed
        sess = self.client.post("/api/v1/learn/session", json={"content_id": 1, "learn_type": "word"})
        self.assertEqual(sess.status_code, 200, sess.text)
        prog = self.client.post("/api/v1/learn/progress", json={
            "content_id": 1,
            "learn_type": "word",
            "items": [{"item_type": "word", "item_id": 1, "mastery": 4}],
        })
        self.assertEqual(prog.status_code, 200, prog.text)
        rep = self.client.post("/api/v1/learn/report", json={
            "content_id": 1,
            "learn_type": "word",
            "total_items": 1,
            "first_pass_correct": 1,
            "retry_correct": 0,
            "duration_seconds": 30,
            "mastery_distribution": {"solid": 1},
        })
        self.assertEqual(rep.status_code, 200, rep.text)

        after_complete = self.client.get("/api/v1/learn/draft", params={"content_id": 1, "learn_type": "word"})
        self.assertEqual(after_complete.status_code, 200, after_complete.text)
        self.assertIsNone(after_complete.json()["draft"])
        self.assertTrue(after_complete.json()["already_completed"])

        today_after = self.client.get("/api/v1/daily/today")
        self.assertEqual(today_after.status_code, 200, today_after.text)
        self.assertNotIn("active_draft_type", today_after.json()["progress"])
        self.assertNotIn("active_draft_updated_at", today_after.json()["progress"])

    def test_delete_draft_and_admin_user_delete_cascade(self):
        saved_at = int(NOW.timestamp() * 1000)
        self.client.put("/api/v1/learn/draft", json={
            "content_id": 1,
            "learn_type": "phrase",
            "phase": "exposure",
            "saved_at_ms": saved_at,
            "draft": {"phase": "exposure", "idx": 1},
        })
        del_draft = self.client.delete("/api/v1/learn/draft", params={"content_id": 1, "learn_type": "phrase"})
        self.assertEqual(del_draft.status_code, 200, del_draft.text)
        empty = self.client.get("/api/v1/learn/draft", params={"content_id": 1, "learn_type": "phrase"})
        self.assertIsNone(empty.json()["draft"])

        # Re-insert draft then delete user via admin API to verify child cleanup
        self.client.put("/api/v1/learn/draft", json={
            "content_id": 1,
            "learn_type": "phrase",
            "phase": "recall",
            "saved_at_ms": saved_at + 1000,
            "draft": {"phase": "recall", "idx": 2},
        })
        del_user = self.client.delete(
            f"/api/v1/admin/users/{OPENID}",
            headers={"X-API-Key": get_settings().ADMIN_API_KEY},
        )
        self.assertEqual(del_user.status_code, 200, del_user.text)
        with self.SessionLocal() as db:
            self.assertEqual(db.query(LearnSessionDraft).filter_by(openid=OPENID).count(), 0)


if __name__ == "__main__":
    unittest.main()
