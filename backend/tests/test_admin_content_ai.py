import json
import os
import tempfile
import threading
import time
import unittest
import base64
from datetime import date, timedelta
from pathlib import Path
import sys
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATABASE_URL", "sqlite://")

import app.models  # noqa: F401,E402
from app.database import Base, get_db  # noqa: E402
from app.models.daily import DailyContent  # noqa: E402
from app.models.distractor_cache import DistractorCache  # noqa: E402
from app.models.phrase import Phrase  # noqa: E402
from app.models.word import Word  # noqa: E402
from app.routers import admin  # noqa: E402
from app.utils import gen_jobs, image_gen  # noqa: E402

ADMIN_KEY = {"X-API-Key": "change-me-in-production"}
PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aO1QAAAAASUVORK5CYII="
)


def make_day_payload(target: date, phrase_text: str = "make your point") -> dict:
    """构造一份通过校验的生成结果（10 短语 + 10 单词）。"""
    return {
        "date": target.isoformat(),
        "theme_zh": "争论反驳",
        "theme_en": "Making Your Point",
        "category": "communication",
        "category_zh": "交流表达",
        "introduction": "学起来",
        "practice_tips": "多用短表达",
        "phrases": [
            {
                "phrase": phrase_text,
                "meaning": "表明观点",
                "explanation": "把话说清楚",
                "examples": [{"en": f"Try to {phrase_text} clearly.", "cn": "清楚表明观点。"}],
                "source": "场景编写",
            }
        ] * 10,
        "words": [
            {
                "word": "argument",
                "phonetic": "/ˈɑːɡjumənt/",
                "part_of_speech": "n.",
                "meaning": "论点",
                "example": "That is a good argument.",
                "example_cn": "那是个好论点。",
                "usage_note": "注意与 row 区分",
                "context_meanings": [{"context": "讨论", "meaning": "论点"}],
            }
        ] * 10,
    }


class AdminContentAiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        cls.SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=cls.engine)
        Base.metadata.create_all(bind=cls.engine)

        app = FastAPI()
        app.include_router(admin.router, prefix="/api/v1/admin", tags=["admin"])

        def override_get_db():
            db = cls.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        cls.client = TestClient(app)

    def setUp(self):
        Base.metadata.drop_all(bind=self.engine)
        Base.metadata.create_all(bind=self.engine)
        # 生成任务在后台线程用自己的 SessionLocal，指到测试库
        gen_jobs.reset()
        self._orig_jobs_db = gen_jobs.SessionLocal
        gen_jobs.SessionLocal = self.SessionLocal
        db = self.SessionLocal()
        db.add(DailyContent(id=1, date=date.today() + timedelta(days=1), theme_zh="旅行",
                            theme_en="Travel", category="travel", category_zh="旅行出行"))
        db.flush()
        db.add(Phrase(id=11, content_id=1, phrase="check in", meaning="办理入住",
                      explanation="到店登记", example_1="We check in at 3.", example_1_cn="我们三点办理入住。",
                      sort_order=0))
        db.add(Word(id=21, content_id=1, word="reservation", phonetic="/r/", part_of_speech="n.",
                    meaning="预订", example="I have a reservation.", sort_order=0))
        db.add(DistractorCache(id=31, cache_key="quiz_hard:v2:phrase_meaning_choice:11",
                               distractors_json=json.dumps(["办理退房", "预订房间", "询问房价"], ensure_ascii=False)))
        db.commit()
        db.close()

    def tearDown(self):
        gen_jobs.SessionLocal = self._orig_jobs_db
        gen_jobs.reset()

    def _start_and_wait(self, path: str) -> dict:
        """POST 生成任务 → 轮询到终态。"""
        started = self.client.post(path, headers=ADMIN_KEY, json={})
        self.assertEqual(started.status_code, 200, started.text)
        job_id = started.json()["job_id"]
        deadline = time.time() + 10
        thread = next(
            (item for item in threading.enumerate() if item.name == f"gen-job-{job_id}"),
            None,
        )
        while thread and thread.is_alive() and time.time() < deadline:
            time.sleep(0.05)
        if thread and thread.is_alive():
            raise AssertionError(f"job {job_id} did not finish in time")
        job = self.client.get(f"/api/v1/admin/generate/job/{job_id}", headers=ADMIN_KEY).json()
        if job["status"] == "running":
            raise AssertionError(f"job {job_id} did not persist a terminal state")
        return job

    # ---------- AI 配置 ----------

    def test_ai_config_get_defaults_and_masked_key(self):
        resp = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY)
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["base_url"].startswith("http"))
        self.assertIn("prompt.daily_content", [p["key"] for p in data["prompts"]])
        # 未配置时 key 不回传明文
        self.assertFalse(data["api_key_set"] or data["api_key_preview"])

    def test_normalize_base_url_strips_accidental_endpoint_suffix(self):
        from app.utils.provider import normalize_base_url
        self.assertEqual(normalize_base_url("https://x.com/v1/chat/completions"), "https://x.com/v1")
        self.assertEqual(normalize_base_url("https://x.com/v1/responses/"), "https://x.com/v1")
        self.assertEqual(normalize_base_url("https://x.com/v1//"), "https://x.com/v1")
        self.assertEqual(normalize_base_url("https://x.com/v1"), "https://x.com/v1")

    def test_ai_config_update_roundtrip_and_prompt_reset(self):
        resp = self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={
            "base_url": "https://relay.example.com/v1",
            "api_key": "sk-test-1234567890",
            "model": "gpt-test",
            "temperature": 0.5,
            "prompts": {"prompt.daily_content": "自定义模板 {sub_zh}"},
        })
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["base_url"], "https://relay.example.com/v1")
        self.assertEqual(data["model"], "gpt-test")
        self.assertEqual(data["api_key_preview"], "sk-t****7890")
        self.assertEqual(data["sources"]["base_url"], "db")
        prompt = next(p for p in data["prompts"] if p["key"] == "prompt.daily_content")
        self.assertFalse(prompt["is_default"])

        # 空串恢复默认
        resp = self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY,
                               json={"prompts": {"prompt.daily_content": ""}})
        prompt = next(p for p in resp.json()["prompts"] if p["key"] == "prompt.daily_content")
        self.assertTrue(prompt["is_default"])

    def test_ai_config_rejects_unknown_prompt_key(self):
        resp = self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY,
                               json={"prompts": {"prompt.nope": "x"}})
        self.assertEqual(resp.status_code, 400)

    def test_ai_test_connection_success_and_failure(self):
        ok_cfg = type("Cfg", (), {"base_url": "https://x/v1", "api_key": "k", "model": "m", "temperature": 0.8})
        with patch("app.routers.admin.resolve_provider", return_value=ok_cfg), \
             patch("app.routers.admin.chat_completion", new=AsyncMock(return_value="pong")):
            resp = self.client.post("/api/v1/admin/ai/test", headers=ADMIN_KEY, json={})
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["reply"], "pong")

        with patch("app.routers.admin.resolve_provider", return_value=ok_cfg), \
             patch("app.routers.admin.chat_completion",
                   new=AsyncMock(side_effect=Exception("boom"))):
            resp = self.client.post("/api/v1/admin/ai/test", headers=ADMIN_KEY, json={})
        self.assertFalse(resp.json()["ok"])
        self.assertIn("boom", resp.json()["error"])

    def test_admin_requires_api_key(self):
        # 缺 Header 是 422（必填项），错 Key 是 403，都不能进
        self.assertIn(self.client.get("/api/v1/admin/ai/config").status_code, (403, 422))
        self.assertEqual(
            self.client.get("/api/v1/admin/ai/config", headers={"X-API-Key": "wrong"}).status_code, 403)

    # ---------- 图像生成配置 / 封面管理 ----------

    def test_ai_config_image_section_inherits_and_roundtrips(self):
        resp = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY)
        image = resp.json()["image"]
        self.assertEqual(image["model"], "wan2.7-image-pro")
        self.assertFalse(image["enabled"])
        self.assertEqual(image["sources"]["base_url"], "inherit")

        # 配置文本模型 key → 图像配置继承同一个 key；再显式配置图像模型并启用
        self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={
            "api_key": "sk-chat-1234567890",
            "image_model": "cogview-4",
            "image_size": "1792*1024",
            "image_enabled": True,
        })
        image = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY).json()["image"]
        self.assertEqual(image["model"], "cogview-4")
        self.assertEqual(image["size"], "1792x1024")
        self.assertTrue(image["enabled"])
        self.assertTrue(image["api_key_set"])
        self.assertEqual(image["api_key_preview"], "sk-c****7890")  # 继承的文本模型 key
        self.assertEqual(image["sources"]["api_key"], "inherit")
        self.assertEqual(image["sources"]["model"], "db")

        # 图像 key 独立覆盖后不再继承；空串清除回退
        self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY,
                        json={"image_api_key": "sk-image-abcdef123456"})
        image = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY).json()["image"]
        self.assertEqual((image["api_key_preview"], image["sources"]["api_key"]),
                         ("sk-i****3456", "db"))
        self.client.put("/api/v1/admin/ai/config", headers=ADMIN_KEY, json={"image_api_key": ""})
        image = self.client.get("/api/v1/admin/ai/config", headers=ADMIN_KEY).json()["image"]
        self.assertEqual(image["sources"]["api_key"], "inherit")

    def test_ai_image_test_reports_provider_errors(self):
        saved = type("Cfg", (), {"base_url": "https://x/v1", "api_key": "k", "model": "wan2.7-image-pro",
                                 "size": "", "enabled": True, "sources": {}})()
        with patch("app.routers.admin.resolve_image_provider", return_value=saved), \
             patch("app.routers.admin.generate_image",
                   new=AsyncMock(side_effect=Exception("图像服务返回 402"))):
            resp = self.client.post("/api/v1/admin/ai/image-test", headers=ADMIN_KEY, json={})
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertFalse(data["ok"])
        self.assertIn("402", data["error"])
        self.assertEqual(data["model"], "wan2.7-image-pro")

    def test_day_image_generate_returns_503_when_disabled(self):
        target = str(date.today() + timedelta(days=1))
        resp = self.client.post(f"/api/v1/admin/content/day/{target}/image",
                                headers=ADMIN_KEY, json={})
        self.assertEqual(resp.status_code, 503)
        self.assertIn("AI 设置", resp.json()["detail"])

    def test_day_image_upload_replaces_cover(self):
        from app.utils import image_gen as image_gen_module
        target = str(date.today() + timedelta(days=1))
        with tempfile.TemporaryDirectory() as tempdir:
            fake = type("S", (), {"DAILY_IMAGE_DIR": tempdir,
                                  "OSS_BUCKET": "", "OSS_ENDPOINT": "",
                                  "OSS_ACCESS_KEY_ID": "", "OSS_ACCESS_KEY_SECRET": ""})()
            with patch.object(image_gen_module, "get_settings", return_value=fake):
                resp = self.client.post(
                    f"/api/v1/admin/content/day/{target}/image/upload",
                    headers=ADMIN_KEY,
                    files={"file": ("cover.png", PNG_BYTES, "image/png")},
                )
            self.assertEqual(resp.status_code, 200, resp.text)
            filename = resp.json()["filename"]
            self.assertRegex(filename, r"^[a-f0-9]{64}\.webp$")  # 上传也统一压缩为 WebP
            self.assertTrue((Path(tempdir) / filename).is_file())
            self.assertIn(filename, resp.json()["image_url"])

        db = self.SessionLocal()
        try:
            content = db.query(DailyContent).filter_by(date=date.today() + timedelta(days=1)).first()
            self.assertEqual(content.image_path, filename)
        finally:
            db.close()

        # 类型不符被拒
        resp = self.client.post(
            f"/api/v1/admin/content/day/{target}/image/upload",
            headers=ADMIN_KEY,
            files={"file": ("fake.png", b"not-a-png", "image/png")},
        )
        self.assertEqual(resp.status_code, 415)

    # ---------- 封面素材（大类默认图 / 每日封面） ----------

    def _with_cover_storage(self, tempdir: str):
        from app.utils import image_gen as image_gen_module
        fake = type("S", (), {"DAILY_IMAGE_DIR": tempdir,
                              "OSS_BUCKET": "", "OSS_ENDPOINT": "",
                              "OSS_ACCESS_KEY_ID": "", "OSS_ACCESS_KEY_SECRET": ""})()
        # 大类图探测有进程内 TTL 缓存，换目录前必须失效
        image_gen_module.invalidate_category_cache()
        return patch.object(image_gen_module, "get_settings", return_value=fake)

    def test_covers_overview_lists_categories_and_days(self):
        from app.utils import image_gen as image_gen_module
        from app.routers.daily import CATEGORY_LABELS
        target = date.today() + timedelta(days=1)
        with tempfile.TemporaryDirectory() as tempdir, self._with_cover_storage(tempdir):
            image_gen_module.store_image(PNG_BYTES, "image/png", kind="category", name="travel")
            image_gen_module.warm_category_cache(CATEGORY_LABELS.keys())
            resp = self.client.get("/api/v1/admin/covers", headers=ADMIN_KEY)
            self.assertEqual(resp.status_code, 200, resp.text)
            data = resp.json()
            self.assertEqual(len(data["categories"]), 10)
            travel = next(item for item in data["categories"] if item["key"] == "travel")
            life = next(item for item in data["categories"] if item["key"] == "life")
            self.assertTrue(travel["ready"])
            # 大类 URL 带缓存穿透版本参数（对象覆盖后 v 变化，绕过 max-age=600）
            base, _, version = travel["url"].partition("?v=")
            self.assertEqual(base, "/api/v1/daily/category-image/travel")
            self.assertTrue(version)
            self.assertEqual(travel["status"], "ready")
            self.assertFalse(life["ready"])
            self.assertEqual(life["status"], "missing")
            self.assertIsNone(life["url"])
            day = next(item for item in data["days"] if item["date"] == str(target))
            self.assertFalse(day["has_cover"])
            self.assertEqual(day["effective_url"], travel["url"])

    def test_covers_overview_returns_loading_snapshot_without_waiting(self):
        from app.routers.daily import CATEGORY_LABELS

        class FakeFuture:
            def add_done_callback(self, callback):
                self.callback = callback

        class RecordingExecutor:
            def __init__(self):
                self.calls = []

            def submit(self, fn, categories):
                self.calls.append((fn, categories))
                return FakeFuture()

        executor = RecordingExecutor()
        target = date.today() + timedelta(days=1)
        with tempfile.TemporaryDirectory() as tempdir, self._with_cover_storage(tempdir):
            with patch.object(image_gen, "_category_warm_executor", executor):
                started = time.monotonic()
                resp = self.client.get("/api/v1/admin/covers", headers=ADMIN_KEY)
                elapsed = time.monotonic() - started

            self.assertEqual(resp.status_code, 200, resp.text)
            self.assertLess(elapsed, 1.0)
            self.assertEqual(len(executor.calls), 1)
            self.assertEqual(executor.calls[0][1], tuple(CATEGORY_LABELS))
            data = resp.json()
            self.assertEqual({item["status"] for item in data["categories"]}, {"loading"})
            self.assertTrue(all(item["ready"] is None for item in data["categories"]))
            travel = next(item for item in data["categories"] if item["key"] == "travel")
            self.assertEqual(travel["url"], "/api/v1/daily/category-image/travel")
            day = next(item for item in data["days"] if item["date"] == str(target))
            self.assertEqual(day["effective_url"], travel["url"])

    def test_apply_category_defaults_fills_missing_covers_idempotently(self):
        from app.utils import image_gen as image_gen_module
        with tempfile.TemporaryDirectory() as tempdir, self._with_cover_storage(tempdir):
            image_gen_module.store_image(PNG_BYTES, "image/png", kind="category", name="travel")
            first = self.client.post("/api/v1/admin/covers/apply-category-defaults", headers=ADMIN_KEY)
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(first.json()["applied"], 1)
            db = self.SessionLocal()
            try:
                content = db.query(DailyContent).filter_by(date=date.today() + timedelta(days=1)).first()
                self.assertTrue(content.image_path.endswith(".webp"))
            finally:
                db.close()
            second = self.client.post("/api/v1/admin/covers/apply-category-defaults", headers=ADMIN_KEY)
            self.assertEqual(second.json()["applied"], 0)
            self.assertEqual(second.json()["total"], 0)  # 已无缺失封面

    def test_apply_single_day_category_cover(self):
        from app.utils import image_gen as image_gen_module
        target = str(date.today() + timedelta(days=1))
        with tempfile.TemporaryDirectory() as tempdir, self._with_cover_storage(tempdir):
            image_gen_module.store_image(PNG_BYTES, "image/png", kind="category", name="travel")
            resp = self.client.post(f"/api/v1/admin/content/day/{target}/image/category", headers=ADMIN_KEY)
            self.assertEqual(resp.status_code, 200, resp.text)
            self.assertEqual(resp.json()["status"], "ok")
            self.assertIn("/daily/image/", resp.json()["image_url"])
            again = self.client.post(f"/api/v1/admin/content/day/{target}/image/category", headers=ADMIN_KEY)
            self.assertEqual(again.json()["status"], "kept")

    def test_apply_single_day_category_cover_without_asset_returns_409(self):
        target = str(date.today() + timedelta(days=1))
        with tempfile.TemporaryDirectory() as tempdir, self._with_cover_storage(tempdir):
            resp = self.client.post(f"/api/v1/admin/content/day/{target}/image/category", headers=ADMIN_KEY)
            self.assertEqual(resp.status_code, 409)

    def test_category_cover_upload_validates_and_replaces(self):
        from app.utils import image_gen as image_gen_module
        with tempfile.TemporaryDirectory() as tempdir, self._with_cover_storage(tempdir):
            resp = self.client.post(
                "/api/v1/admin/covers/category/travel/upload",
                headers=ADMIN_KEY,
                files={"file": ("cover.png", PNG_BYTES, "image/png")},
            )
            self.assertEqual(resp.status_code, 200, resp.text)
            self.assertEqual(resp.json()["filename"], "travel.webp")
            base, _, version = resp.json()["url"].partition("?v=")
            self.assertEqual(base, "/api/v1/daily/category-image/travel")
            self.assertTrue(version)
            self.assertTrue((Path(tempdir) / "categories" / "travel.webp").is_file())
            bad = self.client.post(
                "/api/v1/admin/covers/category/travel/upload",
                headers=ADMIN_KEY,
                files={"file": ("fake.png", b"not-a-png", "image/png")},
            )
            self.assertEqual(bad.status_code, 415)
            unknown = self.client.post(
                "/api/v1/admin/covers/category/nope/upload",
                headers=ADMIN_KEY,
                files={"file": ("cover.png", PNG_BYTES, "image/png")},
            )
            self.assertEqual(unknown.status_code, 404)

    def test_category_cover_generate_returns_503_when_disabled(self):
        resp = self.client.post("/api/v1/admin/covers/category/travel/generate", headers=ADMIN_KEY)
        self.assertEqual(resp.status_code, 503)

    def test_cover_endpoints_avoid_event_loop_blocking(self):
        # 同步主体端点必须是 def（FastAPI 自动放线程池）；async def + 同步 OSS/PIL
        # 会冻结单进程事件循环（封面素材页实测卡死整个服务的根因），防回归守护
        import asyncio

        for name in ("list_covers", "apply_category_defaults", "apply_day_category_image",
                     "generate_day_image", "generate_category_cover", "get_day_content"):
            self.assertFalse(
                asyncio.iscoroutinefunction(getattr(admin, name)),
                f"{name} 应为 def 端点（同步主体交由线程池执行）",
            )

    def test_category_cover_generate_starts_job(self):
        job = {"id": "cat-job-1", "status": "running"}
        with patch("app.routers.admin.gen_jobs.start_category_image_job", return_value=job):
            resp = self.client.post("/api/v1/admin/covers/category/travel/generate", headers=ADMIN_KEY)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {"job_id": "cat-job-1", "status": "running"})

    # ---------- 按日生成（异步任务） ----------

    def test_generate_day_job_upserts_validated_content(self):
        target = date.today() + timedelta(days=10)
        payload = make_day_payload(target)
        with patch("app.utils.content_gen._chat",
                   new=AsyncMock(return_value=json.dumps(payload, ensure_ascii=False))):
            job = self._start_and_wait(f"/api/v1/admin/generate/day/{target.isoformat()}")

        self.assertEqual(job["status"], "done", job.get("error"))
        self.assertEqual(job["result"]["phrases"], 10)
        self.assertEqual(job["result"]["words"], 10)
        self.assertGreater(job["duration_ms"], 0)
        self.assertLess(job["duration_ms"], 60_000)

        self.assertEqual(self.client.get(f"/api/v1/admin/content/day/{target.isoformat()}", headers=ADMIN_KEY).status_code, 404)
        revision = self.client.get(f"/api/v1/admin/content/revisions/{job['revision_id']}", headers=ADMIN_KEY).json()
        self.assertEqual(revision["status"], "pending")
        day = revision["content"]
        self.assertEqual(day["phrases"][0]["phrase"], "make your point")
        self.assertEqual(day["phrases"][0]["examples"][0]["en"], "Try to make your point clearly.")

    def test_content_jobs_stay_done_when_automatic_cover_start_fails(self):
        for offset, suffix in ((20, ""), (21, "/preview")):
            with self.subTest(suffix=suffix or "regenerate"):
                target = date.today() + timedelta(days=offset)
                with patch(
                    "app.utils.gen_jobs.generate_day_content",
                    new=AsyncMock(return_value=make_day_payload(target)),
                ), patch.object(
                    gen_jobs, "start_revision_image_job", side_effect=RuntimeError("scheduler unavailable"),
                ) as cover_start:
                    job = self._start_and_wait(
                        f"/api/v1/admin/generate/day/{target.isoformat()}{suffix}",
                    )

                self.assertEqual(job["status"], "done", job.get("error"))
                self.assertEqual(job["kind"], "preview" if suffix else "regenerate")
                cover_start.assert_called_once_with(job["revision_id"])
                revision = self.client.get(
                    f"/api/v1/admin/content/revisions/{job['revision_id']}", headers=ADMIN_KEY,
                )
                self.assertEqual(revision.status_code, 200, revision.text)
                self.assertEqual(revision.json()["status"], "pending")

    def test_preview_and_regenerate_persist_independent_cover_jobs(self):
        enabled = type("Cfg", (), {"enabled": True, "api_key": "image-key", "model": "image-model"})()
        for offset, starter, kind in (
            (22, gen_jobs.start_regenerate_job, "regenerate"),
            (23, gen_jobs.start_preview_job, "preview"),
        ):
            with self.subTest(kind=kind):
                target = date.today() + timedelta(days=offset)

                def dispatch(job_id, run):
                    if not job_id.startswith("revision-image-"):
                        run()

                with patch.object(
                    gen_jobs, "generate_day_content", new=AsyncMock(return_value=make_day_payload(target)),
                ), patch.object(gen_jobs, "resolve_image_provider", return_value=enabled), patch.object(
                    gen_jobs, "_spawn", side_effect=dispatch,
                ):
                    content_job = starter(target)

                self.assertEqual(content_job["status"], "done", content_job.get("error"))
                db = self.SessionLocal()
                cover_job = gen_jobs.latest_revision_image_job(content_job["revision_id"], db)
                db.close()
                self.assertIsNotNone(cover_job)
                self.assertNotEqual(cover_job["id"], content_job["id"])
                self.assertEqual(cover_job["kind"], "revision_image")
                self.assertEqual(cover_job["status"], "running")
                self.assertEqual(cover_job["revision_id"], content_job["revision_id"])
                self.assertEqual(cover_job["date"], str(target))
                self.assertEqual(cover_job["model"], "image-model")

    def test_generate_day_retries_on_long_phrase_then_succeeds(self):
        target = date.today() + timedelta(days=11)
        bad = make_day_payload(target, phrase_text="Here is where I stand on this matter today")
        good = make_day_payload(target, phrase_text="state your case")
        with patch("app.utils.content_gen._chat",
                   new=AsyncMock(side_effect=[json.dumps(bad), json.dumps(good)])) as mocked:
            job = self._start_and_wait(f"/api/v1/admin/generate/day/{target.isoformat()}")

        self.assertEqual(job["status"], "done", job.get("error"))
        self.assertEqual(mocked.await_count, 2)
        # 第二次的重试提示里带了不合规原因
        self.assertIn("不合规", mocked.await_args_list[-1].args[1][-1]["content"])

    def test_generate_day_fails_after_retries(self):
        target = date.today() + timedelta(days=12)
        bad = make_day_payload(target, phrase_text="Here is where I stand on this matter today")
        with patch("app.utils.content_gen._chat",
                   new=AsyncMock(return_value=json.dumps(bad))):
            job = self._start_and_wait(f"/api/v1/admin/generate/day/{target.isoformat()}")

        self.assertEqual(job["status"], "failed")
        self.assertIn("2-6", job["error"])

    def test_same_day_job_is_deduplicated_while_running(self):
        target = date.today() + timedelta(days=13)
        release = threading.Event()
        calls = {"n": 0}

        async def slow_chat(*args, **kwargs):
            calls["n"] += 1
            release.wait(5)
            return json.dumps(make_day_payload(target), ensure_ascii=False)

        with patch("app.utils.content_gen._chat", new=slow_chat):
            first = self.client.post(f"/api/v1/admin/generate/day/{target.isoformat()}", headers=ADMIN_KEY, json={}).json()
            second = self.client.post(f"/api/v1/admin/generate/day/{target.isoformat()}", headers=ADMIN_KEY, json={}).json()
        self.assertEqual(first["job_id"], second["job_id"])
        release.set()
        job = {"status": "running"}
        deadline = time.time() + 10
        while time.time() < deadline:
            job = self.client.get(f"/api/v1/admin/generate/job/{first['job_id']}", headers=ADMIN_KEY).json()
            if job["status"] != "running":
                break
            time.sleep(0.05)
        self.assertEqual(job["status"], "done")
        self.assertEqual(calls["n"], 1)

    def test_jobs_listing_empty_then_records(self):
        resp = self.client.get("/api/v1/admin/generate/jobs", headers=ADMIN_KEY)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["items"], [])

        target = date.today() + timedelta(days=10)
        with patch("app.utils.content_gen._chat",
                   new=AsyncMock(return_value=json.dumps(make_day_payload(target), ensure_ascii=False))):
            self._start_and_wait(f"/api/v1/admin/generate/day/{target.isoformat()}/preview")
        items = self.client.get("/api/v1/admin/generate/jobs", headers=ADMIN_KEY).json()["items"]
        self.assertEqual(items[0]["kind"], "preview")
        self.assertNotIn("result", items[0])  # 列表不带大结果体
        self.assertIn("summary", items[0])

    # ---------- 单日内容 CRUD ----------

    def test_day_detail_serializes_examples(self):
        day = self.client.get(
            f"/api/v1/admin/content/day/{(date.today() + timedelta(days=1)).isoformat()}",
            headers=ADMIN_KEY).json()
        self.assertEqual(day["phrases"][0]["examples"],
                         [{"en": "We check in at 3.", "cn": "我们三点办理入住。"}])
        self.assertEqual(day["words"][0]["word"], "reservation")

    def test_update_phrase_and_delete(self):
        resp = self.client.put("/api/v1/admin/phrase/11", headers=ADMIN_KEY, json={
            "phrase": "check into", "meaning": "登记入住", "explanation": "强调动作",
            "examples": [{"en": "We check into the hotel.", "cn": "我们入住酒店。"}],
            "source": "场景编写",
        })
        self.assertEqual(resp.status_code, 200)
        db = self.SessionLocal()
        row = db.query(Phrase).get(11)
        self.assertEqual(row.phrase, "check into")
        self.assertEqual(row.example_1, "We check into the hotel.")
        self.assertIsNone(row.example_2)
        db.close()

        self.assertEqual(self.client.delete("/api/v1/admin/phrase/11", headers=ADMIN_KEY).status_code, 200)
        db = self.SessionLocal()
        self.assertIsNone(db.query(Phrase).get(11))
        db.close()

    def test_add_word(self):
        resp = self.client.post("/api/v1/admin/content/1/word", headers=ADMIN_KEY, json={
            "word": "itinerary", "phonetic": "/aɪˈtɪnərəri/", "part_of_speech": "n.",
            "meaning": "行程", "example": "Check your itinerary.", "example_cn": "看看你的行程。",
        })
        self.assertEqual(resp.status_code, 200)
        db = self.SessionLocal()
        row = db.query(Word).filter(Word.word == "itinerary").first()
        self.assertIsNotNone(row)
        db.close()

    def test_update_day_meta(self):
        target = (date.today() + timedelta(days=1)).isoformat()
        resp = self.client.put(f"/api/v1/admin/content/day/{target}", headers=ADMIN_KEY,
                               json={"introduction": "新介绍", "status": "scheduled"})
        self.assertEqual(resp.status_code, 200)
        day = self.client.get(f"/api/v1/admin/content/day/{target}", headers=ADMIN_KEY).json()
        self.assertEqual(day["introduction"], "新介绍")

    # ---------- 替换预览 ----------

    def test_preview_generates_without_writing(self):
        target = date.today() + timedelta(days=10)
        payload = make_day_payload(target)
        with patch("app.utils.content_gen._chat",
                   new=AsyncMock(return_value=json.dumps(payload, ensure_ascii=False))):
            job = self._start_and_wait(f"/api/v1/admin/generate/day/{target.isoformat()}/preview")

        self.assertEqual(job["status"], "done", job.get("error"))
        draft = job["result"]
        self.assertEqual(len(draft["phrases"]), 10)
        self.assertEqual(len(draft["words"]), 10)
        # 不落库：当天仍无内容
        self.assertEqual(self.client.get(
            f"/api/v1/admin/content/day/{target.isoformat()}", headers=ADMIN_KEY).status_code, 404)

    def test_apply_merges_kept_old_and_adopted_new(self):
        target = (date.today() + timedelta(days=1)).isoformat()
        # 预览生成
        payload = make_day_payload(date.today() + timedelta(days=1), phrase_text="state your case")
        with patch("app.utils.content_gen._chat",
                   new=AsyncMock(return_value=json.dumps(payload, ensure_ascii=False))):
            draft = self._start_and_wait(f"/api/v1/admin/generate/day/{target}/preview")["result"]

        # 勾选：旧短语保留 id=11（check in），新短语只采用前 3 条；单词全换
        resp = self.client.post(f"/api/v1/admin/content/day/{target}/apply", headers=ADMIN_KEY, json={
            "keep_phrase_ids": [11],
            "new_phrases": draft["phrases"][:3],
            "keep_word_ids": [],
            "new_words": draft["words"][:5],
            "introduction": "换掉的介绍",
        })
        self.assertEqual(resp.status_code, 200, resp.text)
        self.assertEqual(resp.json()["kept_phrases"], 1)
        self.assertEqual(resp.json()["added_phrases"], 3)
        self.assertEqual(resp.json()["added_words"], 5)

        live = self.client.get(f"/api/v1/admin/content/day/{target}", headers=ADMIN_KEY).json()
        self.assertIsNone(live["introduction"])
        self.assertEqual(len(live["phrases"]), 1)
        revision = self.client.get(f"/api/v1/admin/content/revisions/{resp.json()['revision_id']}", headers=ADMIN_KEY).json()
        self.assertEqual(revision["status"], "pending")
        day = revision["content"]
        self.assertEqual(day["introduction"], "换掉的介绍")
        phrases = [p["phrase"] for p in day["phrases"]]
        self.assertEqual(len(phrases), 4)
        self.assertIn("check in", phrases)      # 保留的旧短语
        self.assertIn("state your case", phrases)  # 采纳的新短语
        self.assertEqual(len(day["words"]), 5)

    def test_apply_rejects_empty_merge(self):
        target = (date.today() + timedelta(days=1)).isoformat()
        resp = self.client.post(f"/api/v1/admin/content/day/{target}/apply", headers=ADMIN_KEY, json={})
        self.assertEqual(resp.status_code, 400)

    # ---------- 干扰项 ----------

    def test_list_edit_delete_distractors(self):
        resp = self.client.get("/api/v1/admin/distractors", headers=ADMIN_KEY, params={"content_id": 1})
        self.assertEqual(resp.status_code, 200)
        items = resp.json()["items"]
        self.assertEqual(len(items), 1)
        entry = items[0]
        self.assertEqual(entry["question_type"], "phrase_meaning_choice")
        self.assertEqual(entry["item_type"], "phrase")
        self.assertEqual(entry["item_text"], "check in")
        self.assertEqual(entry["distractors"][0], "办理退房")

        resp = self.client.put("/api/v1/admin/distractors/31", headers=ADMIN_KEY,
                               json={"distractors": ["退房", "订房", "查房"]})
        self.assertEqual(resp.status_code, 200)
        db = self.SessionLocal()
        self.assertEqual(json.loads(db.query(DistractorCache).get(31).distractors_json), ["退房", "订房", "查房"])
        db.close()

        self.assertEqual(self.client.delete("/api/v1/admin/distractors/31", headers=ADMIN_KEY).status_code, 200)
        resp = self.client.get("/api/v1/admin/distractors", headers=ADMIN_KEY, params={"content_id": 1})
        self.assertEqual(resp.json()["items"], [])


