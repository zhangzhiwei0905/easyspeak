"""Tests for GET /admin/users/analytics and server-side filtering/sorting/pagination on GET /admin/users."""
import inspect
import os
import sys
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.app_setting import AppSetting
from app.models.checkin import LearningCheckIn
from app.models.learn_session import LearnSession
from app.models.quota import ConversationSession, UserQuota
from app.models.user import User
from app.routers import admin, app_release
from app.schemas.app_release import AppReleaseConfig, NativePlatformConfig, OtaBundleConfig
from tests.test_admin_content_ai import ADMIN_KEY

SHANGHAI_TZ = timezone(timedelta(hours=8))


def _utc_naive(shanghai_dt: datetime) -> datetime:
    return shanghai_dt.astimezone(timezone.utc).replace(tzinfo=None)


class AdminUsersAnalyticsAndPaginationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(cls.engine)
        cls.SessionLocal = sessionmaker(bind=cls.engine, expire_on_commit=False)

        app = FastAPI()
        app.include_router(admin.router, prefix="/api/v1/admin")

        def override_get_db():
            db = cls.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        cls.client = TestClient(app)

    def setUp(self):
        Base.metadata.drop_all(self.engine)
        Base.metadata.create_all(self.engine)
        self.db = self.SessionLocal()

    def tearDown(self):
        self.db.close()

    def _seed_sample_users(self) -> datetime:
        now_shanghai = datetime(2026, 12, 9, 15, 0, tzinfo=SHANGHAI_TZ)
        now_utc = now_shanghai.astimezone(timezone.utc)

        # u1: Dec 2 cohort, active Dec 3 (D1) and Dec 5 (D3) and Dec 9 (D7) -> 100% D1/D3/D7
        u1 = User(
            openid="sms:13800001111",
            nickname="Alice",
            register_platform="ios",
            last_study_platform="ios",
            study_platforms='["ios","web"]',
            difficulty_preference="advanced",
            survey_version="v1",
            survey_skipped=False,
            learning_scenarios='["work","daily"]',
            reminder_enabled=True,
            reminder_permission="granted",
            client_native_platform="ios",
            client_native_version="1.4.2",
            client_native_build=42,
            client_ota_version="0.28.11",
            created_at=_utc_naive(datetime(2026, 12, 2, 10, 0, tzinfo=SHANGHAI_TZ)),
        )
        # u2: Dec 2 cohort, active only Dec 3 (D1), NOT D3/D7 -> cohort Dec 2 D1=100%, D3=50%, D7=50%
        u2 = User(
            openid="email:bob@example.com",
            email="bob@example.com",
            nickname="Bob",
            register_platform="android",
            last_study_platform="android",
            study_platforms='["android"]',
            difficulty_preference="beginner",
            survey_version="v1",
            survey_skipped=False,
            learning_scenarios='["daily"]',
            reminder_enabled=True,
            reminder_permission="denied",
            client_native_platform="android",
            client_native_version="1.3.0",
            client_native_build=30,
            client_ota_version="0.28.7",
            created_at=_utc_naive(datetime(2026, 12, 2, 14, 0, tzinfo=SHANGHAI_TZ)),
        )
        # u3: Dec 8 cohort (today is Dec 9 -> D1 elapsed, D3/D7 unelapsed -> None)
        u3 = User(
            openid="web_user_3",
            nickname="Charlie",
            register_platform="web",
            last_study_platform="web",
            study_platforms='["web"]',
            difficulty_preference="intermediate",
            survey_version="v1",
            survey_skipped=True,
            reminder_enabled=False,
            client_web_version="0.28.11",
            created_at=_utc_naive(datetime(2026, 12, 8, 9, 0, tzinfo=SHANGHAI_TZ)),
        )
        # u4: Today (Dec 9) new user, uninitialized quota, pending survey, no version reported
        u4 = User(
            openid="sms:13900004444",
            nickname="Diana",
            register_platform=None,
            difficulty_preference=None,
            survey_version=None,
            created_at=_utc_naive(datetime(2026, 12, 9, 11, 0, tzinfo=SHANGHAI_TZ)),
        )
        self.db.add_all([u1, u2, u3, u4])

        cfg = AppReleaseConfig(
            ota=OtaBundleConfig(
                version="0.28.11",
                url="https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.11.zip",
                sha256="a" * 64,
                size_bytes=1024,
                min_native_version="1.4.2",
                min_native_build=42,
                notes="test release",
                mandatory=False,
                published_at=datetime(2026, 12, 9, 1, 0, tzinfo=timezone.utc).isoformat(),
            ),
            android=NativePlatformConfig(
                latest_version="1.4.2",
                latest_build=42,
                min_version="1.4.2",
                min_build=42,
                url="https://easyspeak.amazingzz.xyz/downloads/EasySpeak-latest.apk",
            ),
            ios=NativePlatformConfig(
                latest_version="1.4.2",
                latest_build=42,
                min_version="1.4.2",
                min_build=42,
                url="https://testflight.apple.com/join/Cn6PTJf7",
            ),
        )
        self.db.add(AppSetting(key=app_release.APP_RELEASE_KEY, value=cfg.model_dump_json()))

        # Quotas & conversations
        self.db.add_all([
            UserQuota(openid=u1.openid, balance_seconds=2400, consumed_seconds=600, gifted_seconds=900),
            UserQuota(openid=u2.openid, balance_seconds=0, consumed_seconds=120, gifted_seconds=900),
            UserQuota(openid=u3.openid, balance_seconds=180, consumed_seconds=0, gifted_seconds=900),
            ConversationSession(
                session_id="conv-1", openid=u1.openid, provider="elevenlabs",
                status="settled", started_at=_utc_naive(datetime(2026, 12, 9, 10, 0, tzinfo=SHANGHAI_TZ)),
            ),
        ])

        # Activity dates for cohorts & streaks
        for d in (date(2026, 12, 3), date(2026, 12, 5), date(2026, 12, 8), date(2026, 12, 9)):
            self.db.add(LearnSession(
                openid=u1.openid, learn_type="phrase", total_items=10, duration_seconds=300,
                created_at=_utc_naive(datetime(d.year, d.month, d.day, 12, 0, tzinfo=SHANGHAI_TZ)),
            ))
        self.db.add(LearningCheckIn(
            openid=u1.openid, local_date=date(2026, 12, 9), streak_day=2, reward_seconds=360,
            created_at=_utc_naive(datetime(2026, 12, 9, 12, 10, tzinfo=SHANGHAI_TZ)),
        ))

        self.db.add(LearnSession(
            openid=u2.openid, learn_type="phrase", total_items=5, duration_seconds=150,
            created_at=_utc_naive(datetime(2026, 12, 3, 18, 0, tzinfo=SHANGHAI_TZ)),
        ))
        self.db.add(LearnSession(
            openid=u3.openid, learn_type="phrase", total_items=8, duration_seconds=220,
            created_at=_utc_naive(datetime(2026, 12, 9, 10, 30, tzinfo=SHANGHAI_TZ)),
        ))

        self.db.commit()
        return now_utc

    def test_analytics_endpoint_trends_cohorts_breakdowns_and_o1_queries(self):
        now_utc = self._seed_sample_users()
        self.assertFalse(inspect.iscoroutinefunction(admin.get_users_analytics))

        for days in (7, 14, 30):
            with patch("app.routers.admin._admin_users_now", return_value=now_utc):
                resp = self.client.get(f"/api/v1/admin/users/analytics?days={days}", headers=ADMIN_KEY)
            self.assertEqual(resp.status_code, 200)
            body = resp.json()
            self.assertEqual(body["days"], days)
            self.assertEqual(body["total"], 4)
            self.assertEqual(len(body["dashboard"]["daily_trend"]), days)

        # Verify retention cohorts & breakdown counts
        query_count = 0

        def _count_query(conn, cursor, statement, parameters, context, executemany):
            nonlocal query_count
            query_count += 1

        event.listen(self.engine, "before_cursor_execute", _count_query)
        try:
            with patch("app.routers.admin._admin_users_now", return_value=now_utc):
                resp = self.client.get("/api/v1/admin/users/analytics?days=14", headers=ADMIN_KEY)
        finally:
            event.remove(self.engine, "before_cursor_execute", _count_query)

        self.assertEqual(resp.status_code, 200)
        self.assertLessEqual(query_count, 15, f"Expected O(1) queries, got {query_count}")
        data = resp.json()

        cohorts_by_date = {row["date"]: row for row in data["retention_cohorts"]}
        self.assertEqual(len(cohorts_by_date), 7)

        dec2 = cohorts_by_date["2026-12-02"]
        self.assertEqual(dec2["size"], 2)
        self.assertEqual(dec2["d1_count"], 2)
        self.assertEqual(dec2["d1_rate"], 100)
        self.assertEqual(dec2["d3_count"], 1)
        self.assertEqual(dec2["d3_rate"], 50)
        self.assertEqual(dec2["d7_count"], 1)
        self.assertEqual(dec2["d7_rate"], 50)

        dec8 = cohorts_by_date["2026-12-08"]
        self.assertEqual(dec8["size"], 1)
        self.assertEqual(dec8["d1_count"], 1)
        self.assertEqual(dec8["d1_rate"], 100)
        self.assertIsNone(dec8["d3_rate"])
        self.assertIsNone(dec8["d7_rate"])

        act = data["activity_breakdown"]
        self.assertEqual(act["active_today"] + act["active_7d_only"] + act["dormant"], 4)
        self.assertEqual(act["active_today"], 2)  # u1, u3
        self.assertEqual(act["active_7d_only"], 1)  # u2 studied on Dec 3 (within Dec 3..Dec 9)
        self.assertEqual(act["dormant"], 1)  # u4

        streak = data["streak_breakdown"]
        self.assertEqual(streak["zero"] + streak["one"] + streak["two_to_six"] + streak["seven_plus"], 4)
        self.assertEqual(streak["two_to_six"], 1)  # u1 (Dec 8 & Dec 9)
        self.assertEqual(streak["one"], 1)  # u3 (Dec 9)

        quota = data["quota_buckets"]
        self.assertEqual(quota["uninitialized"], 1)
        self.assertEqual(quota["zero"], 1)
        self.assertEqual(quota["low"], 1)
        self.assertEqual(quota["high"], 1)

    def test_users_server_side_filters_sorting_pagination_and_legacy_mode(self):
        now_utc = self._seed_sample_users()

        # Legacy unpaginated call returns all 4 with dashboard
        with patch("app.routers.admin._admin_users_now", return_value=now_utc):
            legacy = self.client.get("/api/v1/admin/users", headers=ADMIN_KEY)
        self.assertEqual(legacy.status_code, 200)
        legacy_json = legacy.json()
        self.assertEqual(legacy_json["total"], 4)
        self.assertEqual(legacy_json["filtered_total"], 4)
        self.assertEqual(len(legacy_json["items"]), 4)
        self.assertIsNotNone(legacy_json["dashboard"])

        # Paginated call without summary
        with patch("app.routers.admin._admin_users_now", return_value=now_utc):
            p1 = self.client.get(
                "/api/v1/admin/users?page=1&page_size=2&include_summary=false&sort_by=balance_seconds&sort_dir=desc",
                headers=ADMIN_KEY,
            )
            p2 = self.client.get(
                "/api/v1/admin/users?page=2&page_size=2&include_summary=false&sort_by=balance_seconds&sort_dir=desc",
                headers=ADMIN_KEY,
            )
        self.assertEqual(p1.status_code, 200)
        p1_json = p1.json()
        p2_json = p2.json()
        self.assertEqual(p1_json["total"], 4)
        self.assertEqual(p1_json["filtered_total"], 4)
        self.assertEqual(p1_json["pages"], 2)
        self.assertIsNone(p1_json["dashboard"])
        self.assertIsNone(p1_json["survey_summary"])
        self.assertEqual([u["user_id"] for u in p1_json["items"]], ["sms:13800001111", "web_user_3"])
        self.assertEqual(len(p2_json["items"]), 2)

        # Combinable filters + search
        with patch("app.routers.admin._admin_users_now", return_value=now_utc):
            filtered = self.client.get(
                "/api/v1/admin/users?page=1&page_size=20&platform=android&reminder=denied&version=outdated_native&q=bob",
                headers=ADMIN_KEY,
            )
        self.assertEqual(filtered.status_code, 200)
        f_json = filtered.json()
        self.assertEqual(f_json["total"], 4)
        self.assertEqual(f_json["filtered_total"], 1)
        self.assertEqual(f_json["items"][0]["user_id"], "email:bob@example.com")

        # Filter by quota_bucket & survey
        with patch("app.routers.admin._admin_users_now", return_value=now_utc):
            uninit = self.client.get(
                "/api/v1/admin/users?page=1&page_size=20&quota_bucket=uninitialized&survey=pending",
                headers=ADMIN_KEY,
            )
        self.assertEqual(uninit.status_code, 200)
        self.assertEqual(uninit.json()["filtered_total"], 1)
        self.assertEqual(uninit.json()["items"][0]["user_id"], "sms:13900004444")


if __name__ == "__main__":
    unittest.main()
