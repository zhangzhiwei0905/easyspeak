"""Tests for user difficulty preferences & 3-tier daily content routing/admin display."""
import os
import sys
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Optional
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers import admin, auth, daily, review, user
from app.routers.auth import create_token
from app.schemas.daily import ContentImport
from app.utils import content_gen, image_gen
from app.utils.learning_progress import today_learning_completed
from app.utils.publication import revision_out, stage_content
from tests.test_admin_content_ai import ADMIN_KEY, make_day_payload


class DifficultyContentTest(unittest.TestCase):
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
        app.include_router(user.router, prefix="/api/v1/user")
        app.include_router(daily.router, prefix="/api/v1/daily")
        app.include_router(review.router, prefix="/api/v1/review")
        app.include_router(admin.router, prefix="/api/v1/admin")
        app.include_router(auth.router, prefix="/api/v1/auth")

        def override_get_db():
            db = cls.TestingSession()
            try:
                yield db
            finally:
                db.close()

        cls.TestingSession = cls.SessionLocal
        app.dependency_overrides[get_db] = override_get_db
        cls.client = TestClient(app)

    def setUp(self):
        Base.metadata.drop_all(self.engine)
        Base.metadata.create_all(self.engine)
        self.db = self.SessionLocal()

    def tearDown(self):
        self.db.close()

    def _create_user(self, openid: str = "u-pref", difficulty: str = "intermediate") -> tuple[User, dict]:
        row = User(openid=openid, difficulty_preference=difficulty)
        self.db.add(row)
        self.db.commit()
        return row, {"Authorization": f"Bearer {create_token(openid)}"}

    def _seed_day(
        self,
        day: date,
        difficulty: str,
        *,
        cefr: str,
        theme_zh: str = "咖啡点单",
        theme_en: str = "Ordering Coffee",
        image_path: Optional[str] = None,
        status: str = "published",
    ) -> DailyContent:
        dc = DailyContent(
            date=day,
            difficulty=difficulty,
            cefr_level=cefr,
            theme_zh=theme_zh,
            theme_en=theme_en,
            category="daily",
            category_zh="日常生活",
            introduction="导语",
            status=status,
            image_path=image_path,
        )
        self.db.add(dc)
        self.db.flush()
        self.db.add(Phrase(
            content_id=dc.id,
            phrase=f"phrase for {difficulty}",
            meaning="短语释义",
            explanation="解释",
            sort_order=1,
        ))
        self.db.add(Word(
            content_id=dc.id,
            word=f"word_{difficulty}",
            phonetic="/test/",
            meaning="单词释义",
            sort_order=1,
        ))
        self.db.commit()
        return dc

    def test_unique_date_difficulty_constraint(self):
        today = date(2026, 12, 1)
        for diff, cefr in (("beginner", "A1-A2"), ("intermediate", "B1-B2"), ("advanced", "C1-C2")):
            self._seed_day(today, diff, cefr=cefr)
        self.assertEqual(self.db.query(DailyContent).filter_by(date=today).count(), 3)

        self.db.add(DailyContent(
            date=today, difficulty="beginner", cefr_level="A1-A2",
            theme_zh="重复", theme_en="Dup", category="daily", category_zh="日常",
        ))
        with self.assertRaises(IntegrityError):
            self.db.commit()
        self.db.rollback()

    def test_same_day_theme_and_cover_shared_across_tiers(self):
        today = date(2026, 12, 2)
        inter = self._seed_day(today, "intermediate", cefr="B1-B2", theme_zh="共享主题", theme_en="Shared Theme", image_path="shared-cover.png")
        beg = self._seed_day(today, "beginner", cefr="A1-A2", theme_zh="共享主题", theme_en="Shared Theme", image_path=None)

        prompt, meta = content_gen.build_prompt(self.db, today, difficulty="beginner")
        self.assertEqual(meta["sub_zh"], "共享主题")
        self.assertEqual(meta["difficulty"], "beginner")
        self.assertEqual(meta["cefr_level"], "A1-A2")
        self.assertFalse(meta["dynamic_theme"])
        self.assertIn("Shared Theme", prompt)

        # Pending revision also locks same-day theme when no live DailyContent exists
        other_day = date(2026, 12, 3)
        self.db.add(ContentRevision(
            id="rev-inter",
            target_date=other_day,
            difficulty="intermediate",
            cefr_level="B1-B2",
            payload_json='{"theme_zh":"机场安检","theme_en":"Airport Security","category":"travel","category_zh":"旅行出行"}',
            base_hash="h",
            status="pending",
            image_path="airport.png",
        ))
        self.db.add(ContentRevision(
            id="rev-adv",
            target_date=other_day,
            difficulty="advanced",
            cefr_level="C1-C2",
            payload_json='{"theme_zh":"机场安检","theme_en":"Airport Security","category":"travel","category_zh":"旅行出行"}',
            base_hash="h2",
            status="pending",
            image_path=None,
        ))
        self.db.commit()

        _, other_meta = content_gen.build_prompt(self.db, other_day, difficulty="advanced")
        self.assertEqual(other_meta["sub_zh"], "机场安检")
        self.assertEqual(other_meta["category"], "travel")

        snap = ("机场安检", "Airport Security", "travel")
        self.assertEqual(
            image_gen._find_sibling_daily_image(self.db, other_day, snap, exclude_revision_id="rev-adv"),
            "airport.png",
        )
        image_gen._propagate_daily_image(self.db, today, ("共享主题", "Shared Theme", "daily"), inter.image_path)
        self.db.commit()
        self.db.refresh(beg)
        self.assertEqual(beg.image_path, "shared-cover.png")

        # stage_content automatically inherits sibling cover on the same date & theme
        payload = make_day_payload(other_day, phrase_text="board the plane")
        payload.update({
            "theme_zh": "机场安检",
            "theme_en": "Airport Security",
            "category": "travel",
            "category_zh": "旅行出行",
            "difficulty": "beginner",
            "cefr_level": "A1-A2",
        })
        staged = stage_content(self.db, ContentImport(**payload))
        self.assertEqual(staged.image_path, "airport.png")
        out = revision_out(staged)
        self.assertEqual(out["cover_status"], "done")

    def test_user_preferences_and_onboarding_endpoints(self):
        u, headers = self._create_user("u-onboard", difficulty="intermediate")
        self.assertIsNone(u.onboarding_completed_at)

        g = self.client.get("/api/v1/user/preferences", headers=headers)
        self.assertEqual(g.status_code, 200)
        self.assertTrue(g.json()["needs_onboarding"])
        self.assertEqual(g.json()["cefr_level"], "B1-B2")

        bad = self.client.put("/api/v1/user/preferences", headers=headers, json={"difficulty_preference": "expert"})
        self.assertEqual(bad.status_code, 422)

        upd = self.client.put("/api/v1/user/preferences", headers=headers, json={"difficulty_preference": "beginner"})
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.json()["difficulty_preference"], "beginner")
        self.assertEqual(upd.json()["cefr_level"], "A1-A2")
        self.assertFalse(upd.json()["needs_onboarding"])

        # Skip endpoint works cleanly on a fresh user too
        _, h2 = self._create_user("u-skip", difficulty="intermediate")
        skip = self.client.post("/api/v1/user/onboarding/skip", headers=h2)
        self.assertEqual(skip.status_code, 200)
        self.assertEqual(skip.json()["difficulty_preference"], "intermediate")
        self.assertFalse(skip.json()["needs_onboarding"])

    def test_daily_routing_and_historical_intermediate_fallback(self):
        now = datetime(2026, 12, 2, 10, 0, tzinfo=timezone(timedelta(hours=8)))
        today = now.date()
        yesterday = today - timedelta(days=1)

        self._seed_day(today, "beginner", cefr="A1-A2")
        self._seed_day(today, "intermediate", cefr="B1-B2")
        self._seed_day(today, "advanced", cefr="C1-C2")
        # Historical date only has legacy intermediate row
        self._seed_day(yesterday, "intermediate", cefr="B1-B2", theme_zh="历史中级", theme_en="Legacy")
        # Another historical date only has advanced row (neither beginner nor intermediate)
        two_days_ago = yesterday - timedelta(days=1)
        self._seed_day(two_days_ago, "advanced", cefr="C1-C2", theme_zh="仅高级", theme_en="Adv Only")

        _, headers = self._create_user("u-beg", difficulty="beginner")

        with patch("app.routers.daily._now_shanghai", return_value=now), patch(
            "app.routers.daily._today_shanghai", return_value=today,
        ), patch(
            "app.utils.publication.visible_before", return_value=today,
        ):
            r_today = self.client.get("/api/v1/daily/today", headers=headers)
            self.assertEqual(r_today.status_code, 200, r_today.text)
            body = r_today.json()
            self.assertEqual(body["difficulty"], "beginner")
            self.assertEqual(body["cefr_level"], "A1-A2")
            self.assertIsNone(body["fallback_from_difficulty"])
            self.assertEqual(body["content"]["difficulty"], "beginner")

            # Historical fallback to intermediate for beginner user
            r_hist = self.client.get(f"/api/v1/daily/date/{yesterday}", headers=headers)
            self.assertEqual(r_hist.status_code, 200, r_hist.text)
            hist_body = r_hist.json()
            self.assertEqual(hist_body["difficulty"], "intermediate")
            self.assertEqual(hist_body["fallback_from_difficulty"], "beginner")
            self.assertEqual(hist_body["content"]["theme_zh"], "历史中级")

            # Any-tier fallback when date only has advanced
            r_adv_only = self.client.get(f"/api/v1/daily/date/{two_days_ago}", headers=headers)
            self.assertEqual(r_adv_only.status_code, 200, r_adv_only.text)
            adv_body = r_adv_only.json()
            self.assertEqual(adv_body["difficulty"], "advanced")
            self.assertEqual(adv_body["fallback_from_difficulty"], "beginner")
            self.assertEqual(adv_body["content"]["theme_zh"], "仅高级")

            # List defaults to beginner + intermediate/any fallback, ?difficulty=all returns all 5, ?difficulty=advanced returns 2
            lst_pref = self.client.get("/api/v1/daily/list", headers=headers).json()
            self.assertEqual(lst_pref["total"], 3)
            self.assertEqual(sorted(i["difficulty"] for i in lst_pref["items"]), ["advanced", "beginner", "intermediate"])

            lst_all = self.client.get("/api/v1/daily/list?difficulty=all", headers=headers).json()
            self.assertEqual(lst_all["total"], 5)

            lst_adv = self.client.get("/api/v1/daily/list?difficulty=advanced", headers=headers).json()
            self.assertEqual(lst_adv["total"], 2)
            self.assertEqual(lst_adv["items"][0]["cefr_level"], "C1-C2")

    def test_learning_completion_and_review_new_count_scoped_by_tier(self):
        today = date(2026, 12, 2)
        beg = self._seed_day(today, "beginner", cefr="A1-A2")
        self._seed_day(today, "intermediate", cefr="B1-B2")
        self._seed_day(today, "advanced", cefr="C1-C2")

        u, headers = self._create_user("u-learn-beg", difficulty="beginner")
        now = datetime(2026, 12, 2, 10, 0, tzinfo=timezone(timedelta(hours=8)))
        with patch("app.utils.publication.visible_before", return_value=today):
            self.assertFalse(today_learning_completed(self.db, u.openid, today))

        # Overview before learning: new_count == 2 (1 phrase + 1 word for beginner tier, not 6 across 3 tiers)
        with patch("app.routers.review.datetime") as dt_mock, patch(
            "app.utils.publication.visible_before", return_value=today,
        ):
            dt_mock.now.return_value = datetime(2026, 12, 2, 2, 0, tzinfo=timezone.utc)
            dt_mock.combine = datetime.combine
            ov = self.client.get(f"/api/v1/review/overview?year={today.year}&month={today.month}", headers=headers)
            self.assertEqual(ov.status_code, 200, ov.text)
            self.assertEqual(ov.json()["memory_summary"]["new_count"], 2)

        self.db.add(UserProgress(openid=u.openid, word_id=beg.words[0].id, mastery=4))
        self.db.commit()
        with patch("app.utils.publication.visible_before", return_value=today):
            self.assertFalse(today_learning_completed(self.db, u.openid, today))

        self.db.add(UserProgress(openid=u.openid, phrase_id=beg.phrases[0].id, mastery=4))
        self.db.commit()
        with patch("app.utils.publication.visible_before", return_value=today):
            self.assertTrue(today_learning_completed(self.db, u.openid, today))

    def test_admin_endpoints_expose_difficulty_and_cefr_filters(self):
        target = date(2026, 12, 10)
        self._seed_day(target, "beginner", cefr="A1-A2", theme_zh="地铁问路", theme_en="Subway")
        self._seed_day(target, "advanced", cefr="C1-C2", theme_zh="地铁问路", theme_en="Subway")
        self.db.add(ContentRevision(
            id="rev-beg-1",
            target_date=target + timedelta(days=1),
            difficulty="beginner",
            cefr_level="A1-A2",
            payload_json='{"theme_zh":"书店选书","theme_en":"Bookstore","category":"daily","category_zh":"日常生活","phrases":[],"words":[]}',
            base_hash="hb",
            status="pending",
        ))
        self.db.add(ContentRevision(
            id="rev-adv-1",
            target_date=target + timedelta(days=1),
            difficulty="advanced",
            cefr_level="C1-C2",
            payload_json='{"theme_zh":"书店选书","theme_en":"Bookstore","category":"daily","category_zh":"日常生活","phrases":[],"words":[]}',
            base_hash="ha",
            status="pending",
        ))
        self.db.add(ContentRevision(
            id="rev-inter-1",
            target_date=target + timedelta(days=1),
            difficulty="intermediate",
            cefr_level="B1-B2",
            payload_json='{"theme_zh":"书店选书","theme_en":"Bookstore","category":"daily","category_zh":"日常生活","phrases":[],"words":[]}',
            base_hash="hi",
            status="approved",
        ))
        self.db.commit()

        revs_all = self.client.get("/api/v1/admin/content/revisions", headers=ADMIN_KEY)
        self.assertEqual(revs_all.status_code, 200)
        self.assertEqual(
            [r["difficulty"] for r in revs_all.json()["items"]],
            ["beginner", "intermediate", "advanced"],
        )

        revs = self.client.get("/api/v1/admin/content/revisions?difficulty=beginner", headers=ADMIN_KEY)
        self.assertEqual(revs.status_code, 200)
        self.assertEqual(len(revs.json()["items"]), 1)
        self.assertEqual(revs.json()["items"][0]["cefr_level"], "A1-A2")

        lib = self.client.get("/api/v1/admin/content/library?difficulty=advanced", headers=ADMIN_KEY)
        self.assertEqual(lib.status_code, 200)
        self.assertEqual(lib.json()["total"], 1)
        self.assertEqual(lib.json()["items"][0]["cefr_level"], "C1-C2")

        day = self.client.get(f"/api/v1/admin/content/day/{target}?difficulty=beginner", headers=ADMIN_KEY)
        self.assertEqual(day.status_code, 200)
        day_json = day.json()
        self.assertEqual(day_json["difficulty"], "beginner")
        self.assertEqual(day_json["cefr_level"], "A1-A2")
        self.assertEqual(sorted(day_json["available_difficulties"]), ["advanced", "beginner"])

    def test_next_day_nine_am_difficulty_switch(self):
        today = date(2026, 12, 3)
        tomorrow = today + timedelta(days=1)
        now_today = datetime(2026, 12, 3, 20, 0, tzinfo=timezone(timedelta(hours=8)))
        now_tomorrow = datetime(2026, 12, 4, 9, 5, tzinfo=timezone(timedelta(hours=8)))

        for d in (today, tomorrow):
            self._seed_day(d, "beginner", cefr="A1-A2", theme_zh=f"主题{d}", theme_en=f"Theme {d}")
            self._seed_day(d, "intermediate", cefr="B1-B2", theme_zh=f"主题{d}", theme_en=f"Theme {d}")
            self._seed_day(d, "advanced", cefr="C1-C2", theme_zh=f"主题{d}", theme_en=f"Theme {d}")

        u, headers = self._create_user("u-nextday", difficulty="intermediate")
        u.onboarding_completed_at = datetime(2026, 12, 1, 0, 0, tzinfo=timezone.utc)
        self.db.commit()

        with patch("app.routers.user.visible_before", return_value=today), patch(
            "app.routers.daily._now_shanghai", return_value=now_today,
        ), patch(
            "app.routers.daily._today_shanghai", return_value=today,
        ), patch(
            "app.routers.daily._visible_before_date", return_value=today,
        ):
            # Switching after onboarding schedules change for tomorrow (today stays intermediate)
            res = self.client.put("/api/v1/user/preferences", headers=headers, json={"difficulty_preference": "beginner"}).json()
            self.assertEqual(res["difficulty_preference"], "beginner")
            self.assertEqual(res["effective_difficulty_today"], "intermediate")
            self.assertEqual(res["difficulty_effective_date"], str(tomorrow))

            today_lesson = self.client.get("/api/v1/daily/today", headers=headers).json()
            self.assertEqual(today_lesson["difficulty"], "intermediate")
            self.assertEqual(today_lesson["tomorrow"]["difficulty"], "beginner")

            # Changing a second time today updates tomorrow's target while preserving intermediate today
            res2 = self.client.put("/api/v1/user/preferences", headers=headers, json={"difficulty_preference": "advanced"}).json()
            self.assertEqual(res2["effective_difficulty_today"], "intermediate")
            self.assertEqual(res2["difficulty_effective_date"], str(tomorrow))
            self.assertEqual(self.client.get("/api/v1/daily/today", headers=headers).json()["tomorrow"]["difficulty"], "advanced")

            # Switching back to intermediate today cancels pending next-day switch
            res_cancel = self.client.put("/api/v1/user/preferences", headers=headers, json={"difficulty_preference": "intermediate"}).json()
            self.assertIsNone(res_cancel["difficulty_effective_date"])

            # Schedule beginner again for tomorrow and advance clock to tomorrow 09:05
            self.client.put("/api/v1/user/preferences", headers=headers, json={"difficulty_preference": "beginner"})

        with patch("app.routers.user.visible_before", return_value=tomorrow), patch(
            "app.routers.daily._now_shanghai", return_value=now_tomorrow,
        ), patch(
            "app.routers.daily._today_shanghai", return_value=tomorrow,
        ), patch(
            "app.routers.daily._visible_before_date", return_value=tomorrow,
        ):
            next_day_lesson = self.client.get("/api/v1/daily/today", headers=headers).json()
            self.assertEqual(next_day_lesson["difficulty"], "beginner")
            prefs_tomorrow = self.client.get("/api/v1/user/preferences", headers=headers).json()
            self.assertIsNone(prefs_tomorrow["difficulty_effective_date"])
            self.assertEqual(prefs_tomorrow["effective_difficulty_today"], "beginner")

    def test_level_survey_trigger_submission_skip_and_admin_summary(self):
        today = date(2026, 12, 3)
        tomorrow = today + timedelta(days=1)

        # User 1: legacy user with onboarding_completed_at already set, but survey_version=None -> needs_onboarding=True
        u1, h1 = self._create_user("u-survey-1", difficulty="intermediate")
        u1.onboarding_completed_at = datetime(2026, 11, 20, 0, 0, tzinfo=timezone.utc)
        # User 2: skips survey
        u2, h2 = self._create_user("u-survey-2", difficulty="intermediate")
        # User 3: untouched (pending)
        self._create_user("u-survey-3", difficulty="intermediate")
        self.db.commit()

        with patch("app.routers.auth.visible_before", return_value=today), patch(
            "app.routers.user.visible_before", return_value=today,
        ):
            me1 = self.client.get("/api/v1/auth/me", headers=h1).json()
            self.assertTrue(me1["needs_onboarding"])
            pref1 = self.client.get("/api/v1/user/preferences", headers=h1).json()
            self.assertTrue(pref1["needs_onboarding"])

            # Submitting the v1 survey initializes immediately and deduplicates/validates scenarios
            done1 = self.client.put(
                "/api/v1/user/preferences",
                headers=h1,
                json={
                    "difficulty_preference": "beginner",
                    "learning_scenarios": ["daily", "drama", "daily", "bogus"],
                    "survey_version": "v1",
                },
            ).json()
            self.assertEqual(done1["difficulty_preference"], "beginner")
            self.assertEqual(done1["effective_difficulty_today"], "beginner")
            self.assertIsNone(done1["difficulty_effective_date"])
            self.assertEqual(done1["learning_scenarios"], ["daily", "drama"])
            self.assertTrue(done1["survey_completed"])
            self.assertFalse(done1["needs_onboarding"])
            self.assertFalse(self.client.get("/api/v1/auth/me", headers=h1).json()["needs_onboarding"])

            # Subsequent change via Settings schedules for tomorrow 09:00
            later1 = self.client.put(
                "/api/v1/user/preferences",
                headers=h1,
                json={"difficulty_preference": "advanced"},
            ).json()
            self.assertEqual(later1["effective_difficulty_today"], "beginner")
            self.assertEqual(later1["difficulty_effective_date"], str(tomorrow))

            # User 2 skips the survey
            skip2 = self.client.post("/api/v1/user/onboarding/skip", headers=h2).json()
            self.assertFalse(skip2["needs_onboarding"])
            self.assertTrue(skip2["survey_completed"])

        # Admin /users aggregates survey_summary
        users_resp = self.client.get("/api/v1/admin/users", headers=ADMIN_KEY)
        self.assertEqual(users_resp.status_code, 200, users_resp.text)
        body = users_resp.json()
        summary = body["survey_summary"]
        self.assertEqual(summary["total_users"], 3)
        self.assertEqual(summary["completed_count"], 1)
        self.assertEqual(summary["skipped_count"], 1)
        self.assertEqual(summary["pending_count"], 1)
        self.assertEqual(summary["difficulty_counts"], {"beginner": 0, "intermediate": 0, "advanced": 1})
        self.assertEqual(summary["scenario_counts"]["daily"], 1)
        self.assertEqual(summary["scenario_counts"]["drama"], 1)
        self.assertEqual(summary["scenario_counts"]["work"], 0)


if __name__ == "__main__":
    unittest.main()