class DailyContentContractTest(unittest.IsolatedAsyncioTestCase):
    def test_validator_requires_ten_phrases_and_ten_words(self):
        from app.utils.content_gen import validate_day

        target = date.today() + timedelta(days=23)
        payload = make_day_payload(target)
        validate_day(payload)

        for field, count in (("phrases", 9), ("words", 9), ("words", 11)):
            with self.subTest(field=field, count=count):
                malformed = make_day_payload(target)
                template = malformed[field][0]
                malformed[field] = [
                    dict(template, **{field[:-1]: f"item-{index}"})
                    for index in range(count)
                ]
                with self.assertRaisesRegex(ValueError, f"{field} 必须 10"):
                    validate_day(malformed)

    def test_default_and_custom_prompts_receive_authoritative_counts(self):
        from app.utils.content_gen import build_prompt

        target = date.today() + timedelta(days=24)
        prompt, _ = build_prompt(None, target)
        self.assertIn("phrases：恰好 10 条", prompt)
        self.assertIn("words：恰好 10 个", prompt)

        template = "phrases={phrase_count}; words={word_count}; theme={sub_zh}"
        with patch("app.utils.content_gen.get_setting", return_value=template):
            custom, _ = build_prompt(None, target)
        self.assertIn("phrases=10; words=10;", custom)
        self.assertNotIn("{phrase_count}", custom)
        self.assertNotIn("{word_count}", custom)

    async def test_generate_retries_old_twenty_word_output(self):
        from app.utils.content_gen import generate_day_content

        target = date.today() + timedelta(days=25)
        stale = make_day_payload(target)
        stale_words = []
        for index in range(20):
            word = dict(stale["words"][index % 10])
            word["word"] = f"stale-word-{index}"
            stale_words.append(word)
        stale["words"] = stale_words
        fresh = make_day_payload(target)
        cfg = type("Cfg", (), {"base_url": "x", "api_key": "k", "model": "m", "temperature": 0.8})()

        with patch("app.utils.content_gen.resolve_provider", return_value=cfg), \
             patch("app.utils.content_gen.get_setting", return_value=None), \
             patch("app.utils.content_gen._all_phrase_set", return_value=set()), \
             patch("app.utils.content_gen._recent_phrase_list", return_value=[]), \
             patch(
                 "app.utils.content_gen._chat",
                 new=AsyncMock(side_effect=[
                     json.dumps(stale, ensure_ascii=False),
                     json.dumps(fresh, ensure_ascii=False),
                 ]),
             ) as mocked:
            day = await generate_day_content(None, target)

        self.assertEqual(mocked.await_count, 2)
        retry_message = mocked.await_args_list[-1].args[1][-1]["content"]
        self.assertIn("words 必须 10 个，得到 20", retry_message)
        self.assertEqual(len(day["words"]), 10)


