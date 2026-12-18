"""Tests for theme image generation via an OpenAI-compatible /images/generations provider.

No real paid call is made: the provider transport is mocked throughout.
"""
import asyncio
import base64
import io
import json
import os
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "sqlite://")
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401,E402
from app.database import Base, get_db  # noqa: E402
from app.models.app_setting import AppSetting  # noqa: E402
from app.models.content_revision import ContentRevision  # noqa: E402
from app.models.daily import DailyContent  # noqa: E402
from app.routers import daily  # noqa: E402
from app.schemas.daily import ContentImport, DailyContentOut  # noqa: E402
from app.utils import gen_jobs, image_gen, oss  # noqa: E402
from app.utils.content_store import upsert_day_content  # noqa: E402
from app.utils.provider import resolve_image_provider  # noqa: E402

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aO1QAAAAASUVORK5CYII="
)
PNG_B64 = base64.b64encode(PNG).decode("ascii")


def _settings(tempdir: str, **overrides) -> SimpleNamespace:
    values = dict(
        GLM_API_KEY="", GLM_API_BASE="https://chat.example/v1", GLM_MODEL="glm-4.7",
        DEEPSEEK_API_KEY="", DEEPSEEK_API_URL="https://api.deepseek.com/v1",
        IMAGE_API_BASE="", IMAGE_API_KEY="", IMAGE_MODEL="wan2.7-image-pro",
        IMAGE_SIZE="", IMAGE_ENABLED=False,
        GEMINI_PROXY="",
        DAILY_IMAGE_DIR=tempdir,
        OSS_BUCKET="", OSS_ENDPOINT="", OSS_ACCESS_KEY_ID="", OSS_ACCESS_KEY_SECRET="",
    )
    values.update(overrides)
    return SimpleNamespace(**values)


class ImageGenerationTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        # provider/oss 与 image_gen 各自 import 了 get_settings，统一替换
        self.settings = _settings(self.directory.name)
        for module in ("app.utils.provider", "app.utils.image_gen", "app.utils.oss"):
            patcher = patch(f"{module}.get_settings", return_value=self.settings)
            patcher.start()
            self.addCleanup(patcher.stop)
        # 大类图探测有进程内 TTL 缓存，跨测试必须清掉（settings/目录逐测试更换）
        image_gen.invalidate_category_cache()
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False},
                                    poolclass=StaticPool)
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine)
        self.db = self.sessions()
        self.addCleanup(self.db.close)
        self.content = DailyContent(id=7, date=date(2020, 1, 1), theme_zh="旅行", theme_en="Travel",
                                    category="travel", category_zh="旅行", status="published")
        self.db.add(self.content)
        self.db.commit()

    def _enable_image(self, **overrides):
        for key, value in overrides.items():
            setattr(self.settings, key, value)
        self.settings.IMAGE_ENABLED = True
        self.settings.IMAGE_API_KEY = "private-image-key"

    def test_prompt_keeps_topic_and_category_scenes_distinct(self):
        prompt = image_gen.build_prompt("点咖啡", "Ordering at a Cafe", "life")
        self.assertIn("Ordering at a Cafe", prompt)
        self.assertIn("No text", prompt)
        scenes = {image_gen.build_prompt("", "", key, fallback=True) for key in image_gen.CATEGORY_SCENES}
        self.assertEqual(len(scenes), 10)

    def test_image_provider_inherits_chat_credentials_by_default(self):
        self.settings.GLM_API_KEY = "chat-key"
        cfg = resolve_image_provider(self.db)
        self.assertEqual(cfg.api_key, "chat-key")
        self.assertEqual(cfg.base_url, "https://chat.example/v1")
        self.assertEqual(cfg.model, "wan2.7-image-pro")
        self.assertFalse(cfg.enabled)
        self.assertEqual(cfg.sources["api_key"], "inherit")
        self.assertEqual(cfg.sources["enabled"], "default")
        # env 显式配置优先于继承；DB 覆盖优先于 env
        self.settings.IMAGE_API_KEY = "image-key"
        self.settings.IMAGE_ENABLED = True
        cfg = resolve_image_provider(self.db)
        self.assertEqual((cfg.api_key, cfg.sources["api_key"]), ("image-key", "env"))
        self.assertTrue(cfg.enabled)
        self.db.add(AppSetting(key="image.model", value="cogview-4"))
        self.db.commit()
        cfg = resolve_image_provider(self.db)
        self.assertEqual((cfg.model, cfg.sources["model"]), ("cogview-4", "db"))
        self.assertTrue(image_gen.image_generation_enabled(self.db))

    async def test_images_generations_request_shape_and_url_download(self):
        self._enable_image()
        requests = []

        def handle(request):
            requests.append(request)
            if request.url.path.endswith("/images/generations"):
                self.assertEqual(request.headers["authorization"], "Bearer private-image-key")
                return httpx.Response(200, json={
                    "data": [{"url": "https://cdn.example/images/test.png?sig=signed"}],
                })
            self.assertNotIn("authorization", request.headers)
            return httpx.Response(200, content=PNG, headers={"Content-Type": "image/png"})

        factory = httpx.AsyncClient
        with patch.object(image_gen.httpx, "AsyncClient",
                          side_effect=lambda **kw: factory(transport=httpx.MockTransport(handle), **kw)):
            data, media_type = await image_gen.generate_image("cafe")
        self.assertEqual((data, media_type), (PNG, "image/png"))
        self.assertEqual(len(requests), 2)
        body = requests[0].read()
        self.assertIn(b'"model": "wan2.7-image-pro"', body)
        self.assertIn(b'"prompt": "cafe"', body)
        self.assertNotIn(b'"size"', body)  # size 未配置时不传

    async def test_b64_response_path_and_size_parameter(self):
        self._enable_image(IMAGE_SIZE="1792*1024")
        seen = {}

        def handle(request):
            seen["body"] = request.read()
            return httpx.Response(200, json={"data": [{"b64_json": PNG_B64}]})

        factory = httpx.AsyncClient
        with patch.object(image_gen.httpx, "AsyncClient",
                          side_effect=lambda **kw: factory(transport=httpx.MockTransport(handle), **kw)):
            data, media_type = await image_gen.generate_image("cafe")
        self.assertEqual((data, media_type), (PNG, "image/png"))
        self.assertIn(b'"size": "1792x1024"', seen["body"])  # 「*」归一化为「x」

    async def test_payment_error_is_sanitized_and_not_retried(self):
        self._enable_image()

        def handle(request):
            return httpx.Response(402, text="private-image-key balance issue")

        factory = httpx.AsyncClient
        with patch.object(image_gen.httpx, "AsyncClient",
                          side_effect=lambda **kw: factory(transport=httpx.MockTransport(handle), **kw)) as _:
            with self.assertRaisesRegex(image_gen.ImageGenerationError, "额度/权限"):
                await image_gen.generate_image("cafe")

    async def test_dashscope_native_protocol_for_wan_models(self):
        """dashscope 域名自动走百炼原生 multimodal-generation（万相系列的实际端点）。"""
        self._enable_image()
        self.settings.GLM_API_BASE = "https://dashscope.aliyuncs.com/compatible-mode/v1"
        seen = {}

        def handle(request):
            if request.method == "POST":
                seen["url"] = str(request.url)
                seen["body"] = request.read()
                return httpx.Response(200, json={
                    "output": {"choices": [{"finish_reason": "stop", "message": {
                        "content": [{"image": "https://dashscope-result.example/ok.png", "type": "image"}],
                    }}]},
                    "usage": {"image_count": 1},
                })
            return httpx.Response(200, content=PNG, headers={"Content-Type": "image/png"})

        factory = httpx.AsyncClient
        with patch.object(image_gen.httpx, "AsyncClient",
                          side_effect=lambda **kw: factory(transport=httpx.MockTransport(handle), **kw)):
            data, media_type = await image_gen.generate_image("cafe")
        self.assertEqual((data, media_type), (PNG, "image/png"))
        self.assertTrue(seen["url"].startswith(
            "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"))
        self.assertIn(b'"watermark": false', seen["body"])
        self.assertIn(b'"model": "wan2.7-image-pro"', seen["body"])
        self.assertIn(b'"text": "cafe"', seen["body"])
        self.assertNotIn(b'"size"', seen["body"])  # 未配置尺寸时不传（用默认 2K）

    async def test_dashscope_size_uses_native_separator(self):
        self._enable_image()
        self.settings.GLM_API_BASE = "https://dashscope.aliyuncs.com/compatible-mode/v1"
        self.settings.IMAGE_SIZE = "1792x1024"
        seen = {}

        def handle(request):
            if request.method == "POST":
                seen["body"] = request.read()
                return httpx.Response(200, json={
                    "output": {"choices": [{"message": {"content": [
                        {"image": "https://dashscope-result.example/ok.png", "type": "image"}]}}]}})
            return httpx.Response(200, content=PNG, headers={"Content-Type": "image/png"})

        factory = httpx.AsyncClient
        with patch.object(image_gen.httpx, "AsyncClient",
                          side_effect=lambda **kw: factory(transport=httpx.MockTransport(handle), **kw)):
            await image_gen.generate_image("cafe")
        # 原生 API 像素分隔符是 *
        self.assertIn(b'"size": "1792*1024"', seen["body"])

    async def test_download_rejects_non_https_and_large_files(self):
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200, content=PNG))) as client:
            with self.assertRaisesRegex(image_gen.ImageGenerationError, "https"):
                await image_gen._download(client, "http://cdn.example/images/test.png")
            with patch.object(image_gen, "MAX_IMAGE_BYTES", 4):
                with self.assertRaisesRegex(image_gen.ImageGenerationError, "size"):
                    await image_gen._download(client, "https://cdn.example/large.png")

    async def test_timeout_is_bounded(self):
        self._enable_image()
        with patch.object(image_gen, "_generate", new=AsyncMock(side_effect=asyncio.TimeoutError())):
            with self.assertRaisesRegex(image_gen.ImageGenerationError, "timed out"):
                await image_gen.generate_image("cafe")

    async def test_disabled_generation_never_touches_provider_or_db(self):
        self.settings.IMAGE_ENABLED = False
        with patch.object(image_gen, "generate_image", new=AsyncMock()) as request:
            self.assertFalse(await image_gen.generate_content_image(self.db, self.content))
        request.assert_not_awaited()

    async def test_persists_versioned_image_and_skips_duplicate_generation(self):
        self._enable_image()
        with patch.object(image_gen, "generate_image", new=AsyncMock(return_value=(PNG, "image/png"))) as request:
            self.assertTrue(await image_gen.generate_content_image(self.db, self.content))
            self.db.refresh(self.content)
            self.assertTrue((Path(self.directory.name) / self.content.image_path).is_file())
            self.assertIn(self.content.image_path, DailyContentOut.model_validate(self.content).image_url)
            self.assertTrue(await image_gen.generate_content_image(self.db, self.content))
        self.assertEqual(request.await_count, 1)

    async def test_old_theme_response_cannot_overwrite_changed_content(self):
        self._enable_image()

        async def change_theme(_prompt, _cfg=None):
            other = self.sessions()
            other.query(DailyContent).filter_by(id=7).update({"theme_en": "New theme"})
            other.commit()
            other.close()
            return PNG, "image/png"

        with patch.object(image_gen, "generate_image", side_effect=change_theme):
            self.assertFalse(await image_gen.generate_content_image(self.db, self.content))
        self.db.refresh(self.content)
        self.assertIsNone(self.content.image_path)

    async def test_failed_generation_keeps_content_usable(self):
        self._enable_image()
        with patch.object(image_gen, "generate_image", new=AsyncMock(
            side_effect=image_gen.ImageGenerationError("provider failure"),
        )):
            self.assertFalse(await image_gen.generate_content_image(self.db, self.content))
        self.assertEqual(self.db.query(DailyContent).count(), 1)
        self.assertIsNone(self.content.image_path)

    def _revision(self, revision_id="revision-1", status="pending"):
        payload = ContentImport(
            date="2020-01-02", theme_zh="机场值机", theme_en="Airport Check-in",
            category="travel", category_zh="旅行", phrases=[], words=[],
        )
        revision = ContentRevision(
            id=revision_id, target_date=payload.date, payload_json=payload.model_dump_json(),
            base_hash="absent", status=status,
        )
        self.db.add(revision)
        self.db.commit()
        return revision

    async def test_rejected_revision_never_calls_image_provider(self):
        self._enable_image()
        revision = self._revision(status="rejected")
        with patch.object(image_gen, "generate_image", new=AsyncMock()) as request:
            self.assertFalse(await image_gen.generate_revision_image(self.db, revision))
        request.assert_not_awaited()
        self.assertIsNone(revision.image_path)

    async def test_revision_image_uses_draft_theme_and_serves_only_current_association(self):
        self._enable_image()
        revision = self._revision()
        with patch.object(image_gen, "generate_image", new=AsyncMock(return_value=(PNG, "image/png"))) as request:
            self.assertTrue(await image_gen.generate_revision_image(self.db, revision))
        self.db.refresh(revision)
        self.assertIn("Airport Check-in", request.await_args.args[0])
        stored = (Path(self.directory.name) / revision.image_path).read_bytes()

        app = FastAPI()
        app.include_router(daily.router, prefix="/api/v1/daily")
        app.dependency_overrides[get_db] = lambda: self.db
        url = f"/api/v1/daily/revision-image/{revision.id}/{revision.image_path}"
        with patch.object(daily, "settings", self.settings), TestClient(app) as client:
            response = client.get(url)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.content, stored)
            self.assertIn("immutable", response.headers["cache-control"])
            self.assertEqual(client.get(url.replace(revision.image_path, "invalid.png")).status_code, 404)
            revision.image_path = None
            self.db.commit()
            self.assertEqual(client.get(url).status_code, 404)

    async def test_revision_image_late_result_discards_theme_and_manual_changes(self):
        self._enable_image()
        for revision_id, change in (
            ("theme-race", lambda db: db.query(ContentRevision).filter_by(id="theme-race").update({
                "payload_json": ContentImport(
                    date="2020-01-02", theme_zh="新主题", theme_en="New Theme",
                    category="travel", category_zh="旅行", phrases=[], words=[],
                ).model_dump_json(),
            })),
            ("manual-race", lambda db: db.query(ContentRevision).filter_by(id="manual-race").update({
                "image_path": "manual.webp",
            })),
        ):
            with self.subTest(revision_id=revision_id):
                revision = self._revision(revision_id)

                async def change_revision(_prompt, _cfg=None):
                    other = self.sessions()
                    change(other)
                    other.commit()
                    other.close()
                    return PNG, "image/png"

                with patch.object(image_gen, "generate_image", side_effect=change_revision):
                    self.assertFalse(await image_gen.generate_revision_image(self.db, revision))
                self.db.expire_all()
                current = self.db.get(ContentRevision, revision_id)
                self.assertEqual(current.image_path, "manual.webp" if revision_id == "manual-race" else None)

    async def test_revision_image_late_publish_only_fills_matching_empty_live_cover(self):
        self._enable_image()
        revision = self._revision(status="released")
        revision.content_id = self.content.id
        self.content.theme_zh = "机场值机"
        self.content.theme_en = "Airport Check-in"
        self.db.commit()
        with patch.object(image_gen, "generate_image", new=AsyncMock(return_value=(PNG, "image/png"))):
            self.assertTrue(await image_gen.generate_revision_image(self.db, revision))
        self.db.expire_all()
        self.assertEqual(self.db.get(DailyContent, self.content.id).image_path, revision.image_path)

        revision = self.db.get(ContentRevision, revision.id)
        revision.image_path = None
        self.content = self.db.get(DailyContent, self.content.id)
        self.content.image_path = "manual.webp"
        self.db.commit()
        with patch.object(image_gen, "generate_image", new=AsyncMock(return_value=(PNG, "image/png"))):
            self.assertTrue(await image_gen.generate_revision_image(self.db, revision))
        self.db.expire_all()
        self.assertEqual(self.db.get(DailyContent, self.content.id).image_path, "manual.webp")

        revision = self.db.get(ContentRevision, revision.id)
        revision.image_path = None
        self.content = self.db.get(DailyContent, self.content.id)
        self.content.image_path = None
        self.content.theme_en = "Different Live Theme"
        self.db.commit()
        with patch.object(image_gen, "generate_image", new=AsyncMock(return_value=(PNG, "image/png"))):
            self.assertTrue(await image_gen.generate_revision_image(self.db, revision))
        self.db.expire_all()
        self.assertIsNone(self.db.get(DailyContent, self.content.id).image_path)

    def test_upsert_retains_same_theme_artwork_but_invalidates_changed_theme(self):
        self.content.image_path = "previous.png"
        self.db.commit()
        payload = dict(date="2020-01-01", theme_zh="旅行", theme_en="Travel", category="travel",
                       category_zh="旅行", phrases=[], words=[])
        upsert_day_content(self.db, ContentImport(**payload))
        self.db.refresh(self.content)
        self.assertEqual(self.content.image_path, "previous.png")
        upsert_day_content(self.db, ContentImport(**{**payload, "theme_en": "New topic"}))
        self.db.refresh(self.content)
        self.assertIsNone(self.content.image_path)

    def test_serves_matching_image_filename_and_preview_after_hide(self):
        filename = image_gen.store_image(PNG, "image/png", kind="daily")
        self.assertTrue(filename.endswith(".webp"))  # 存储前统一压缩为 WebP
        stored = (Path(self.directory.name) / filename).read_bytes()
        self.content.image_path = filename
        self.db.commit()
        app = FastAPI()
        app.include_router(daily.router, prefix="/api/v1/daily")
        app.dependency_overrides[get_db] = lambda: self.db
        with patch.object(daily, "settings", self.settings), TestClient(app) as client:
            url = self.content.image_url
            response = client.get(url)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.content, stored)
            self.assertEqual(response.headers["content-type"], "image/webp")
            self.assertIn("immutable", response.headers["cache-control"])
            self.assertEqual(client.get(url.replace(filename, "invalid.png")).status_code, 404)
            self.assertEqual(client.get("/api/v1/daily/image/999/" + filename).status_code, 404)
            # 未发布课程：文字内容仍由列表/详情端点保护，但管理端 <img> 预览
            # （无法携带鉴权头）要求封面字节可达——文件名 sha256 不可枚举
            self.content.status = "hidden"
            self.db.commit()
            self.assertEqual(client.get(url).status_code, 200)
            # 换一个不匹配的 image_path 后旧 URL 失效
            self.content.image_path = None
            self.db.commit()
            self.assertEqual(client.get(url).status_code, 404)

    def test_category_cover_info_versions_and_invalidates_on_store(self):
        from PIL import Image

        def png_bytes(color) -> bytes:
            buffer = io.BytesIO()
            Image.new("RGB", (16, 16), color).save(buffer, format="PNG")
            return buffer.getvalue()

        image_gen.store_image(png_bytes((255, 0, 0)), "image/png", kind="category", name="travel")
        info1 = image_gen.category_cover_info("travel")
        self.assertEqual(info1[0], "local")
        self.assertTrue(info1[2])
        # TTL 窗口内重复探测命中缓存，返回同一结果
        self.assertEqual(image_gen.category_cover_info("travel"), info1)
        # store_image 覆盖大类图后主动失效缓存 → 新版本号（URL 缓存穿透的依据）
        image_gen.store_image(png_bytes((0, 255, 0)), "image/png", kind="category", name="travel")
        info2 = image_gen.category_cover_info("travel")
        self.assertEqual(info2[0], "local")
        self.assertNotEqual(info2[2], info1[2])
        url = image_gen.category_cover_url("travel")
        self.assertEqual(url, f"/api/v1/daily/category-image/travel?v={info2[2]}")

    def test_category_cover_info_external_overwrite_needs_invalidation(self):
        image_gen.store_image(PNG, "image/png", kind="category", name="travel")
        v1 = image_gen.category_cover_info("travel")[2]
        target = Path(self.settings.DAILY_IMAGE_DIR) / "categories" / "travel.webp"
        # 绕过 store_image 直接覆盖（模拟外部写入/迁移），TTL 内缓存仍读旧值
        target.write_bytes(PNG)
        os.utime(target, ns=(1700000001_000000000, 1700000002_000000000))
        self.assertEqual(image_gen.category_cover_info("travel")[2], v1)
        # 显式失效后立即读到新版本
        image_gen.invalidate_category_cache("travel")
        self.assertNotEqual(image_gen.category_cover_info("travel")[2], v1)

    def test_warm_category_cache_probes_each_category_once(self):
        probed = []

        def fake_probe(category):
            probed.append(category)
            return ("oss", f"https://oss.example/{category}.webp", f"{category}-v")

        with patch.object(image_gen, "_probe_category_cover", side_effect=fake_probe):
            # 重复大类去重；缺失项全部探测并写入缓存
            image_gen.warm_category_cache(["travel", "life", "travel"])
            self.assertEqual(sorted(probed), ["life", "travel"])
            # 预热后读取直接命中缓存，不再触发探测
            self.assertEqual(image_gen.category_cover_info("travel"),
                             ("oss", "https://oss.example/travel.webp", "travel-v"))
            self.assertEqual(sorted(probed), ["life", "travel"])
            # TTL 内二次预热是空操作
            image_gen.warm_category_cache(["travel", "life"])
            self.assertEqual(sorted(probed), ["life", "travel"])
        # 主动失效后，预热只重探失效的大类
        image_gen.invalidate_category_cache("travel")
        with patch.object(image_gen, "_probe_category_cover", side_effect=fake_probe):
            image_gen.warm_category_cache(["travel", "life"])
        self.assertEqual(probed.count("travel"), 2)
        self.assertEqual(probed.count("life"), 1)

    def test_cached_category_snapshot_distinguishes_hit_and_miss(self):
        probed = []

        def fake_probe(category):
            probed.append(category)
            return None if category == "life" else (
                "oss", f"https://oss.example/{category}.webp", f"{category}-v",
            )

        with patch.object(image_gen, "_probe_category_cover", side_effect=fake_probe):
            self.assertEqual(image_gen.cached_category_cover_info("travel"), (False, None))
            travel = image_gen.category_cover_info("travel")
            self.assertEqual(
                image_gen.cached_category_cover_info("travel"),
                (True, travel),
            )
            image_gen.warm_category_cache(["life"])

        self.assertEqual(image_gen.cached_category_cover_info("life"), (True, None))
        self.assertEqual(probed, ["travel", "life"])

    def test_schedule_category_cache_warm_deduplicates_without_blocking(self):
        class FakeFuture:
            def __init__(self):
                self.callback = None

            def add_done_callback(self, callback):
                self.callback = callback

            def exception(self):
                return None

            def finish(self):
                if self.callback:
                    self.callback(self)

        class RecordingExecutor:
            def __init__(self):
                self.calls = []
                self.futures = []

            def submit(self, fn, categories):
                future = FakeFuture()
                self.calls.append((fn, categories))
                self.futures.append(future)
                return future

        executor = RecordingExecutor()
        with patch.object(image_gen, "_category_warm_executor", executor):
            image_gen.schedule_category_cache_warm(["travel", "life", "travel"])
            image_gen.schedule_category_cache_warm(["life", "travel"])
            self.assertEqual(len(executor.calls), 1)
            self.assertEqual(executor.calls[0][1], ("travel", "life"))

            executor.futures[0].finish()
            image_gen.schedule_category_cache_warm(["travel"])
            self.assertEqual(len(executor.calls), 2)
            self.assertEqual(executor.calls[1][1], ("travel",))
            executor.futures[1].finish()

    def test_optimize_image_bounds_dimensions_and_converts_to_webp(self):
        from PIL import Image

        buffer = tempfile.NamedTemporaryFile(suffix=".png", delete=False)
        buffer.close()
        self.addCleanup(lambda: Path(buffer.name).unlink(missing_ok=True))
        Image.new("RGB", (2200, 1400), (255, 120, 90)).save(buffer.name, format="PNG")
        source = Path(buffer.name).read_bytes()
        data, media_type = image_gen.optimize_image(source, "image/png")
        self.assertEqual(media_type, "image/webp")
        self.assertLess(len(data), len(source))
        with Image.open(io.BytesIO(data)) as img:
            self.assertLessEqual(max(img.size), image_gen.OPTIMIZED_MAX_DIM)

    def test_store_image_category_removes_stale_suffix_variants(self):
        # 模拟历史遗留的 6MB PNG：写入后应被 webp 取代并清理
        stale = Path(self.directory.name) / "categories" / "travel.png"
        stale.parent.mkdir(parents=True, exist_ok=True)
        stale.write_bytes(PNG)
        filename = image_gen.store_image(PNG, "image/png", kind="category", name="travel")
        self.assertEqual(filename, "travel.webp")
        self.assertTrue((Path(self.directory.name) / "categories" / "travel.webp").is_file())
        self.assertFalse(stale.exists())

    def test_apply_category_cover_is_idempotent_and_keeps_custom_cover(self):
        image_gen.store_image(PNG, "image/png", kind="category", name="travel")
        self.assertTrue(image_gen.apply_category_cover(self.db, self.content))
        self.db.refresh(self.content)
        first = self.content.image_path
        self.assertTrue(first and first.endswith(".webp"))
        # 已有封面：不覆盖
        self.assertFalse(image_gen.apply_category_cover(self.db, self.content))
        self.db.refresh(self.content)
        self.assertEqual(self.content.image_path, first)
        # overwrite=True 强制覆盖（仍为同一内容寻址文件名）
        self.content.image_path = "custom.webp"
        self.db.commit()
        self.assertTrue(image_gen.apply_category_cover(self.db, self.content, overwrite=True))
        self.db.refresh(self.content)
        self.assertEqual(self.content.image_path, first)

    def test_category_image_endpoint_local_oss_and_404(self):
        filename = image_gen.store_image(PNG, "image/png", kind="category", name="travel")
        stored = (Path(self.directory.name) / "categories" / filename).read_bytes()
        app = FastAPI()
        app.include_router(daily.router, prefix="/api/v1/daily")
        app.dependency_overrides[get_db] = lambda: self.db
        with TestClient(app) as client:
            resp = client.get("/api/v1/daily/category-image/travel")
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.content, stored)
            self.assertIn("max-age", resp.headers["cache-control"])
            self.assertEqual(client.get("/api/v1/daily/category-image/life").status_code, 404)
            self.assertEqual(client.get("/api/v1/daily/category-image/unknown").status_code, 404)

    def test_category_image_endpoint_proxies_oss_bytes(self):
        oss_settings = _settings(self.directory.name,
                                 OSS_BUCKET="forjing", OSS_ENDPOINT="oss.example",
                                 OSS_ACCESS_KEY_ID="ak", OSS_ACCESS_KEY_SECRET="sk")
        calls = []

        def handle(request):
            calls.append(str(request.url))
            return httpx.Response(200, content=PNG)

        factory = httpx.AsyncClient
        with patch("app.utils.oss.get_settings", return_value=oss_settings), \
             patch("app.utils.oss.oss_stat", return_value=(len(PNG), 1700000000)), \
             patch("app.utils.image_gen.oss.oss_configured", return_value=True), \
             patch.object(daily.httpx, "AsyncClient",
                          side_effect=lambda **kw: factory(transport=httpx.MockTransport(handle), **kw)):
            app = FastAPI()
            app.include_router(daily.router, prefix="/api/v1/daily")
            app.dependency_overrides[get_db] = lambda: self.db
            with TestClient(app) as client:
                resp = client.get("/api/v1/daily/category-image/travel")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.content, PNG)  # 服务层只回源字节，不二次转码
        self.assertIn("max-age=600", resp.headers["cache-control"])
        self.assertTrue(calls and "Signature=" in calls[0])

    async def test_generate_category_image_is_idempotent_and_gated(self):
        self.settings.IMAGE_ENABLED = False
        with self.assertRaisesRegex(image_gen.ImageGenerationError, "未启用"):
            await image_gen.generate_category_image(self.db, "travel")
        self._enable_image()
        with patch.object(image_gen, "generate_image", new=AsyncMock(return_value=(PNG, "image/png"))) as gen:
            self.assertTrue(await image_gen.generate_category_image(self.db, "travel"))
            self.assertFalse(await image_gen.generate_category_image(self.db, "travel"))  # 已存在，跳过
        self.assertEqual(gen.await_count, 1)
        self.assertTrue((Path(self.directory.name) / "categories" / "travel.webp").is_file())
        with self.assertRaisesRegex(image_gen.ImageGenerationError, "未知大类"):
            await image_gen.generate_category_image(self.db, "nope")

    def test_daily_image_migration_is_idempotent(self):
        from app import main
        engine = create_engine("sqlite://")
        try:
            with engine.begin() as connection:
                connection.execute(text("CREATE TABLE daily_content (id INTEGER PRIMARY KEY)"))
            with patch.object(main, "engine", engine):
                main._ensure_daily_image_column()
                main._ensure_daily_image_column()
            self.assertIn("image_path", {column["name"] for column in inspect(engine).get_columns("daily_content")})
        finally:
            engine.dispose()

    def test_revision_image_migration_is_idempotent_without_backfill(self):
        from app import main
        engine = create_engine("sqlite://")
        try:
            with engine.begin() as connection:
                connection.execute(text(
                    "CREATE TABLE content_revisions (id VARCHAR(32) PRIMARY KEY, payload_json TEXT NOT NULL)"
                ))
                connection.execute(text(
                    "INSERT INTO content_revisions (id, payload_json) VALUES ('old-revision', '{\"theme_zh\":\"old\"}')"
                ))
            with patch.object(main, "engine", engine):
                main._ensure_revision_image_column()
                main._ensure_revision_image_column()
            self.assertIn("image_path", {column["name"] for column in inspect(engine).get_columns("content_revisions")})
            with engine.connect() as connection:
                row = connection.execute(text(
                    "SELECT payload_json, image_path FROM content_revisions WHERE id='old-revision'"
                )).one()
            self.assertEqual(row.payload_json, '{"theme_zh":"old"}')
            self.assertIsNone(row.image_path)
        finally:
            engine.dispose()

    async def test_gemini_native_image_gen_proxy_and_openai_isolation(self):
        from app.models.ai_provider import AIProvider

        self.settings.GEMINI_PROXY = "http://proxy.local:8080"
        self.db.add(AIProvider(
            id="gem-p",
            name="Gemini",
            protocol="gemini",
            base_url="https://generativelanguage.googleapis.com/v1beta",
            api_key="gem-key-1234",
            models_json='["gemini-3.8-flash", "gemini-nano-banana-3"]',
            default_model="gemini-3.8-flash",
            is_default=True,
            enabled=True,
        ))
        self.db.commit()
        inherited = resolve_image_provider(self.db)
        self.assertEqual(inherited.protocol, "gemini")
        self.assertEqual(inherited.base_url, "https://generativelanguage.googleapis.com/v1beta")

        # 1. Gemini nano-banana-3: generateContent, GEMINI_PROXY, thought skip, aspectRatio
        seen = []
        logged = []
        thought_b64 = base64.b64encode(b"not-real-image").decode("ascii")

        def gem_handle(request):
            seen.append({"url": str(request.url), "headers": dict(request.headers), "body": json.loads(request.read())})
            return httpx.Response(200, json={
                "candidates": [{
                    "finishReason": "STOP",
                    "content": {
                        "parts": [
                            {"thought": True, "inlineData": {"mimeType": "image/png", "data": thought_b64}},
                            {"inlineData": {"mimeType": "image/png", "data": PNG_B64}},
                        ],
                    },
                }],
            })

        gem_cfg = image_gen.ImageProviderConfig(
            base_url="https://generativelanguage.googleapis.com/v1beta",
            api_key="gem-key-1234",
            model="gemini-nano-banana-3",
            size="1792x1024",
            enabled=True,
            protocol="gemini",
            provider_id="gem-p",
            provider_name="Gemini",
        )
        factory = httpx.AsyncClient
        def _mock_client(handler, collector):
            def _make(**kw):
                collector.append({"kw": dict(kw)})
                clean_kw = {k: v for k, v in kw.items() if k != "proxy"}
                return factory(transport=httpx.MockTransport(handler), **clean_kw)
            return _make

        with patch.object(image_gen.httpx, "AsyncClient", side_effect=_mock_client(gem_handle, seen)), \
             patch.object(image_gen, "record_ai_call", side_effect=lambda **kw: logged.append(kw)):
            data, media_type = await image_gen.generate_image("coffee", gem_cfg)
        self.assertEqual((data, media_type), (PNG, "image/png"))
        self.assertEqual(seen[0]["kw"].get("proxy"), "http://proxy.local:8080")
        req = seen[1]
        self.assertEqual(req["url"], "https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent")
        self.assertEqual(req["headers"].get("x-goog-api-key"), "gem-key-1234")
        self.assertEqual(req["body"]["generationConfig"]["responseModalities"], ["TEXT", "IMAGE"])
        self.assertEqual(req["body"]["generationConfig"]["imageConfig"]["aspectRatio"], "16:9")
        self.assertEqual(logged[0]["protocol"], "image_gemini")

        # 2. Gemini Imagen 3: predict endpoint + bytesBase64Encoded
        img_seen = []
        img_client_seen = []

        def imagen_handle(request):
            img_seen.append({"url": str(request.url), "body": json.loads(request.read())})
            return httpx.Response(200, json={"predictions": [{"bytesBase64Encoded": PNG_B64}]})

        imagen_cfg = image_gen.ImageProviderConfig(
            base_url="https://generativelanguage.googleapis.com/v1beta",
            api_key="gem-key-1234",
            model="imagen-3.0-generate-002",
            size="3:2",
            enabled=True,
            protocol="gemini",
        )
        with patch.object(image_gen.httpx, "AsyncClient", side_effect=_mock_client(imagen_handle, img_client_seen)):
            data2, media2 = await image_gen.generate_image("coffee", imagen_cfg)
        self.assertEqual((data2, media2), (PNG, "image/png"))
        self.assertEqual(img_client_seen[0]["kw"].get("proxy"), "http://proxy.local:8080")
        self.assertTrue(img_seen[0]["url"].endswith("/models/imagen-3.0-generate-002:predict"))
        self.assertEqual(img_seen[0]["body"]["parameters"]["aspectRatio"], "3:2")

        # 3. OpenAI-compat newapi: no GEMINI_PROXY, calls /images/generations
        oai_kw = []

        def oai_handle(request):
            self.assertTrue(str(request.url).endswith("/v1/images/generations"))
            return httpx.Response(200, json={"data": [{"b64_json": PNG_B64}]})

        oai_cfg = image_gen.ImageProviderConfig(
            base_url="https://newapi.amazingzz.xyz/v1",
            api_key="sk-newapi",
            model="gpt-image-2.5-sunburst",
            size="",
            enabled=True,
            protocol="openai_compatible",
        )
        with patch.object(image_gen.httpx, "AsyncClient",
                          side_effect=lambda **kw: (oai_kw.append(kw) or factory(transport=httpx.MockTransport(oai_handle), **kw))):
            data3, media3 = await image_gen.generate_image("coffee", oai_cfg)
        self.assertEqual((data3, media3), (PNG, "image/png"))
        self.assertNotIn("proxy", oai_kw[0])


if __name__ == "__main__":
    unittest.main()
