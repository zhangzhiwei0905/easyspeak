"""Tests for reminder preferences, shared 09:00 theme plan, schedule sync, and Admin inspection."""
import json
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.checkin import LearningCheckIn
from app.models.content_revision import ContentRevision
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.quota import ConversationSession
from app.models.user import User, UserNotificationLog
from app.routers import admin, auth, checkin, user


class ReminderPlanTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.engine = create_engine(
            f"sqlite:///{self.tmp.name}/test.db",
            connect_args={"check_same_thread": False, "timeout": 10},
        )
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, autoflush=False)

        self.today = date(2026, 12, 7)
        with self.Session() as db:
            db.add(User(openid="rem-user", difficulty_preference="beginner"))
            db.add(User(openid="adv-user", difficulty_preference="advanced"))
            c_today = DailyContent(
                id=1,
                date=self.today,
                theme_zh="机场值机",
                theme_en="Airport Check-in",
                introduction="学会值机选座、托运行李与安检常用表达，轻松开启旅程。",
                category="travel",
                category_zh="旅行出行",
                difficulty="beginner",
                cefr_level="A1-A2",
                status="published",
            )
            db.add(c_today)
            db.flush()
            db.add(Phrase(content_id=1, phrase="window seat", meaning="靠窗座位", explanation="选座", sort_order=0))
            db.add(ContentRevision(
                id="rev-tomorrow",
                target_date=self.today + timedelta(days=1),
                difficulty="beginner",
                cefr_level="A1-A2",
                status="approved",
                base_hash="absent",
                payload_json=json.dumps({
                    "date": str(self.today + timedelta(days=1)),
                    "theme_zh": "餐厅加菜",
                    "theme_en": "Ordering Extra Dishes",
                    "introduction": "在餐厅自信点餐、加菜并沟通口味要求。",
                    "category": "life",
                    "category_zh": "生活日常",
                    "phrases": [{"phrase": "SECRET PHRASE DO NOT LEAK", "meaning": "机密", "explanation": "机密", "examples": []}],
                    "words": [],
                }),
            ))
            db.add(ContentRevision(
                id="rev-pending",
                target_date=self.today + timedelta(days=2),
                difficulty="beginner",
                cefr_level="A1-A2",
                status="pending",
                base_hash="absent",
                payload_json=json.dumps({
                    "date": str(self.today + timedelta(days=2)),
                    "theme_zh": "未审核主题不可露出",
                    "theme_en": "Pending Draft",
                    "category": "life",
                    "category_zh": "生活日常",
                    "phrases": [],
                    "words": [],
                }),
            ))
            db.commit()

        self.active_openid = "rem-user"
        self.app = FastAPI()
        self.app.include_router(checkin.router, prefix="/api/v1/checkin")
        self.app.include_router(user.router, prefix="/api/v1/user")
        self.app.include_router(admin.router, prefix="/api/v1/admin")

        def database():
            with self.Session() as db:
                yield db

        def current_user(db: Session = Depends(get_db)):
            return db.get(User, self.active_openid)

        self.app.dependency_overrides[get_db] = database
        self.app.dependency_overrides[auth.get_current_user] = current_user
        self.app.dependency_overrides[admin.verify_admin] = lambda: "test-admin"
        self.client = TestClient(self.app)

    def test_reminder_settings_defaults_validation_and_persistence(self):
        defaults = self.client.get("/api/v1/user/reminder-settings")
        self.assertEqual(defaults.status_code, 200)
        self.assertEqual(defaults.json(), {
            "reminder_enabled": False,
            "morning_reminder_enabled": True,
            "reminder_time": "09:00",
            "evening_nudge_enabled": True,
            "evening_nudge_time": "20:30",
            "ai_practice_reminder_enabled": True,
            "guide_completed": False,
        })

        bad = self.client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": True,
            "reminder_time": "25:99",
            "evening_nudge_enabled": True,
            "evening_nudge_time": "20:30",
        })
        self.assertEqual(bad.status_code, 422)

        updated = self.client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": True,
            "morning_reminder_enabled": True,
            "reminder_time": "09:00",
            "evening_nudge_enabled": True,
            "evening_nudge_time": "21:15",
            "ai_practice_reminder_enabled": False,
            "mark_guide_completed": True,
        })
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json(), {
            "reminder_enabled": True,
            "morning_reminder_enabled": True,
            "reminder_time": "09:00",
            "evening_nudge_enabled": True,
            "evening_nudge_time": "21:15",
            "ai_practice_reminder_enabled": False,
            "guide_completed": True,
        })

    def test_reminder_plan_returns_shared_titles_and_cross_week_continuity(self):
        # Today (2026-12-07) is an ISO Monday; add Sat + Sun check-ins to verify true cross-week streak!
        with self.Session() as db:
            db.add(LearningCheckIn(
                openid="rem-user",
                local_date=self.today - timedelta(days=2),
                streak_day=6,
                reward_seconds=600,
            ))
            db.add(LearningCheckIn(
                openid="rem-user",
                local_date=self.today - timedelta(days=1),
                streak_day=7,
                reward_seconds=900,
            ))
            db.commit()

        with patch("app.utils.checkin.study_business_date", return_value=self.today):
            res = self.client.get("/api/v1/checkin/reminder-plan")
            self.active_openid = "adv-user"
            adv_res = self.client.get("/api/v1/checkin/reminder-plan")
            self.active_openid = "rem-user"

        self.assertEqual(res.status_code, 200)
        self.assertIn("no-store", res.headers["cache-control"])
        data = res.json()
        self.assertEqual(data["today"], "2026-12-07")
        self.assertFalse(data["checked_in_today"])
        # Weekly reward ladder reset to 1 on Monday, while consecutive_checkin_days preserves 2!
        self.assertEqual(data["streak_day"], 1)
        self.assertEqual(data["consecutive_checkin_days"], 2)
        self.assertEqual(data["days_since_last_checkin"], 1)
        self.assertEqual(len(data["days"]), 7)
        self.assertEqual(data["days"][0]["theme_zh"], "机场值机")
        self.assertEqual(data["days"][0]["introduction"], "学会值机选座、托运行李与安检常用表达，轻松开启旅程。")
        self.assertEqual(data["days"][1]["theme_zh"], "餐厅加菜")
        self.assertEqual(data["days"][1]["introduction"], "在餐厅自信点餐、加菜并沟通口味要求。")
        # Advanced user gets the exact same canonical 09:00 day theme & intro
        self.assertEqual(adv_res.json()["days"][0]["theme_zh"], "机场值机")
        self.assertEqual(adv_res.json()["days"][0]["introduction"], data["days"][0]["introduction"])
        self.assertEqual(adv_res.json()["days"][1]["theme_zh"], "餐厅加菜")
        self.assertIsNone(data["days"][2]["theme_zh"])
        self.assertIsNone(data["days"][2]["introduction"])
        self.assertNotIn("SECRET PHRASE DO NOT LEAK", res.text)
        self.assertNotIn("未审核主题不可露出", res.text)

        # Marking today checked in + settled AI session updates both flags
        with self.Session() as db:
            db.add(LearningCheckIn(openid="rem-user", local_date=self.today, streak_day=1, reward_seconds=300))
            db.add(ConversationSession(
                openid="rem-user",
                started_at=datetime(2026, 12, 7, 2, 0, 0),
                status="settled",
                accounted_seconds=120,
            ))
            db.commit()
        with patch("app.utils.checkin.study_business_date", return_value=self.today):
            after = self.client.get("/api/v1/checkin/reminder-plan").json()
        self.assertTrue(after["checked_in_today"])
        self.assertTrue(after["practiced_ai_today"])
        self.assertEqual(after["consecutive_checkin_days"], 3)
        self.assertEqual(after["days_since_last_checkin"], 0)

    def test_schedule_sync_exposes_recent_two_notifications_to_admin_and_hides_when_disabled(self):
        now_utc = datetime(2026, 12, 8, 10, 0, 0, tzinfo=timezone.utc)
        self.client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": True,
            "morning_reminder_enabled": True,
            "evening_nudge_enabled": True,
            "evening_nudge_time": "21:00",
            "ai_practice_reminder_enabled": True,
            "mark_guide_completed": True,
        })

        sync_resp = self.client.post("/api/v1/checkin/reminder-sync", json={
            "permission_state": "granted",
            "platform": "ios",
            "scheduled": [
                {
                    "slot_id": 1001,
                    "kind": "morning_theme",
                    "title": "较早通知：昨日新主题",
                    "body": "昨日 09:00 已送达",
                    "scheduled_at": (now_utc - timedelta(hours=25)).isoformat(),
                },
                {
                    "slot_id": 2001,
                    "kind": "ai_practice",
                    "title": "今日打卡已完成，来场 AI 场景实战？",
                    "body": "趁热用刚学的「机场值机」地道表达和 AI 开口聊 2 分钟。",
                    "scheduled_at": (now_utc - timedelta(hours=13)).isoformat(),
                },
                {
                    "slot_id": 1002,
                    "kind": "morning_theme",
                    "title": "今日新主题：餐厅加菜",
                    "body": "在餐厅自信点餐、加菜并沟通口味要求。快来轻松开口练一练吧～",
                    "scheduled_at": (now_utc - timedelta(hours=1)).isoformat(),
                },
                {
                    "slot_id": 2002,
                    "kind": "streak_guard",
                    "title": "尚未到达的未来通知不应展示为已收到",
                    "body": "今晚 21:00 才会触发",
                    "scheduled_at": (now_utc + timedelta(hours=3)).isoformat(),
                },
            ],
        })
        self.assertEqual(sync_resp.status_code, 200)
        self.assertEqual(sync_resp.json()["scheduled_count"], 4)

        with patch("app.routers.admin._admin_users_now", return_value=now_utc):
            admin_res = self.client.get("/api/v1/admin/users")
        self.assertEqual(admin_res.status_code, 200)
        admin_data = admin_res.json()
        self.assertEqual(admin_data["dashboard"]["reminder_enabled_users"], 1)

        by_id = {u["user_id"]: u for u in admin_data["items"]}
        enabled_user = by_id["rem-user"]
        self.assertTrue(enabled_user["reminder_settings"]["reminder_enabled"])
        self.assertEqual(enabled_user["reminder_settings"]["evening_nudge_time"], "21:00")
        self.assertTrue(enabled_user["reminder_settings"]["ai_practice_reminder_enabled"])
        self.assertEqual(len(enabled_user["recent_notifications"]), 2)
        self.assertEqual(enabled_user["recent_notifications"][0]["title"], "今日新主题：餐厅加菜")
        self.assertEqual(enabled_user["recent_notifications"][1]["title"], "今日打卡已完成，来场 AI 场景实战？")

        disabled_other = by_id["adv-user"]
        self.assertFalse(disabled_other["reminder_settings"]["reminder_enabled"])
        self.assertEqual(disabled_other["recent_notifications"], [])

        # Turning off reminders hides notification contents in Admin and cancels un-fired future rows
        self.client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": False,
            "morning_reminder_enabled": True,
            "evening_nudge_enabled": True,
            "evening_nudge_time": "21:00",
            "ai_practice_reminder_enabled": True,
        })
        with patch("app.routers.admin._admin_users_now", return_value=now_utc):
            after_off = self.client.get("/api/v1/admin/users").json()
        by_id_off = {u["user_id"]: u for u in after_off["items"]}
        self.assertFalse(by_id_off["rem-user"]["reminder_settings"]["reminder_enabled"])
        self.assertEqual(by_id_off["rem-user"]["recent_notifications"], [])

        with self.Session() as db:
            future_left = (
                db.query(UserNotificationLog)
                .filter(
                    UserNotificationLog.openid == "rem-user",
                    UserNotificationLog.status == "scheduled",
                )
                .count()
            )
        self.assertEqual(future_left, 0)

        # Deleting user cleanly removes UserNotificationLog child rows
        del_res = self.client.delete("/api/v1/admin/users/rem-user")
        self.assertEqual(del_res.status_code, 200)

    def test_web_empty_sync_preserves_ios_schedule_and_delivered_backfill(self):
        from datetime import datetime, timedelta, timezone
        from app.models.user import User

        now_utc = datetime.now(timezone.utc).replace(microsecond=0)
        slot1_iso = (now_utc + timedelta(hours=2)).isoformat()
        slot2_iso = (now_utc + timedelta(hours=4)).isoformat()
        delivered_iso = (now_utc - timedelta(minutes=10)).isoformat()
        dup_iso = (now_utc - timedelta(minutes=5)).isoformat()

        # Enable user reminders and sync initial iOS schedule with 2 future slots
        settings_res = self.client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": True,
            "morning_reminder_enabled": True,
            "evening_nudge_enabled": True,
            "evening_nudge_time": "21:15",
            "ai_practice_reminder_enabled": True,
        })
        self.assertEqual(settings_res.status_code, 200, settings_res.text)
        ios_sync = self.client.post("/api/v1/checkin/reminder-sync", json={
            "permission_state": "granted",
            "platform": "ios",
            "scheduled": [
                {
                    "slot_id": 1001,
                    "kind": "ai_practice",
                    "title": "今日打卡已完成，来场 AI 场景实战？",
                    "body": "趁热和 AI 聊两分钟",
                    "scheduled_at": slot1_iso,
                },
                {
                    "slot_id": 1002,
                    "kind": "morning_theme",
                    "title": "今日新主题：餐厅点餐",
                    "body": "在餐厅自信点餐并沟通口味要求。快来轻松开口练一练吧～",
                    "scheduled_at": slot2_iso,
                },
            ],
            "delivered_slot_ids": [],
        })
        self.assertEqual(ios_sync.status_code, 200, ios_sync.text)
        self.assertEqual(ios_sync.json()["scheduled_count"], 2)

        # Web opening /admin or syncing with empty queue must NOT clear iOS rows or permission
        web_sync = self.client.post("/api/v1/checkin/reminder-sync", json={
            "permission_state": "unsupported",
            "platform": "web",
            "scheduled": [],
            "delivered_slot_ids": [],
        })
        self.assertEqual(web_sync.status_code, 200, web_sync.text)

        with self.Session() as db:
            user = db.get(User, "rem-user")
            self.assertEqual(user.reminder_permission, "granted")
            scheduled_rows = (
                db.query(UserNotificationLog)
                .filter_by(openid="rem-user", status="scheduled")
                .all()
            )
            self.assertEqual(len(scheduled_rows), 2)

        # Backfilling popped native notifications with preserve_schedule=True keeps remaining schedule
        backfill = self.client.post("/api/v1/checkin/reminder-sync", json={
            "permission_state": "granted",
            "platform": "ios",
            "preserve_schedule": True,
            "scheduled": [],
            "delivered_slot_ids": [],
            "delivered_items": [
                {
                    "slot_id": 1099,
                    "kind": "ai_practice",
                    "title": "今日打卡已完成，来场 AI 场景实战？",
                    "body": "趁热和 AI 聊两分钟",
                    "sent_at": delivered_iso,
                }
            ],
        })
        self.assertEqual(backfill.status_code, 200, backfill.text)

        # Duplicate report within +-15 minutes must be deduped
        backfill_dup = self.client.post("/api/v1/checkin/reminder-sync", json={
            "permission_state": "granted",
            "platform": "ios",
            "preserve_schedule": True,
            "scheduled": [],
            "delivered_slot_ids": [],
            "delivered_items": [
                {
                    "slot_id": 1099,
                    "kind": "ai_practice",
                    "title": "今日打卡已完成，来场 AI 场景实战？",
                    "body": "趁热和 AI 聊两分钟",
                    "sent_at": dup_iso,
                }
            ],
        })
        self.assertEqual(backfill_dup.status_code, 200, backfill_dup.text)

        with self.Session() as db:
            delivered_rows = (
                db.query(UserNotificationLog)
                .filter_by(openid="rem-user", status="delivered")
                .all()
            )
            scheduled_slots = {
                r.slot_id
                for r in db.query(UserNotificationLog).filter_by(openid="rem-user", status="scheduled").all()
            }
            self.assertEqual(len(delivered_rows), 1)
            self.assertEqual(delivered_rows[0].title, "今日打卡已完成，来场 AI 场景实战？")
            self.assertEqual(scheduled_slots, {1001, 1002})

    def test_ai_practice_session_suppresses_tonight_ai_reminder(self):
        from datetime import datetime, timedelta, timezone
        from zoneinfo import ZoneInfo
        from app.models.checkin import LearningCheckIn
        from app.models.quota import ConversationSession

        sh_now = datetime.now(ZoneInfo("Asia/Shanghai"))
        biz_today = sh_now.date() if sh_now.hour >= 4 else sh_now.date() - timedelta(days=1)

        settings_res = self.client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": True,
            "morning_reminder_enabled": True,
            "evening_nudge_enabled": True,
            "evening_nudge_time": "23:55",
            "ai_practice_reminder_enabled": True,
        })
        self.assertEqual(settings_res.status_code, 200, settings_res.text)

        with self.Session() as db:
            db.add(LearningCheckIn(
                openid="rem-user",
                local_date=biz_today,
                streak_day=1,
                reward_seconds=300,
            ))
            db.commit()

        before_resp = self.client.get("/api/v1/checkin/reminder-plan")
        self.assertEqual(before_resp.status_code, 200, before_resp.text)
        before_plan = before_resp.json()
        self.assertTrue(before_plan["checked_in_today"])
        self.assertFalse(before_plan["practiced_ai_today"])

        with self.Session() as db:
            db.add(ConversationSession(
                openid="rem-user",
                session_id="conv-sess-today-1",
                status="settled",
                started_at=datetime.now(timezone.utc),
            ))
            db.commit()

        plan_resp = self.client.get("/api/v1/checkin/reminder-plan")
        self.assertEqual(plan_resp.status_code, 200, plan_resp.text)
        plan = plan_resp.json()
        self.assertTrue(plan["checked_in_today"])
        self.assertTrue(plan["practiced_ai_today"])

    def test_undated_and_delayed_delivered_backfill_never_duplicates_or_shifts_scheduled_time(self):
        from app.utils.reminder_plan import (
            load_recent_received_notifications,
            sync_user_notification_schedule,
        )

        # Simulate Android user who received 09:00 Shanghai (= 01:00 UTC) morning_theme notification
        morning_utc = datetime(2026, 12, 9, 1, 0, 0, tzinfo=timezone.utc)
        reopen_19m = morning_utc + timedelta(minutes=19, seconds=54)
        reopen_6h = morning_utc + timedelta(hours=6, minutes=30)
        ios_delayed_tap = morning_utc + timedelta(hours=2, minutes=30)

        settings_res = self.client.put("/api/v1/user/reminder-settings", json={
            "reminder_enabled": True,
            "morning_reminder_enabled": True,
            "evening_nudge_enabled": True,
            "evening_nudge_time": "12:30",
            "ai_practice_reminder_enabled": True,
        })
        self.assertEqual(settings_res.status_code, 200, settings_res.text)

        with self.Session() as db:
            user_obj = db.get(User, "rem-user")
            db.add(UserNotificationLog(
                openid="rem-user",
                slot_id=1001,
                kind="morning_theme",
                title="今日新主题：邻里相处",
                body="今天围绕邻里相处学习自然打招呼。",
                scheduled_at=morning_utc.replace(tzinfo=None),
                status="delivered",
                platform="android",
            ))
            db.commit()

            # Android reopens 19m and 6.5h later with notification still in tray (sent_at=None)
            for ts in (reopen_19m, reopen_6h):
                sync_user_notification_schedule(
                    db,
                    user_obj,
                    permission_state="granted",
                    platform="android",
                    preserve_schedule=True,
                    delivered_items=[{
                        "slot_id": 1001,
                        "kind": "morning_theme",
                        "title": "今日新主题：邻里相处",
                        "body": "今天围绕邻里相处学习自然打招呼。",
                        "sent_at": None,
                    }],
                    now=ts,
                )
            # Delayed iOS tap 2.5h later carrying tap timestamp must also dedupe without duplicating
            sync_user_notification_schedule(
                db,
                user_obj,
                permission_state="granted",
                platform="ios",
                preserve_schedule=True,
                delivered_items=[{
                    "slot_id": 1001,
                    "kind": "morning_theme",
                    "title": "今日新主题：邻里相处",
                    "body": "今天围绕邻里相处学习自然打招呼。",
                    "sent_at": ios_delayed_tap,
                }],
                now=ios_delayed_tap,
            )
            db.commit()

            logs = (
                db.query(UserNotificationLog)
                .filter_by(openid="rem-user", status="delivered")
                .all()
            )
            self.assertEqual(len(logs), 1)
            self.assertEqual(logs[0].scheduled_at, morning_utc.replace(tzinfo=None))

            # Defensive read dedupe for legacy duplicate rows on adv-user (same Shanghai day & title)
            yesterday_evening = morning_utc - timedelta(hours=12)
            db.add_all([
                UserNotificationLog(
                    openid="adv-user",
                    slot_id=2001,
                    kind="daily_checkin",
                    title="到你设定的英语打卡时间啦",
                    body="昨晚提醒",
                    scheduled_at=yesterday_evening.replace(tzinfo=None),
                    status="delivered",
                    platform="android",
                ),
                UserNotificationLog(
                    openid="adv-user",
                    slot_id=1001,
                    kind="morning_theme",
                    title="今日新主题：邻里相处",
                    body="早上主题",
                    scheduled_at=morning_utc.replace(tzinfo=None),
                    status="delivered",
                    platform="android",
                ),
                UserNotificationLog(
                    openid="adv-user",
                    slot_id=1001,
                    kind="morning_theme",
                    title="今日新主题：邻里相处",
                    body="早上主题",
                    scheduled_at=reopen_19m.replace(tzinfo=None),
                    status="delivered",
                    platform="android",
                ),
            ])
            db.commit()

            grouped = load_recent_received_notifications(
                db, ["adv-user"], now=reopen_6h, limit_per_user=2,
            )
            adv_recent = grouped["adv-user"]
            self.assertEqual(len(adv_recent), 2)
            self.assertEqual(adv_recent[0].title, "今日新主题：邻里相处")
            self.assertEqual(adv_recent[0].scheduled_at, morning_utc.replace(tzinfo=None))
            self.assertEqual(adv_recent[1].title, "到你设定的英语打卡时间啦")


if __name__ == "__main__":
    unittest.main()