class DuplicateExclusionTest(unittest.IsolatedAsyncioTestCase):
    async def test_generate_rejects_duplicates_against_history(self):
        from app.utils.content_gen import generate_day_content, build_prompt, normalize_text
        from app.utils.provider import ProviderError
        from tests.test_admin_content_ai import make_day_payload

        target = date.today() + timedelta(days=25)
        bad = make_day_payload(target, phrase_text="show me the money")  # 与"往期"重复
        good = make_day_payload(target, phrase_text="brand new phrase")

        calls = {"n": 0}

        async def fake_chat(cfg, messages, on_progress=None):
            calls["n"] += 1
            if "往期" in messages[0]["content"] and "show me the money" in messages[0]["content"]:
                pass  # 禁用表已注入
            return json.dumps(bad if calls["n"] == 1 else good, ensure_ascii=False)

        with patch("app.utils.content_gen._chat", new=fake_chat):
            with patch("app.utils.content_gen._all_phrase_set",
                       return_value={normalize_text("show me the money")}):
                day = await generate_day_content(None, target)
        self.assertEqual(calls["n"], 2)  # 第一次因重复被拒 → 重试
        self.assertEqual(day["phrases"][0]["phrase"], "brand new phrase")

        # 提示词确实带禁用表
        prompt, _ = build_prompt(None, target, exclude_phrases={"show me the money"})
        self.assertIn("严禁再用", prompt)
        self.assertIn("show me the money", prompt)

    async def test_prompt_exclusion_is_recent_only_validation_is_full(self):
        """提示词只带近期禁用表（封 token），重复校验仍对全量短语做。"""
        from app.utils.content_gen import generate_day_content, normalize_text
        from tests.test_admin_content_ai import make_day_payload

        target = date.today() + timedelta(days=26)
        recent_payload = make_day_payload(target, phrase_text="recent old phrase")
        old_payload = make_day_payload(target, phrase_text="ancient old phrase")

        async def fake_chat(cfg, messages, on_progress=None):
            # 第一次返回"很久以前的短语"（不在近期禁用表里，但在全量集合里）
            return json.dumps(old_payload if "ancient" not in messages[-1].get("content", "") else recent_payload, ensure_ascii=False)

        with patch("app.utils.content_gen._chat", new=fake_chat), \
             patch("app.utils.content_gen._recent_phrase_list", return_value=["recent old phrase"]), \
             patch("app.utils.content_gen._all_phrase_set",
                   return_value={normalize_text("ancient old phrase")}):
            day = await generate_day_content(None, target)
        self.assertEqual(day["phrases"][0]["phrase"], "recent old phrase")

    async def test_second_loop_generates_and_preserves_non_duplicate_subtheme(self):
        """第 2 轮起注入同大类已用小主题、拒绝重名并保留 AI 新拟的小主题名。"""
        from app.models.content_revision import ContentRevision
        from app.utils.content_gen import build_prompt, generate_day_content

        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)
        Base.metadata.create_all(bind=engine)
        db = Session()
        try:
            db.add(DailyContent(
                date=date(2026, 10, 28),
                theme_zh="机场值机",
                theme_en="Airport Check-in",
                category="travel",
                category_zh="旅行出行",
                status="published",
            ))
            db.add(ContentRevision(
                id="rev-travel-draft",
                target_date=date(2026, 12, 7),
                base_hash="hash-1",
                status="pending",
                payload_json=json.dumps({
                    "category": "travel",
                    "theme_zh": "机场问路",
                    "theme_en": "Airport Directions",
                }, ensure_ascii=False),
            ))
            db.commit()

            # 第 1 轮未冲突：保留静态轮转名
            first_prompt, first_meta = build_prompt(db, date(2026, 11, 7))
            self.assertFalse(first_meta["dynamic_theme"])
            self.assertIn("酒店入住", first_prompt)

            # 第 2 轮旅行大类：启用动态小主题并带入已发布 + 待审核同大类禁用列表
            target = date(2026, 11, 27)
            second_prompt, second_meta = build_prompt(db, target)
            self.assertTrue(second_meta["dynamic_theme"])
            self.assertIn("机场值机（Airport Check-in）", second_prompt)
            self.assertIn("机场问路（Airport Directions）", second_prompt)

            dup_payload = make_day_payload(target, phrase_text="drop your bag")
            dup_payload["theme_zh"] = "机场值机"
            dup_payload["theme_en"] = "Airport Check-in"

            fresh_payload = make_day_payload(target, phrase_text="ask for upgrade")
            fresh_payload["theme_zh"] = "行李托运与升舱"
            fresh_payload["theme_en"] = "Baggage Drop & Upgrades"

            cfg = type("Cfg", (), {"base_url": "x", "api_key": "k", "model": "m", "temperature": 0.8})()
            with patch("app.utils.content_gen.resolve_provider", return_value=cfg), \
                 patch("app.utils.content_gen.get_setting", return_value=None), \
                 patch(
                     "app.utils.content_gen._chat",
                     new=AsyncMock(side_effect=[
                         json.dumps(dup_payload, ensure_ascii=False),
                         json.dumps(fresh_payload, ensure_ascii=False),
                     ]),
                 ) as mocked:
                day = await generate_day_content(db, target)

            self.assertEqual(mocked.await_count, 2)
            retry_msg = mocked.await_args_list[-1].args[1][-1]["content"]
            self.assertIn("小主题与往期重复", retry_msg)
            self.assertEqual(day["theme_zh"], "行李托运与升舱")
            self.assertEqual(day["theme_en"], "Baggage Drop & Upgrades")
            self.assertEqual(day["category"], "travel")
            self.assertEqual(day["category_zh"], "旅行出行")
        finally:
            db.close()


