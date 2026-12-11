"""Learning funnel ingestion, idempotency, summary, user journey and cascade cleanup."""
import json
import sys
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.checkin import LearningCheckIn
from app.models.learn_session import LearnSession
from app.models.learning_funnel import LearningFunnelEvent
from app.models.review_log import ReviewLog
from app.models.user import User
from app.models.user_exception import UserExceptionLog
from app.routers import admin, learn
from app.routers.auth import get_current_user
from app.utils import ratelimit
from app.utils.activity import SHANGHAI_TZ

ADMIN = {"X-API-Key": "change-me-in-production"}
OPENID_A = "sms:13800000001"
OPENID_B = "sms:13800000002"
NOW = datetime(2026, 12, 9, 4, 0, tzinfo=timezone.utc)  # 12:00 Shanghai


class LearningFunnelTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool,
        )
        self.SessionLocal = sessionmaker(bind=self.engine, expire_on_commit=False, autoflush=False)
        Base.metadata.create_all(self.engine)
        self.db = self.SessionLocal()
        self.db.add_all([
            User(
                openid=OPENID_A,
                difficulty_preference="intermediate",
                onboarding_completed_at=NOW - timedelta(days=1),
                created_at=(NOW - timedelta(days=1)).replace(tzinfo=None),
            ),
            User(
                openid=OPENID_B,
                difficulty_preference="beginner",
                onboarding_completed_at=NOW - timedelta(hours=3),
                created_at=(NOW - timedelta(hours=3)).replace(tzinfo=None),
            ),
        ])
        self.db.commit()

        app = FastAPI()
        app.include_router(learn.router, prefix="/api/v1/learn")
        app.include_router(admin.router, prefix="/api/v1/admin")

        def database():
            with self.SessionLocal() as db:
                yield db

        self.current_openid = OPENID_A

        def user(db=Depends(get_db)):
            return db.get(User, self.current_openid)

        app.dependency_overrides[get_db] = database
        app.dependency_overrides[get_current_user] = user
        self.client = TestClient(app)
        ratelimit._buckets.clear()

    def tearDown(self):
        self.client.close()
        self.db.close()
        self.engine.dispose()

    def test_ingest_idempotent_and_metadata_filtering(self):
        eid = str(uuid4())
        long_str = "x" * 60
        payload = {
            "events": [
                {
                    "event_id": eid,
                    "event": "lesson_started",
                    "occurred_at_ms": int(NOW.timestamp() * 1000),
                    "attempt_key": "12:phrase:2026-12-09",
                    "content_id": 12,
                    "learn_type": "phrase",
                    "phase": "exposure",
                    "item_index": 0,
                    "item_total": 10,
                    "metadata": {
                        "mode": "today",
                        "resumed": False,
                        "difficulty": long_str,
                        "secret_extra": "must_be_dropped",
                    },
                },
            ],
        }
        r1 = self.client.post("/api/v1/learn/funnel-events", json=payload)
        self.assertEqual(r1.status_code, 202, r1.text)
        self.assertEqual(r1.json()["accepted"], 1)

        r2 = self.client.post("/api/v1/learn/funnel-events", json=payload)
        self.assertEqual(r2.status_code, 202)
        self.assertEqual(r2.json()["accepted"], 0)

        rows = self.db.query(LearningFunnelEvent).all()
        self.assertEqual(len(rows), 1)
        meta = json.loads(rows[0].metadata_json)
        self.assertEqual(meta["mode"], "today")
        self.assertFalse(meta["resumed"])
        self.assertEqual(len(meta["difficulty"]), 40)
        self.assertNotIn("secret_extra", meta)

    def test_rejects_unknown_event_and_out_of_range_index(self):
        bad_ev = self.client.post("/api/v1/learn/funnel-events", json={
            "events": [{"event_id": str(uuid4()), "event": "unknown_event"}],
        })
        self.assertEqual(bad_ev.status_code, 422)

        bad_idx = self.client.post("/api/v1/learn/funnel-events", json={
            "events": [{"event_id": str(uuid4()), "event": "phase_entered", "item_index": 501}],
        })
        self.assertEqual(bad_idx.status_code, 422)

    def test_out_of_window_timestamp_clamped_and_business_date_computed(self):
        # 2026-12-09 02:30 Shanghai belongs to 2026-12-08 business date
        early_morning = datetime(2026, 12, 9, 2, 30, tzinfo=SHANGHAI_TZ).astimezone(timezone.utc)
        very_old = datetime(2020, 1, 1, tzinfo=timezone.utc)
        with patch("app.utils.learning_funnel.datetime") as dt_mock:
            dt_mock.now.return_value = NOW
            dt_mock.fromtimestamp = datetime.fromtimestamp
            resp = self.client.post("/api/v1/learn/funnel-events", json={
                "events": [
                    {
                        "event_id": "ev-early",
                        "event": "home_viewed",
                        "occurred_at_ms": int(early_morning.timestamp() * 1000),
                    },
                    {
                        "event_id": "ev-old",
                        "event": "home_viewed",
                        "occurred_at_ms": int(very_old.timestamp() * 1000),
                    },
                ],
            })
        self.assertEqual(resp.status_code, 202, resp.text)
        rows = {r.event_id: r for r in self.db.query(LearningFunnelEvent).all()}
        self.assertEqual(rows["ev-early"].business_date, date(2026, 12, 8))
        self.assertEqual(rows["ev-old"].business_date, date(2026, 12, 9))

    def test_admin_summary_journey_and_user_delete_cascade(self):
        yesterday_utc = NOW - timedelta(days=1)
        yesterday_biz = date(2026, 12, 8)
        today_biz = date(2026, 12, 9)

        # User A: completed phrase yesterday + checked in + returned today
        self.db.add_all([
            LearningFunnelEvent(
                event_id="a-home",
                openid=OPENID_A,
                event="home_viewed",
                business_date=yesterday_biz,
                occurred_at=yesterday_utc.replace(tzinfo=None),
            ),
            LearningFunnelEvent(
                event_id="a-start",
                openid=OPENID_A,
                event="lesson_started",
                business_date=yesterday_biz,
                occurred_at=(yesterday_utc + timedelta(minutes=1)).replace(tzinfo=None),
                content_id=10,
                learn_type="phrase",
                phase="exposure",
                item_index=0,
                item_total=10,
                metadata_json='{"mode":"today"}',
            ),
            LearningFunnelEvent(
                event_id="a-quiz",
                openid=OPENID_A,
                event="phase_entered",
                business_date=yesterday_biz,
                occurred_at=(yesterday_utc + timedelta(minutes=2)).replace(tzinfo=None),
                content_id=10,
                learn_type="phrase",
                phase="quiz",
                item_index=0,
                item_total=20,
            ),
            LearningFunnelEvent(
                event_id="a-recall",
                openid=OPENID_A,
                event="phase_entered",
                business_date=yesterday_biz,
                occurred_at=(yesterday_utc + timedelta(minutes=4)).replace(tzinfo=None),
                content_id=10,
                learn_type="phrase",
                phase="recall",
                item_index=0,
                item_total=10,
            ),
            LearningFunnelEvent(
                event_id="a-done",
                openid=OPENID_A,
                event="lesson_completed",
                business_date=yesterday_biz,
                occurred_at=(yesterday_utc + timedelta(minutes=6)).replace(tzinfo=None),
                content_id=10,
                learn_type="phrase",
                phase="report",
                item_total=10,
            ),
            LearnSession(
                openid=OPENID_A,
                content_id=10,
                learn_type="phrase",
                total_items=10,
                first_pass_correct=9,
                retry_correct=1,
                duration_seconds=300,
                created_at=(yesterday_utc + timedelta(minutes=6)).replace(tzinfo=None),
            ),
            LearningCheckIn(
                openid=OPENID_A,
                local_date=yesterday_biz,
                streak_day=1,
                reward_seconds=300,
            ),
            LearnSession(
                openid=OPENID_A,
                content_id=11,
                learn_type="phrase",
                total_items=10,
                first_pass_correct=10,
                retry_correct=0,
                duration_seconds=250,
                created_at=NOW.replace(tzinfo=None),
            ),
        ])

        # User B: dropped off in quiz retry queue today + audio error
        self.db.add_all([
            LearningFunnelEvent(
                event_id="b-home",
                openid=OPENID_B,
                event="home_viewed",
                business_date=today_biz,
                occurred_at=(NOW - timedelta(minutes=20)).replace(tzinfo=None),
            ),
            LearningFunnelEvent(
                event_id="b-start",
                openid=OPENID_B,
                event="lesson_started",
                business_date=today_biz,
                occurred_at=(NOW - timedelta(minutes=18)).replace(tzinfo=None),
                content_id=11,
                learn_type="phrase",
                phase="exposure",
                item_index=0,
                item_total=10,
                metadata_json='{"mode":"today"}',
            ),
            LearningFunnelEvent(
                event_id="b-exit",
                openid=OPENID_B,
                event="lesson_exited",
                business_date=today_biz,
                occurred_at=(NOW - timedelta(minutes=12)).replace(tzinfo=None),
                content_id=11,
                learn_type="phrase",
                phase="quiz",
                item_index=21,
                item_total=23,
                metadata_json='{"elapsed_sec":360}',
            ),
            UserExceptionLog(
                event_id="b-exc-1",
                occurred_at=(NOW - timedelta(minutes=15)).replace(tzinfo=None),
                received_at=NOW.replace(tzinfo=None),
                user_id=OPENID_B,
                authenticated=True,
                account_type="sms",
                account_label="sms:138****0002",
                source="browser",
                module="audio",
                kind="system",
                severity="warning",
                error_code="browser.audio.playback_failed",
                reason="浏览器音频播放失败",
                metadata_json='{"stage":"ios_sfx_decode"}',
            ),
        ])
        self.db.commit()

        with patch("app.utils.learning_funnel.shanghai_today", return_value=today_biz):
            summary_resp = self.client.get("/api/v1/admin/funnel/summary", params={"days": 7}, headers=ADMIN)
        self.assertEqual(summary_resp.status_code, 200, summary_resp.text)
        summary = summary_resp.json()
        self.assertEqual(summary["tracking_since"], "2026-12-08")
        cohort_map = {s["key"]: s["count"] for s in summary["cohort_steps"]}
        self.assertEqual(cohort_map["registered"], 2)
        self.assertEqual(cohort_map["onboarded"], 2)
        self.assertEqual(cohort_map["home_viewed"], 2)
        self.assertEqual(cohort_map["lesson_started"], 2)
        self.assertEqual(cohort_map["entered_quiz"], 2)
        self.assertEqual(cohort_map["entered_recall"], 1)
        self.assertEqual(cohort_map["lesson_completed"], 1)
        self.assertEqual(cohort_map["checked_in"], 1)
        self.assertEqual(cohort_map["d1_retained"], 1)

        self.assertEqual(summary["dropoffs"], [{
            "learn_type": "phrase",
            "phase": "quiz",
            "position": "重试",
            "users": 1,
        }])

        journey_b = self.client.get(f"/api/v1/admin/users/{OPENID_B}/learning-journey", headers=ADMIN)
        self.assertEqual(journey_b.status_code, 200, journey_b.text)
        jb = journey_b.json()
        self.assertIsNotNone(jb["last_stop"])
        self.assertEqual(jb["last_stop"]["phase"], "quiz")
        self.assertEqual(jb["last_stop"]["item_index"], 21)
        self.assertEqual(len(jb["problems"]), 1)
        self.assertEqual(jb["problems"][0]["stage"], "ios_sfx_decode")
        self.assertEqual(jb["timeline"][0]["event"], "lesson_exited")

        journey_a = self.client.get(f"/api/v1/admin/users/{OPENID_A}/learning-journey", headers=ADMIN)
        self.assertEqual(journey_a.status_code, 200)
        self.assertIsNone(journey_a.json()["last_stop"])
        self.assertEqual(journey_a.json()["checkins"], 1)
        self.assertEqual(journey_a.json()["lessons_completed"], 2)

        # User deletion cleans up learning_funnel_events without FK violation
        del_resp = self.client.delete(f"/api/v1/admin/users/{OPENID_B}", headers=ADMIN)
        self.assertEqual(del_resp.status_code, 200, del_resp.text)
        self.assertEqual(self.db.query(LearningFunnelEvent).filter_by(openid=OPENID_B).count(), 0)

    def test_learning_journey_includes_grouped_review_logs_and_review_only_user(self):
        yesterday = NOW - timedelta(days=1)
        round2_start = NOW + timedelta(hours=2)
        round2_end = round2_start + timedelta(minutes=4)
        user_b_review_at = NOW + timedelta(minutes=30)

        self.db.add_all([
            # User A round 1 (yesterday): 1 phrase passed + 1 word failed
            ReviewLog(openid=OPENID_A, item_type="phrase", item_id=1, mastery=4, reviewed_at=yesterday.replace(tzinfo=None)),
            ReviewLog(openid=OPENID_A, item_type="word", item_id=1, mastery=0, reviewed_at=(yesterday + timedelta(minutes=3)).replace(tzinfo=None)),
            # User A round 2 (today, 2h+ later): word:2 failed then corrected (deduped to passed), plus phrase:2
            ReviewLog(openid=OPENID_A, item_type="word", item_id=2, mastery=0, reviewed_at=round2_start.replace(tzinfo=None)),
            ReviewLog(openid=OPENID_A, item_type="word", item_id=2, mastery=4, reviewed_at=(round2_start + timedelta(minutes=2)).replace(tzinfo=None)),
            ReviewLog(openid=OPENID_A, item_type="phrase", item_id=2, mastery=4, reviewed_at=round2_end.replace(tzinfo=None)),
            # User B: ONLY ReviewLog rows, no funnel events or learn sessions
            ReviewLog(openid=OPENID_B, item_type="word", item_id=5, mastery=0, reviewed_at=user_b_review_at.replace(tzinfo=None)),
        ])
        self.db.commit()

        journey_a = self.client.get(f"/api/v1/admin/users/{OPENID_A}/learning-journey", headers=ADMIN)
        self.assertEqual(journey_a.status_code, 200, journey_a.text)
        ja = journey_a.json()
        self.assertEqual(ja["review_sessions"], 2)
        self.assertEqual(ja["reviewed_items"], 5)
        self.assertEqual(ja["last_active_at"], round2_end.isoformat())
        reviews_a = [item for item in ja["timeline"] if item["kind"] == "review"]
        self.assertEqual(len(reviews_a), 2)
        self.assertEqual(reviews_a[0]["event"], "review_completed")
        self.assertEqual(reviews_a[0]["fields"], {
            "total_items": 2,
            "phrase_count": 1,
            "word_count": 1,
            "passed_count": 2,
            "failed_count": 0,
            "duration_seconds": 240,
        })
        self.assertEqual(reviews_a[1]["fields"], {
            "total_items": 2,
            "phrase_count": 1,
            "word_count": 1,
            "passed_count": 1,
            "failed_count": 1,
            "duration_seconds": 180,
        })

        journey_b = self.client.get(f"/api/v1/admin/users/{OPENID_B}/learning-journey", headers=ADMIN)
        self.assertEqual(journey_b.status_code, 200, journey_b.text)
        jb = journey_b.json()
        self.assertEqual(jb["review_sessions"], 1)
        self.assertEqual(jb["reviewed_items"], 1)
        self.assertEqual(jb["last_active_at"], user_b_review_at.isoformat())
        self.assertEqual(len(jb["timeline"]), 1)
        self.assertEqual(jb["timeline"][0]["kind"], "review")
        self.assertEqual(jb["timeline"][0]["event"], "review_completed")
        self.assertEqual(jb["timeline"][0]["fields"], {
            "total_items": 1,
            "phrase_count": 0,
            "word_count": 1,
            "passed_count": 0,
            "failed_count": 1,
            "duration_seconds": 0,
        })


if __name__ == "__main__":
    unittest.main()
