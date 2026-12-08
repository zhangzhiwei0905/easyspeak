"""Tests for self-hosted mobile OTA & native release update-check endpoints."""
import os
import sys
import unittest
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.app_setting import AppSetting
from app.routers import app_release
from tests.test_admin_content_ai import ADMIN_KEY

VALID_SHA = "a" * 64
VALID_APK_SHA = "b" * 64


class AppReleaseApiTest(unittest.TestCase):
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
        app.include_router(app_release.router, prefix="/api/v1/app")
        app.include_router(app_release.admin_router, prefix="/api/v1/admin")

        def override_get_db():
            db = cls.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        cls.client = TestClient(app)

    def setUp(self):
        self.db = self.SessionLocal()
        self.db.query(AppSetting).filter(AppSetting.key == app_release.APP_RELEASE_KEY).delete()
        self.db.commit()

    def tearDown(self):
        self.db.close()

    def test_empty_config_returns_none_with_no_store_header(self):
        res = self.client.get(
            "/api/v1/app/update-check",
            params={"platform": "ios", "native_version": "0.26.0", "native_build": 4},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.headers.get("cache-control"), "no-store")
        self.assertEqual(res.json()["action"], "none")

    def test_admin_rejects_invalid_url_and_checksum(self):
        bad_url = self.client.put(
            "/api/v1/admin/app-release",
            headers=ADMIN_KEY,
            json={
                "ota": {
                    "version": "0.26.1",
                    "url": "http://insecure.example.com/ota.zip",
                    "sha256": VALID_SHA,
                    "min_native_version": "0.26.0",
                    "min_native_build": 4,
                }
            },
        )
        self.assertEqual(bad_url.status_code, 422)

        bad_sha = self.client.put(
            "/api/v1/admin/app-release",
            headers=ADMIN_KEY,
            json={
                "ota": {
                    "version": "0.26.1",
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/ota.zip",
                    "sha256": "not-hex",
                    "min_native_version": "0.26.0",
                    "min_native_build": 4,
                }
            },
        )
        self.assertEqual(bad_sha.status_code, 422)

    def test_update_check_ota_vs_native_gating_and_platform_isolation(self):
        put_res = self.client.put(
            "/api/v1/admin/app-release",
            headers=ADMIN_KEY,
            json={
                "ota": {
                    "version": "0.26.2",
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.26.2.zip",
                    "sha256": VALID_SHA.upper(),
                    "min_native_version": "0.26.0",
                    "min_native_build": 4,
                    "notes": "修复若干界面细节",
                    "mandatory": False,
                },
                "android": {
                    "latest_version": "0.27.0",
                    "latest_build": 5,
                    "min_version": "0.25.0",
                    "min_build": 3,
                    "url": "https://easyspeak.amazingzz.xyz/downloads/EasySpeak-v0.27.0-release.apk",
                    "sha256": VALID_APK_SHA,
                    "notes": "新增原生功能",
                    "force_update": False,
                },
                "ios": {
                    "latest_version": "0.26.0",
                    "latest_build": 4,
                    "min_version": "0.26.0",
                    "min_build": 4,
                    "url": "https://testflight.apple.com/join/example",
                    "notes": "TestFlight 底座",
                    "force_update": False,
                },
            },
        )
        self.assertEqual(put_res.status_code, 200, put_res.text)
        saved = self.client.get("/api/v1/admin/app-release", headers=ADMIN_KEY).json()
        self.assertEqual(saved["ota"]["sha256"], VALID_SHA)
        self.assertTrue(saved["ota"]["published_at"])

        # Compatible iOS shell without OTA bundle yet -> delivers OTA 0.26.2
        ios_ota = self.client.get(
            "/api/v1/app/update-check",
            params={"platform": "ios", "native_version": "0.26.0", "native_build": 4},
        ).json()
        self.assertEqual(ios_ota["action"], "ota_update")
        self.assertEqual(ios_ota["ota"]["version"], "0.26.2")
        self.assertIsNone(ios_ota["native"])

        # iOS already on 0.26.2 -> up to date
        ios_latest = self.client.get(
            "/api/v1/app/update-check",
            params={
                "platform": "ios",
                "native_version": "0.26.0",
                "native_build": 4,
                "bundle_version": "0.26.2",
            },
        ).json()
        self.assertEqual(ios_latest["action"], "none")

        # Outdated iOS build (build 3 < min_build 4) -> forced native update, never OTA
        ios_old = self.client.get(
            "/api/v1/app/update-check",
            params={"platform": "ios", "native_version": "0.22.1", "native_build": 3},
        ).json()
        self.assertEqual(ios_old["action"], "native_update")
        self.assertTrue(ios_old["mandatory"])
        self.assertIsNone(ios_old["ota"])

        # Android on compatible native build 4 with OTA 0.26.2 -> OTA first, plus newer native hint
        and_ota = self.client.get(
            "/api/v1/app/update-check",
            params={"platform": "android", "native_version": "0.26.0", "native_build": 4},
        ).json()
        self.assertEqual(and_ota["action"], "ota_update")
        self.assertEqual(and_ota["native"]["latest_build"], 5)

        # Android already on OTA 0.26.2 -> optional native upgrade prompt
        and_native = self.client.get(
            "/api/v1/app/update-check",
            params={
                "platform": "android",
                "native_version": "0.26.0",
                "native_build": 4,
                "bundle_version": "0.26.2",
            },
        ).json()
        self.assertEqual(and_native["action"], "native_update")
        self.assertFalse(and_native["mandatory"])
        self.assertEqual(and_native["native"]["latest_version"], "0.27.0")

    def test_multiline_admin_release_notes_persist_and_preserve_published_at(self):
        long_notes = "\n".join([
            "- 优化移动端长按查词体验，不再与系统菜单重叠",
            "- 新增热更新弹窗展示版本更新说明",
            f"- 补充说明：{'细节优化。' * 120}",
        ])
        self.assertGreater(len(long_notes), 500)
        self.assertLessEqual(len(long_notes), 2000)

        first = self.client.put(
            "/api/v1/admin/app-release",
            headers=ADMIN_KEY,
            json={
                "ota": {
                    "version": "0.27.7",
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.7.zip",
                    "sha256": VALID_SHA,
                    "min_native_version": "0.26.1",
                    "min_native_build": 4,
                    "notes": long_notes,
                    "mandatory": False,
                }
            },
        )
        self.assertEqual(first.status_code, 200, first.text)
        published_at = first.json()["ota"]["published_at"]
        self.assertTrue(published_at)

        edited_notes = "- 第一条面向用户的优化说明\n- 第二条面向用户的修复说明"
        second = self.client.put(
            "/api/v1/admin/app-release",
            headers=ADMIN_KEY,
            json={
                "ota": {
                    "version": "0.27.7",
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.7.zip",
                    "sha256": VALID_SHA,
                    "min_native_version": "0.26.1",
                    "min_native_build": 4,
                    "notes": edited_notes,
                    "mandatory": False,
                    "published_at": published_at,
                }
            },
        )
        self.assertEqual(second.status_code, 200, second.text)
        self.assertEqual(second.json()["ota"]["published_at"], published_at)

        check = self.client.get(
            "/api/v1/app/update-check",
            params={"platform": "ios", "native_version": "0.26.1", "native_build": 5},
        )
        self.assertEqual(check.status_code, 200)
        self.assertEqual(check.json()["ota"]["notes"], edited_notes)

    def test_staged_pending_ota_publish_and_rollback_lifecycle(self):
        # 1. Stage v0.27.6 as live and v0.27.7 as pending_ota draft
        stage = self.client.put(
            "/api/v1/admin/app-release",
            headers=ADMIN_KEY,
            json={
                "ota": {
                    "version": "0.27.6",
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.6.zip",
                    "sha256": VALID_SHA,
                    "size_bytes": 3702781,
                    "min_native_version": "0.26.1",
                    "min_native_build": 4,
                    "notes": "旧版说明",
                    "mandatory": False,
                },
                "pending_ota": {
                    "version": "0.27.7",
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.7.zip",
                    "sha256": VALID_APK_SHA,
                    "size_bytes": 3710000,
                    "min_native_version": "0.26.1",
                    "min_native_build": 4,
                    "notes": "",
                    "mandatory": False,
                },
            },
        )
        self.assertEqual(stage.status_code, 200, stage.text)

        # Public update-check MUST NOT see pending_ota v0.27.7 yet
        check_during_draft = self.client.get(
            "/api/v1/app/update-check",
            params={
                "platform": "ios",
                "native_version": "0.26.1",
                "native_build": 5,
                "bundle_version": "0.27.6",
            },
        )
        self.assertEqual(check_during_draft.status_code, 200)
        self.assertEqual(check_during_draft.json()["action"], "none")

        # Publishing with blank notes is rejected 422
        empty_pub = self.client.post(
            "/api/v1/admin/app-release/ota/publish",
            headers=ADMIN_KEY,
            json={"notes": "   "},
        )
        self.assertEqual(empty_pub.status_code, 422)

        # Publishing with admin-authored notes promotes v0.27.7 to ota and saves v0.27.6 in previous_ota
        published = self.client.post(
            "/api/v1/admin/app-release/ota/publish",
            headers=ADMIN_KEY,
            json={
                "notes": "- 修复选词菜单重叠\n- 统一左上角返回按钮",
                "mandatory": False,
            },
        )
        self.assertEqual(published.status_code, 200, published.text)
        body = published.json()
        self.assertIsNone(body["pending_ota"])
        self.assertEqual(body["ota"]["version"], "0.27.7")
        self.assertEqual(body["ota"]["notes"], "- 修复选词菜单重叠\n- 统一左上角返回按钮")
        self.assertEqual(body["ota"]["size_bytes"], 3710000)
        self.assertEqual(body["previous_ota"]["version"], "0.27.6")

        # Publishing again with no pending_ota returns 409
        self.assertEqual(
            self.client.post(
                "/api/v1/admin/app-release/ota/publish",
                headers=ADMIN_KEY,
                json={"notes": "duplicate"},
            ).status_code,
            409,
        )

        # Now public update-check serves v0.27.7 to clients on v0.27.6
        live_check = self.client.get(
            "/api/v1/app/update-check",
            params={
                "platform": "android",
                "native_version": "0.26.1",
                "native_build": 4,
                "bundle_version": "0.27.6",
            },
        ).json()
        self.assertEqual(live_check["action"], "ota_update")
        self.assertEqual(live_check["ota"]["version"], "0.27.7")

        # Rollback restores v0.27.6 and clears previous_ota
        rb = self.client.post("/api/v1/admin/app-release/ota/rollback", headers=ADMIN_KEY)
        self.assertEqual(rb.status_code, 200)
        self.assertEqual(rb.json()["ota"]["version"], "0.27.6")
        self.assertIsNone(rb.json()["previous_ota"])
        self.assertEqual(
            self.client.post("/api/v1/admin/app-release/ota/rollback", headers=ADMIN_KEY).status_code,
            409,
        )

        # Discard pending endpoint works cleanly
        self.client.put(
            "/api/v1/admin/app-release",
            headers=ADMIN_KEY,
            json={
                "ota": rb.json()["ota"],
                "pending_ota": {
                    "version": "0.27.8",
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.8.zip",
                    "sha256": VALID_APK_SHA,
                    "min_native_version": "0.26.1",
                    "min_native_build": 4,
                },
            },
        )
        discarded = self.client.delete("/api/v1/admin/app-release/ota/pending", headers=ADMIN_KEY)
        self.assertEqual(discarded.status_code, 200)
        self.assertIsNone(discarded.json()["pending_ota"])

    def test_public_release_notes_filter_from_0277_and_track_publish_edit_rollback(self):
        # Pre-0.27.7 version + 0.27.7 pending_ota draft should yield empty public release notes
        self.client.put(
            "/api/v1/admin/app-release",
            headers=ADMIN_KEY,
            json={
                "ota": {
                    "version": "0.27.6",
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.6.zip",
                    "sha256": VALID_SHA,
                    "min_native_version": "0.26.1",
                    "min_native_build": 4,
                    "notes": "历史 0.27.6 版本",
                    "mandatory": False,
                },
                "pending_ota": {
                    "version": "0.27.7",
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.7.zip",
                    "sha256": VALID_APK_SHA,
                    "min_native_version": "0.26.1",
                    "min_native_build": 4,
                    "notes": "草稿不应公开",
                    "mandatory": False,
                },
                "release_notes_history": [
                    {"version": "0.27.5", "notes": "更早历史"},
                ],
            },
        )
        initial = self.client.get("/api/v1/app/release-notes")
        self.assertEqual(initial.status_code, 200, initial.text)
        self.assertEqual(initial.json()["min_version"], "0.27.7")
        self.assertEqual(initial.json()["current_version"], "0.27.6")
        self.assertEqual(initial.json()["items"], [])

        # Publish 0.27.7
        self.client.post(
            "/api/v1/admin/app-release/ota/publish",
            headers=ADMIN_KEY,
            json={"notes": "- 优化选词体验\n- 修复反馈红点数字", "mandatory": False},
        )
        after_0277 = self.client.get("/api/v1/app/release-notes").json()
        self.assertEqual(after_0277["current_version"], "0.27.7")
        self.assertEqual([item["version"] for item in after_0277["items"]], ["0.27.7"])
        self.assertIn("优化选词体验", after_0277["items"][0]["notes"])

        # Stage 0.27.8 draft -> public current_version and items remain on 0.27.7
        self.client.put(
            "/api/v1/admin/app-release",
            headers=ADMIN_KEY,
            json={
                "ota": after_0277["items"][0] | {
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.7.zip",
                    "sha256": VALID_APK_SHA,
                    "min_native_version": "0.26.1",
                    "min_native_build": 4,
                },
                "pending_ota": {
                    "version": "0.27.8",
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.8.zip",
                    "sha256": VALID_SHA,
                    "min_native_version": "0.26.1",
                    "min_native_build": 4,
                },
            },
        )
        during_0278_draft = self.client.get("/api/v1/app/release-notes").json()
        self.assertEqual(during_0278_draft["current_version"], "0.27.7")
        self.assertEqual([item["version"] for item in during_0278_draft["items"]], ["0.27.7"])

        published_0278 = self.client.post(
            "/api/v1/admin/app-release/ota/publish",
            headers=ADMIN_KEY,
            json={"notes": "- 点击版本号可查看历史热更新说明", "mandatory": True},
        )
        self.assertEqual(published_0278.status_code, 200)
        after_0278 = self.client.get("/api/v1/app/release-notes").json()
        self.assertEqual(after_0278["current_version"], "0.27.8")
        self.assertEqual([item["version"] for item in after_0278["items"]], ["0.27.8", "0.27.7"])
        self.assertTrue(after_0278["items"][0]["mandatory"])

        # Admin edits live 0.27.8 notes via PUT without sending release_notes_history -> preserves 0.27.7 & previous_ota
        self.client.put(
            "/api/v1/admin/app-release",
            headers=ADMIN_KEY,
            json={
                "ota": {
                    "version": "0.27.8",
                    "url": "https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.8.zip",
                    "sha256": VALID_SHA,
                    "min_native_version": "0.26.1",
                    "min_native_build": 4,
                    "notes": "- 管理员修订后的 0.27.8 说明",
                    "mandatory": False,
                },
                "previous_ota": published_0278.json()["previous_ota"],
            },
        )
        after_edit = self.client.get("/api/v1/app/release-notes").json()
        self.assertEqual([item["version"] for item in after_edit["items"]], ["0.27.8", "0.27.7"])
        self.assertEqual(after_edit["items"][0]["notes"], "- 管理员修订后的 0.27.8 说明")

        # Rollback removes 0.27.8 from history and keeps 0.27.7
        rb = self.client.post("/api/v1/admin/app-release/ota/rollback", headers=ADMIN_KEY)
        self.assertEqual(rb.status_code, 200)
        after_rb = self.client.get("/api/v1/app/release-notes").json()
        self.assertEqual(after_rb["current_version"], "0.27.7")
        self.assertEqual([item["version"] for item in after_rb["items"]], ["0.27.7"])

        # Legacy DB JSON without release_notes_history falls back cleanly to live ota (>= 0.27.7)
        from app.utils.provider import set_setting
        with self.SessionLocal() as db:
            set_setting(
                db,
                app_release.APP_RELEASE_KEY,
                '{"ota":{"version":"0.27.7","url":"https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.7.zip","sha256":"'
                + VALID_SHA
                + '","min_native_version":"0.26.1","min_native_build":4,"notes":"旧字段兼容说明","mandatory":false}}',
            )
            db.commit()
        legacy = self.client.get("/api/v1/app/release-notes").json()
        self.assertEqual([item["version"] for item in legacy["items"]], ["0.27.7"])
        self.assertEqual(legacy["items"][0]["notes"], "旧字段兼容说明")

    def test_public_app_downloads_defaults_and_configured_urls(self):
        defaults = self.client.get("/api/v1/app/downloads")
        self.assertEqual(defaults.status_code, 200, defaults.text)
        body = defaults.json()
        self.assertEqual(body["android"]["url"], app_release.DEFAULT_ANDROID_APK_URL)
        self.assertEqual(body["android"]["channel"], "apk")
        self.assertEqual(body["ios"]["url"], app_release.DEFAULT_IOS_TESTFLIGHT_URL)
        self.assertEqual(body["ios"]["channel"], "testflight")

        put_res = self.client.put(
            "/api/v1/admin/app-release",
            headers=ADMIN_KEY,
            json={
                "android": {
                    "latest_version": "0.28.3",
                    "latest_build": 9,
                    "min_version": "0.26.1",
                    "min_build": 4,
                    "url": "https://easyspeak.amazingzz.xyz/downloads/EasySpeak-v0.28.3-release.apk",
                    "sha256": VALID_APK_SHA,
                    "notes": "Android 最新包",
                },
                "ios": {
                    "latest_version": "0.28.3",
                    "latest_build": 9,
                    "min_version": "0.26.1",
                    "min_build": 4,
                    "url": "https://testflight.apple.com/join/CustomCode",
                    "notes": "TestFlight 最新版",
                },
            },
        )
        self.assertEqual(put_res.status_code, 200, put_res.text)
        configured = self.client.get("/api/v1/app/downloads").json()
        self.assertEqual(configured["android"]["latest_version"], "0.28.3")
        self.assertEqual(configured["android"]["url"], "https://easyspeak.amazingzz.xyz/downloads/EasySpeak-v0.28.3-release.apk")
        self.assertEqual(configured["ios"]["latest_version"], "0.28.3")
        self.assertEqual(configured["ios"]["url"], "https://testflight.apple.com/join/CustomCode")
        self.assertEqual(configured["ios"]["channel"], "testflight")


if __name__ == "__main__":
    unittest.main()