class ExamplesCleanTest(unittest.TestCase):
    def test_normalize_day_fixes_examples_shapes(self):
        from app.utils.content_gen import normalize_day
        day = {
            "phrases": [
                {"phrase": "make your point.", "examples": {"en": "Make your point.", "cn": "说清楚。"}},
                {"phrase": "talk it through", "examples": ["Just talk it through."]},
            ],
            "words": [],
        }
        out = normalize_day(day)
        self.assertEqual(out["phrases"][0]["phrase"], "make your point")
        self.assertEqual(out["phrases"][0]["examples"], [{"en": "Make your point.", "cn": "说清楚。"}])
        self.assertEqual(out["phrases"][1]["examples"], [{"en": "Just talk it through.", "cn": ""}])

    def test_normalize_day_repairs_non_list_containers(self):
        from app.utils.content_gen import normalize_day
        out = normalize_day({"phrases": {"bad": 1}, "words": "nope"})
        self.assertEqual(out["phrases"], [])
        self.assertEqual(out["words"], [])


class ContextMeaningsCleanTest(unittest.TestCase):
    def test_clean_context_meanings_handles_dirty_shapes(self):
        from app.utils.content_gen import _clean_context_meanings
        # dict 形状 → 包成 list
        self.assertEqual(
            _clean_context_meanings({"context": "酒店", "meaning": "预订"}),
            [{"context": "酒店", "meaning": "预订"}])
        # 字符串条目 / 缺字段 → 丢弃；带 example → 保留
        self.assertEqual(
            _clean_context_meanings(["机场:值机", {"context": "酒店", "meaning": "预订", "example": "a room"}, {"context": "只语境"}]),
            [{"context": "酒店", "meaning": "预订", "example": "a room"}])
        # 超量截断到 2 条
        many = [{"context": f"c{i}", "meaning": "m"} for i in range(5)]
        self.assertEqual(len(_clean_context_meanings(many)), 2)
        self.assertEqual(_clean_context_meanings(None), [])
        self.assertEqual(_clean_context_meanings("机场:值机"), [])


