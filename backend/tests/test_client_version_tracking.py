"""Tests for per-user native base/OTA/Web version tracking and Admin Users visibility."""
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI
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
from app.models.user import User
from app.routers import admin, app_release, auth, user
from app.schemas.app_release import AppReleaseConfig, NativePlatformConfig, OtaBundleConfig


class ClientVersionTrackingTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
        self.SessionLocal = sessionmaker(bind=self.engine, expire_on_commit=False, autoflush=False)
        Base.metadata.create_all(self.engine)

        cfg = AppReleaseConfig(
            ota=OtaBundleConfig(
                version="0.28.9",
                url="https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.9.zip",
                sha256="a" * 64,
                size_bytes=1024,
                min_native_version="0.28.2",
                min_native_build=8,
                notes="version tracking test",
                mandatory=False,
                published_at=datetime(2026, 12, 9, 1, 0, tzinfo=timezone.utc).isoformat(),
            ),
            android=NativePlatformConfig(
                latest_version="0.28.2",
                latest_build=8,
                min_version="0.26.1",
                min_build=4,
                url="https://easyspeak.amazingzz.xyz/downloads/EasySpeak-v0.28.2-release.apk",
            ),
            ios=NativePlatformConfig(
                latest_version="0.26.1",
                latest_build=4,
                min_version="0.26.1",
                min_build=4,
                url="https://testflight.apple.com/join/Cn6PTJf7",
            ),
        )
        with self.SessionLocal() as db:
            db.add_all([
                User(openid="ios-latest", register_platform="ios"),
                User(openid="android-old", register_platform="android"),
                User(openid="web-old", register_platform="web"),
                User(openid="unreported-user"),
                AppSetting(key=app_release.APP_RELEASE_KEY, value=cfg.model_dump_json()),
            ])
            db.commit()

        app = FastAPI()
        app.include_router(app_release.router, prefix="/api/v1/app")
        app.include_router(user.router, prefix="/api/v1/user")
        app.include_router(admin.router, prefix="/api/v1/admin")

        def override_db():
            with self.SessionLocal() as db:
                yield db

        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[admin.verify_admin] = lambda: "test-admin"
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        self.engine.dispose()

    def test_client_versions_recorded_isolated_and_exposed_in_admin(self):
        ios_token = auth.create_token("ios-latest")
        and_token = auth.create_token("android-old")
        web_token = auth.create_token("web-old")

        # 1. Latest iOS shell + latest OTA reports via authenticated API headers
        r1 = self.client.get(
            "/api/v1/user/reminder-settings",
            headers={
                "Authorization": f"Bearer {ios_token}",
                "X-Client-Platform": "ios",
                "X-Client-Native-Version": "0.28.2",
                "X-Client-Native-Build": "8",
                "X-Client-Ota-Version": "0.28.9",
                "X-Client-App-Version": "0.28.9",
            },
        )
        self.assertEqual(r1.status_code, 200)

        # Subsequent Web visit by the same user must record web_version WITHOUT clearing mobile versions
        r1_web = self.client.get(
            "/api/v1/user/reminder-settings",
            headers={
                "Authorization": f"Bearer {ios_token}",
                "X-Client-Platform": "web",
                "X-Client-App-Version": "0.28.9",
            },
        )
        self.assertEqual(r1_web.status_code, 200)

        # 2. Outdated Android base + outdated OTA reported via /app/update-check with Bearer JWT
        r2 = self.client.get(
            "/api/v1/app/update-check",
            params={
                "platform": "android",
                "native_version": "0.28.1",
                "native_build": 7,
                "bundle_version": "0.28.6",
            },
            headers={"Authorization": f"Bearer {and_token}"},
        )
        self.assertEqual(r2.status_code, 200)

        # 3. Web-only user reports web app version (also ensure bad version header doesn't fail)
        r3 = self.client.get(
            "/api/v1/user/reminder-settings",
            headers={
                "Authorization": f"Bearer {web_token}",
                "X-Client-Platform": "web",
                "X-Client-App-Version": "0.28.8",
                "X-Client-Native-Build": "not-an-int",
            },
        )
        self.assertEqual(r3.status_code, 200)

        # 4. Verify Admin Users summary + per-user version statuses
        admin_resp = self.client.get("/api/v1/admin/users")
        self.assertEqual(admin_resp.status_code, 200, admin_resp.text)
        body = admin_resp.json()

        dash = body["dashboard"]
        self.assertEqual(dash["app_version"], get_settings().APP_VERSION)
        self.assertEqual(dash["latest_ota_version"], "0.28.9")
        # Effective target for iOS uses max(ios.latest, ota.min_native) => 0.28.2 (8)
        self.assertEqual(dash["latest_ios_native"], "0.28.2 (8)")
        self.assertEqual(dash["latest_android_native"], "0.28.2 (8)")
        self.assertEqual(dash["outdated_native_users"], 1)
        self.assertEqual(dash["outdated_ota_users"], 1)

        by_id = {u["user_id"]: u for u in body["items"]}

        ios_u = by_id["ios-latest"]["client_version"]
        self.assertEqual(ios_u["last_platform"], "web")
        self.assertEqual(ios_u["native_platform"], "ios")
        self.assertEqual(ios_u["native_version"], "0.28.2")
        self.assertEqual(ios_u["native_build"], 8)
        self.assertTrue(ios_u["native_latest"])
        self.assertEqual(ios_u["ota_version"], "0.28.9")
        self.assertTrue(ios_u["ota_latest"])
        self.assertEqual(ios_u["web_version"], "0.28.9")
        self.assertIsNotNone(ios_u["updated_at"])

        and_u = by_id["android-old"]["client_version"]
        self.assertEqual(and_u["native_platform"], "android")
        self.assertEqual(and_u["native_version"], "0.28.1")
        self.assertEqual(and_u["native_build"], 7)
        self.assertFalse(and_u["native_latest"])
        self.assertEqual(and_u["target_native_version"], "0.28.2")
        self.assertEqual(and_u["target_native_build"], 8)
        self.assertEqual(and_u["ota_version"], "0.28.6")
        self.assertFalse(and_u["ota_latest"])
        self.assertEqual(and_u["target_ota_version"], "0.28.9")

        web_u = by_id["web-old"]["client_version"]
        self.assertEqual(web_u["last_platform"], "web")
        self.assertEqual(web_u["web_version"], "0.28.8")
        self.assertIsNone(web_u["native_version"])
        self.assertIsNone(web_u["native_latest"])
        self.assertIsNone(web_u["ota_latest"])

        unrep = by_id["unreported-user"]["client_version"]
        self.assertIsNone(unrep["native_version"])
        self.assertIsNone(unrep["ota_version"])
        self.assertIsNone(unrep["web_version"])


if __name__ == "__main__":
    unittest.main()
