"""Tests for Bark administrator notifications (config, triggers, masking, admin API)."""
from datetime import date, datetime, timezone
import sys
from pathlib import Path
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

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
from app.models.app_setting import AppSetting
from app.models.checkin import LearningCheckIn
from app.models.daily import DailyContent
from app.models.memory import MemoryPolicy
from app.models.phrase import Phrase
from app.models.user import User, UserProgress
from app.models.word import Word
from app.routers import admin as admin_router
from app.routers import auth, email_auth, learn, sms_auth
from app.routers.auth import get_current_user
from app.utils import aliyun_sms, bark as bark_utils, ratelimit

DAY = date(2026, 12, 14)
NOW = datetime(2026, 12, 14, 3, 0, tzinfo=timezone.utc)


class _Clock(datetime):
    value = NOW

    @classmethod
    def now(cls, tz=None):
        return cls.value.astimezone(tz) if tz else cls.value.replace(tzinfo=None)


class BarkUnitTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
        Base.metadata.create_all(self.engine)
        self.SessionLocal = sessionmaker(bind=self.engine, expire_on_commit=False, autoflush=False)
        self.db = self.SessionLocal()
        s = get_settings()
        self._orig = {
            "BARK_URL": s.BARK_URL,
            "BARK_ENABLED": s.BARK_ENABLED,
            "BARK_NOTIFY_REGISTER": s.BARK_NOTIFY_REGISTER,
            "BARK_NOTIFY_CHECKIN": s.BARK_NOTIFY_CHECKIN,
            "BARK_GROUP": s.BARK_GROUP,
            "BARK_PROXY": s.BARK_PROXY,
            "REVIEW_TEST_PHONE": s.REVIEW_TEST_PHONE,
            "REVIEW_TEST_CODE": s.REVIEW_TEST_CODE,
        }
        s.BARK_URL = ""
        s.BARK_ENABLED = False
        s.BARK_NOTIFY_REGISTER = True
        s.BARK_NOTIFY_CHECKIN = True
        s.BARK_GROUP = "EasySpeak"
        s.BARK_PROXY = ""
        s.REVIEW_TEST_PHONE = ""
        s.REVIEW_TEST_CODE = ""

    def tearDown(self):
        s = get_settings()
        for k, v in self._orig.items():
            setattr(s, k, v)
        self.db.close()

    def test_validate_and_mask_bark_url(self):
        self.assertEqual(
            bark_utils.validate_bark_url("https://api.day.app/Ab12Cd34Ef56/这里改成你自己的推送内容/"),
            "https://api.day.app/Ab12Cd34Ef56",
        )
        self.assertEqual(
            bark_utils.validate_bark_url("https://bark.example.com/prefix/Key12345678/%E6%8E%A8%E9%80%81%E5%86%85%E5%AE%B9"),
            "https://bark.example.com/prefix/Key12345678",
        )
        self.assertEqual(
            bark_utils.mask_bark_url("https://bark.example.com/prefix/Key12345678"),
            "https://bark.example.com/prefix/Key1****5678",
        )
        for bad in (
            "",
            "ftp://api.day.app/key",
            "https://api.day.app/",
            "https://api.day.app/这里改成你自己的推送内容",
            "https://169.254.169.254/latest",
            "https://api.day.app/key with spaces",
        ):
            with self.assertRaises(ValueError):
                bark_utils.validate_bark_url(bad)

    def test_config_precedence_db_over_env_and_validation(self):
        s = get_settings()
        s.BARK_URL = "https://api.day.app/EnvKey12345678"
        s.BARK_ENABLED = True
        s.BARK_GROUP = "EnvGroup"

        env_cfg = bark_utils.resolve_bark_config(self.db)
        self.assertEqual(env_cfg.source, "env")
        self.assertTrue(env_cfg.enabled)
        self.assertEqual(env_cfg.url, "https://api.day.app/EnvKey12345678")
        self.assertEqual(env_cfg.group, "EnvGroup")

        db_cfg = bark_utils.save_bark_config(
            self.db,
            url="https://api.day.app/DbKey87654321/",
            enabled=True,
            notify_checkin=False,
            group="OpsGroup",
        )
        self.db.commit()
        self.assertEqual(db_cfg.source, "database")
        self.assertEqual(db_cfg.url, "https://api.day.app/DbKey87654321")
        self.assertTrue(db_cfg.notify_register)
        self.assertFalse(db_cfg.notify_checkin)
        self.assertEqual(db_cfg.group, "OpsGroup")

        # Clearing DB URL falls back to env URL cleanly
        cleared = bark_utils.save_bark_config(self.db, url="")
        self.db.commit()
        self.assertEqual(cleared.url, "https://api.day.app/EnvKey12345678")

        # Enabling without any URL fails
        s.BARK_URL = ""
        with self.assertRaises(ValueError):
            bark_utils.save_bark_config(self.db, enabled=True, url="")

    def test_send_bark_notification_handles_success_and_failures(self):
        ok_resp = MagicMock(status_code=200)
        ok_resp.json.return_value = {"code": 200, "message": "success"}
        ok_client = MagicMock()
        ok_client.__enter__.return_value.post.return_value = ok_resp

        with patch("app.utils.bark.httpx.Client", return_value=ok_client):
            res = bark_utils.send_bark_notification(
                url="https://api.day.app/Ab12Cd34Ef56",
                title="Test",
                body="Body",
                group="EasySpeak",
            )
        self.assertTrue(res["ok"])
        self.assertEqual(res["message"], "发送成功")

        bad_json_resp = MagicMock(status_code=200)
        bad_json_resp.json.return_value = {"code": 400, "message": "device key invalid"}
        bad_client = MagicMock()
        bad_client.__enter__.return_value.post.return_value = bad_json_resp
        with patch("app.utils.bark.httpx.Client", return_value=bad_client):
            res = bark_utils.send_bark_notification(
                url="https://api.day.app/Ab12Cd34Ef56", title="Test", body="Body"
            )
        self.assertFalse(res["ok"])
        self.assertIn("device key invalid", res["message"])

        err_client = MagicMock()
        err_client.__enter__.return_value.post.side_effect = RuntimeError("network down")
        with patch("app.utils.bark.httpx.Client", return_value=err_client):
            res = bark_utils.send_bark_notification(
                url="https://api.day.app/Ab12Cd34Ef56", title="Test", body="Body"
            )
        self.assertFalse(res["ok"])
        self.assertIn("RuntimeError", res["message"])


class BarkIntegrationTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
        Base.metadata.create_all(self.engine)
        self.SessionLocal = sessionmaker(bind=self.engine, expire_on_commit=False, autoflush=False)
        self.db = self.SessionLocal()

        self.db.add_all([
            MemoryPolicy(id=1, mode="disabled"),
            DailyContent(
                id=1, date=DAY, theme_zh="咖啡馆与寒暄", theme_en="Coffee & Small Talk",
                category="life", category_zh="生活场景", status="published",
            ),
            Phrase(id=1, content_id=1, phrase="For here or to go?", meaning="堂食还是带走？", explanation="点单常用语"),
            Word(id=1, content_id=1, word="barista", meaning="咖啡师"),
        ])
        self.db.commit()

        self.active_openid = "sms:13800008888"

        app = FastAPI()
        app.include_router(auth.router, prefix="/api/v1/auth")
        app.include_router(sms_auth.router, prefix="/api/v1/auth")
        app.include_router(email_auth.router, prefix="/api/v1/auth")
        app.include_router(learn.router, prefix="/api/v1/learn")
        app.include_router(admin_router.router, prefix="/api/v1/admin")

        def override_db():
            db = self.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        def override_user(db=Depends(get_db)):
            return db.query(User).filter(User.openid == self.active_openid).first()

        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[get_current_user] = override_user
        self.client = TestClient(app)

        s = get_settings()
        self._orig = {
            "ADMIN_API_KEY": s.ADMIN_API_KEY,
            "ALIYUN_PNS_KEY_ID": s.ALIYUN_PNS_KEY_ID,
            "ALIYUN_PNS_KEY_SECRET": s.ALIYUN_PNS_KEY_SECRET,
            "ALIYUN_PNS_SIGN_NAME": s.ALIYUN_PNS_SIGN_NAME,
            "SMTP_HOST": s.SMTP_HOST,
            "WEB_ACCESS_CODE": s.WEB_ACCESS_CODE,
            "WEB_USER_OPENID": s.WEB_USER_OPENID,
            "WECHAT_APP_ID": s.WECHAT_APP_ID,
            "WECHAT_APP_SECRET": s.WECHAT_APP_SECRET,
            "REVIEW_TEST_PHONE": s.REVIEW_TEST_PHONE,
            "REVIEW_TEST_CODE": s.REVIEW_TEST_CODE,
            "OTP_MASTER_CODE": s.OTP_MASTER_CODE,
            "DEBUG": s.DEBUG,
            "BARK_URL": s.BARK_URL,
            "BARK_ENABLED": s.BARK_ENABLED,
            "BARK_NOTIFY_REGISTER": s.BARK_NOTIFY_REGISTER,
            "BARK_NOTIFY_CHECKIN": s.BARK_NOTIFY_CHECKIN,
            "BARK_GROUP": s.BARK_GROUP,
        }
        s.ADMIN_API_KEY = "test-admin-key"
        s.ALIYUN_PNS_KEY_ID = ""
        s.ALIYUN_PNS_KEY_SECRET = ""
        s.ALIYUN_PNS_SIGN_NAME = ""
        s.SMTP_HOST = ""
        s.WEB_ACCESS_CODE = "web-secret"
        s.WEB_USER_OPENID = "web_owner"
        s.WECHAT_APP_ID = ""
        s.WECHAT_APP_SECRET = ""
        s.REVIEW_TEST_PHONE = "13900009999"
        s.REVIEW_TEST_CODE = "666666"
        s.OTP_MASTER_CODE = ""
        s.DEBUG = True
        s.BARK_URL = ""
        s.BARK_ENABLED = False
        s.BARK_NOTIFY_REGISTER = True
        s.BARK_NOTIFY_CHECKIN = True
        s.BARK_GROUP = "EasySpeak"

        aliyun_sms._local_otp.clear()
        ratelimit._buckets.clear()

        bark_utils.save_bark_config(
            self.db,
            url="https://api.day.app/RealSecretKey1234",
            enabled=True,
            notify_register=True,
            notify_checkin=True,
            group="EasySpeakOps",
        )
        self.db.commit()

        _Clock.value = NOW
        self.patches = [
            patch("app.routers.learn.datetime", _Clock),
            patch("app.utils.publication.datetime", _Clock),
            patch("app.utils.bark.datetime", _Clock),
            patch("app.routers.learn._learn_distractors", AsyncMock(return_value=["错误一", "错误二", "错误三"])),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        s = get_settings()
        for k, v in self._orig.items():
            setattr(s, k, v)
        self.db.close()

    def test_registration_triggers_across_channels_and_excludes_existing_or_review_test(self):
        sent_calls = []

        def fake_send(**kwargs):
            sent_calls.append(kwargs)
            return {"ok": True, "message": "发送成功", "latency_ms": 12}

        with patch("app.utils.bark.send_bark_notification", side_effect=fake_send):
            # 1. SMS new user -> triggers once
            send_resp = self.client.post("/api/v1/auth/sms/send", json={"phone": "13800001111"})
            code = send_resp.json()["dev_code"]
            login_resp = self.client.post(
                "/api/v1/auth/sms/login",
                json={"phone": "13800001111", "code": code},
                headers={"x-client-platform": "ios"},
            )
            self.assertEqual(login_resp.status_code, 200)
            self.assertTrue(login_resp.json()["is_new_user"])
            self.assertEqual(len(sent_calls), 1)
            self.assertEqual(sent_calls[0]["title"], "EasySpeak 新用户注册")
            self.assertIn("138****1111（手机号）", sent_calls[0]["body"])
            self.assertIn("终端：iOS", sent_calls[0]["body"])
            self.assertIn("累计用户：第 1 位", sent_calls[0]["body"])
            self.assertEqual(sent_calls[0]["group"], "EasySpeakOps")

            # 2. Existing SMS user re-login -> does NOT trigger
            send_resp2 = self.client.post("/api/v1/auth/sms/send", json={"phone": "13800001111"})
            login_resp2 = self.client.post(
                "/api/v1/auth/sms/login",
                json={"phone": "13800001111", "code": send_resp2.json()["dev_code"]},
            )
            self.assertFalse(login_resp2.json()["is_new_user"])
            self.assertEqual(len(sent_calls), 1)

            # 3. Review test phone -> does NOT trigger
            review_resp = self.client.post(
                "/api/v1/auth/sms/login",
                json={"phone": "13900009999", "code": "666666"},
            )
            self.assertEqual(review_resp.status_code, 200)
            self.assertTrue(review_resp.json()["is_new_user"])
            self.assertEqual(len(sent_calls), 1)

            # 4. Email new user -> triggers masked email
            email_code = self.client.post(
                "/api/v1/auth/email/send",
                json={"email": "alice@example.com"},
            ).json()["dev_code"]
            email_resp = self.client.post(
                "/api/v1/auth/email/login",
                json={"email": "alice@example.com", "code": email_code},
                headers={"x-client-platform": "web"},
            )
            self.assertEqual(email_resp.status_code, 200)
            self.assertEqual(len(sent_calls), 2)
            self.assertIn("al***@example.com（邮箱）", sent_calls[1]["body"])
            self.assertIn("终端：Web", sent_calls[1]["body"])

            # 5. WeChat & Web access-code new users -> trigger
            wx_resp = self.client.post("/api/v1/auth/login", json={"code": "wxcode1"})
            self.assertEqual(wx_resp.status_code, 200)
            web_resp = self.client.post("/api/v1/auth/web-login", json={"access_code": "web-secret"})
            self.assertEqual(web_resp.status_code, 200)
            self.assertEqual(len(sent_calls), 4)
            self.assertIn("（微信）", sent_calls[2]["body"])
            self.assertIn("web_owner（访问码）", sent_calls[3]["body"])

            # 6. Disabled register switch -> does NOT trigger
            bark_utils.save_bark_config(self.db, notify_register=False)
            self.db.commit()
            wx_resp2 = self.client.post("/api/v1/auth/login", json={"code": "wxcode2"})
            self.assertEqual(wx_resp2.status_code, 200)
            self.assertEqual(len(sent_calls), 4)

    def test_checkin_report_triggers_once_and_ignores_failure_or_review_test(self):
        self.db.add(User(openid=self.active_openid, register_platform="ios", last_study_platform="ios"))
        self.db.add(UserProgress(openid=self.active_openid, phrase_id=1, mastery=4))
        self.db.add(UserProgress(openid=self.active_openid, word_id=1, mastery=4))
        self.db.commit()

        sent_calls = []

        def fake_send(**kwargs):
            sent_calls.append(kwargs)
            return {"ok": False, "message": "simulated timeout", "latency_ms": 50}

        report_payload = {
            "content_id": 1,
            "learn_type": "phrase",
            "total_items": 1,
            "first_pass_correct": 1,
            "retry_correct": 0,
            "duration_seconds": 45,
            "mastery_distribution": {"forgot": 0, "fuzzy": 0, "remembered": 0, "solid": 1},
        }
        with patch("app.utils.bark.send_bark_notification", side_effect=fake_send):
            resp = self.client.post("/api/v1/learn/report", json=report_payload)
            self.assertEqual(resp.status_code, 200, resp.text)
            self.assertTrue(resp.json()["check_in"]["checked_in"])
            self.assertEqual(len(sent_calls), 1)
            self.assertEqual(sent_calls[0]["title"], "EasySpeak 完成今日打卡")
            self.assertIn("账号：138****8888（iOS）", sent_calls[0]["body"])
            self.assertIn("主题：咖啡馆与寒暄（短语课）", sent_calls[0]["body"])
            self.assertIn("连续打卡：本周第 1 天 · 奖励 +5 分钟", sent_calls[0]["body"])
            self.assertIn("今日第 1 位打卡", sent_calls[0]["body"])

            # Second report same day (word lesson) -> check-in already exists, no duplicate Bark push
            resp2 = self.client.post("/api/v1/learn/report", json={**report_payload, "learn_type": "word"})
            self.assertEqual(resp2.status_code, 200, resp2.text)
            self.assertEqual(len(sent_calls), 1)

            # Review test account completing check-in -> ignored
            self.active_openid = "sms:13900009999"
            self.db.add(User(openid=self.active_openid, register_platform="ios"))
            self.db.add(UserProgress(openid=self.active_openid, phrase_id=1, mastery=4))
            self.db.commit()
            resp3 = self.client.post("/api/v1/learn/report", json=report_payload)
            self.assertEqual(resp3.status_code, 200, resp3.text)
            self.assertEqual(self.db.query(LearningCheckIn).count(), 2)
            self.assertEqual(len(sent_calls), 1)

    def test_admin_bark_config_and_test_endpoints(self):
        headers = {"X-API-Key": "test-admin-key"}
        # Requires admin key
        unauth = self.client.get("/api/v1/admin/bark/config")
        self.assertEqual(unauth.status_code, 422)

        # GET masks secret key
        got = self.client.get("/api/v1/admin/bark/config", headers=headers)
        self.assertEqual(got.status_code, 200)
        body = got.json()
        self.assertTrue(body["enabled"])
        self.assertTrue(body["url_set"])
        self.assertNotIn("RealSecretKey1234", body["url_preview"])
        self.assertIn("Real****1234", body["url_preview"])
        self.assertEqual(body["source"], "database")

        # PUT rejects invalid URL
        bad_put = self.client.put(
            "/api/v1/admin/bark/config",
            headers=headers,
            json={"url": "https://api.day.app/"},
        )
        self.assertEqual(bad_put.status_code, 422)

        # PUT updates config
        ok_put = self.client.put(
            "/api/v1/admin/bark/config",
            headers=headers,
            json={
                "enabled": True,
                "url": "https://bark.selfhost.dev/AbCd1234EfGh5678/这里改成你自己的推送内容",
                "notify_register": False,
                "notify_checkin": True,
                "group": "MyGroup",
            },
        )
        self.assertEqual(ok_put.status_code, 200, ok_put.text)
        updated = ok_put.json()
        self.assertEqual(updated["url_preview"], "https://bark.selfhost.dev/AbCd****5678")
        self.assertFalse(updated["notify_register"])
        self.assertTrue(updated["notify_checkin"])
        self.assertEqual(updated["group"], "MyGroup")

        # POST /test uses draft URL when provided, else saved URL
        with patch(
            "app.utils.bark.send_bark_notification",
            return_value={"ok": True, "message": "发送成功", "latency_ms": 23},
        ) as mock_send:
            test_res = self.client.post(
                "/api/v1/admin/bark/test",
                headers=headers,
                json={"url": "https://api.day.app/DraftKey99887766", "group": "DraftGroup"},
            )
            self.assertEqual(test_res.status_code, 200, test_res.text)
            self.assertTrue(test_res.json()["ok"])
            mock_send.assert_called_once()
            self.assertEqual(mock_send.call_args.kwargs["url"], "https://api.day.app/DraftKey99887766")
            self.assertEqual(mock_send.call_args.kwargs["group"], "DraftGroup")

            test_saved = self.client.post("/api/v1/admin/bark/test", headers=headers, json={})
            self.assertEqual(test_saved.status_code, 200)
            self.assertEqual(mock_send.call_args.kwargs["url"], "https://bark.selfhost.dev/AbCd1234EfGh5678")
            self.assertEqual(mock_send.call_args.kwargs["group"], "MyGroup")

        # Clear saved URL -> cannot enable without URL
        self.db.query(AppSetting).filter(AppSetting.key.like("bark.%")).delete(synchronize_session=False)
        self.db.commit()
        empty_test = self.client.post("/api/v1/admin/bark/test", headers=headers, json={})
        self.assertEqual(empty_test.status_code, 400)


if __name__ == "__main__":
    unittest.main()