class ContentGenChatTest(unittest.IsolatedAsyncioTestCase):
    """流式调用与回退逻辑"""

    def test_iter_sse_pieces(self):
        from app.utils.provider import iter_sse_pieces, ProviderError
        lines = [
            ': keep-alive 注释行应被忽略',
            'data: {"choices":[{"delta":{"reasoning_content":"thinking..."}}]}',
            'data: {"choices":[{"delta":{"role":"assistant"}}]}',
            'data: {"choices":[{"delta":{"content":"abc"}}]}',
            'data: {"choices":[{"delta":{"content":"def"}}]}',
            'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
            'data: [DONE]',
            'data: {"choices":[{"delta":{"content":"不应变出来"}}]}',
        ]
        pieces = list(iter_sse_pieces(lines))
        self.assertEqual(pieces, [("abc", None), ("def", None), ("", "stop")])

        # 网关脏数据防御：纯字符串 data、choices 缺失/非列表都应被跳过
        dirty = [
            'data: "plain string"',
            'data: {"error": {"message": "Invalid API key"}}',
            'data: {"choices": "not-a-list"}',
            'data: {"choices": ["not-a-dict"]}',
            'data: {}',
        ]
        with self.assertRaises(ProviderError) as ctx:
            list(iter_sse_pieces(dirty))
        self.assertIn("Invalid API key", str(ctx.exception))
        self.assertEqual(list(iter_sse_pieces(dirty[:1] + dirty[2:])), [])

    async def test_chat_falls_back_to_non_stream_on_stream_error(self):
        from app.utils.content_gen import _chat
        from app.utils.provider import ProviderError

        cfg = type("Cfg", (), {"base_url": "x", "api_key": "k", "model": "m", "temperature": 0.8})()
        with patch("app.utils.content_gen.chat_completion_stream",
                   new=AsyncMock(side_effect=ProviderError("模型返回空内容（finish_reason=length）"))), \
             patch("app.utils.content_gen.chat_completion", new=AsyncMock(return_value="ok")):
            self.assertEqual(await _chat(cfg, []), "ok")

    async def test_chat_does_not_fallback_on_auth_error(self):
        from app.utils.content_gen import _chat
        from app.utils.provider import ProviderError

        cfg = type("Cfg", (), {"base_url": "x", "api_key": "k", "model": "m", "temperature": 0.8})()
        with patch("app.utils.content_gen.chat_completion_stream",
                   new=AsyncMock(side_effect=ProviderError("上游返回 401：Invalid API key"))), \
             patch("app.utils.content_gen.chat_completion", new=AsyncMock(return_value="不应被调用")) as fb:
            with self.assertRaises(ProviderError):
                await _chat(cfg, [])
        fb.assert_not_awaited()

    async def test_generate_day_content_reports_progress(self):
        from app.utils.content_gen import generate_day_content
        from tests.test_admin_content_ai import make_day_payload

        target = date.today() + timedelta(days=20)
        payload = json.dumps(make_day_payload(target), ensure_ascii=False)
        seen = []

        async def fake_chat(cfg, messages, on_progress=None):
            for pct in (10, 40, 80):
                on_progress and on_progress(pct)
                seen.append(pct)
            return payload

        with patch("app.utils.content_gen._chat", new=fake_chat):
            day = await generate_day_content(None, target)
        self.assertEqual(len(day["phrases"]), 10)
        self.assertEqual(len(day["words"]), 10)
        self.assertEqual(seen, [10, 40, 80])

    async def test_generate_day_content_ends_transaction_before_llm_wait(self):
        from app.utils.content_gen import generate_day_content

        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
        Base.metadata.create_all(bind=engine)
        target = date.today() + timedelta(days=26)
        payload = json.dumps(make_day_payload(target), ensure_ascii=False)
        rollback_count_during_chat = []

        with SessionLocal() as db:
            orig_rollback = db.rollback
            calls = {"n": 0}

            def spy_rollback():
                calls["n"] += 1
                return orig_rollback()

            db.rollback = spy_rollback

            async def fake_chat(cfg, messages, on_progress=None):
                rollback_count_during_chat.append(calls["n"])
                return payload

            with patch("app.utils.content_gen._chat", new=fake_chat):
                day = await generate_day_content(db, target, difficulty="beginner")

        engine.dispose()
        self.assertGreaterEqual(rollback_count_during_chat[0], 1)
        self.assertEqual(day["difficulty"], "beginner")

    async def test_generate_category_image_ends_transaction_before_provider_wait(self):
        with tempfile.TemporaryDirectory() as tmp:
            engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
            SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
            Base.metadata.create_all(bind=engine)
            rollback_count_during_gen = []
            cfg = type("ImgCfg", (), {"enabled": True, "api_key": "k", "base_url": "https://img.example", "model": "wan", "size": ""})()

            with SessionLocal() as db:
                orig_rollback = db.rollback
                calls = {"n": 0}

                def spy_rollback():
                    calls["n"] += 1
                    return orig_rollback()

                db.rollback = spy_rollback

                async def fake_generate_image(prompt, provider_cfg):
                    rollback_count_during_gen.append(calls["n"])
                    return PNG_BYTES, "image/png"

                with patch.object(image_gen, "resolve_image_provider", return_value=cfg), \
                     patch.object(image_gen, "generate_image", new=fake_generate_image), \
                     patch.object(image_gen, "store_image", return_value="cat-life.png"):
                    ok = await image_gen.generate_category_image(db, "life", force=True)

            engine.dispose()
            self.assertTrue(ok)
            self.assertGreaterEqual(rollback_count_during_gen[0], 1)


if __name__ == "__main__":
    unittest.main()
