import asyncio
import base64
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
from app.models.daily import DailyContent  # noqa: E402
from app.routers import daily  # noqa: E402
from app.schemas.daily import ContentImport, DailyContentOut  # noqa: E402
from app.utils import gen_jobs, image_gen  # noqa: E402
from app.utils.content_store import upsert_day_content  # noqa: E402

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aO1QAAAAASUVORK5CYII="
)


class ImageGenerationTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.settings = SimpleNamespace(
            ELEVENLABS_API_KEY="private-test-key", ELEVENLABS_API_BASE="https://provider.example",
            ELEVENLABS_IMAGE_ENABLED=True, ELEVENLABS_IMAGE_MODEL="gemini-3.1-flash-lite-image",
            ELEVENLABS_IMAGE_TIMEOUT=1, ELEVENLABS_IMAGE_DOWNLOAD_HOSTS="storage.googleapis.com",
            DAILY_IMAGE_DIR=self.directory.name,
        )
        self.config = patch("app.utils.image_gen.get_settings", return_value=self.settings)
        self.config.start()
        self.addCleanup(self.config.stop)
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

    def test_prompt_keeps_topic_and_category_scenes_distinct(self):
        prompt = image_gen.build_prompt("点咖啡", "Ordering at a Cafe", "life")
        self.assertIn("Ordering at a Cafe", prompt)
        self.assertIn("No text", prompt)
        scenes = {image_gen.build_prompt("", "", key, fallback=True) for key in image_gen.CATEGORY_SCENES}
        self.assertEqual(len(scenes), 10)

    def test_request_only_uses_supported_model_fields(self):
        request = image_gen.image_request("cafe")
        self.assertEqual(request, {"model_id": "gemini-3.1-flash-lite-image", "prompt": "cafe",
                                   "aspect_ratio": "3:2", "resolution": "1K"})
        self.settings.ELEVENLABS_IMAGE_MODEL = "gpt-image-1"
        self.assertEqual(image_gen.image_request("cafe")["quality"], "low")
        self.assertNotIn("resolution", image_gen.image_request("cafe"))
        self.settings.ELEVENLABS_IMAGE_MODEL = "recraft-v4.1-flash"
        with self.assertRaises(image_gen.ImageGenerationError):
            image_gen.image_request("cafe")

    async def test_submit_poll_download_without_leaking_key(self):
        requests = []
        statuses = iter(["generating", "completed"])

        def handle(request):
            requests.append(request)
            if request.method == "POST":
                return httpx.Response(200, json={"id": "job-1", "status": "pending"})
            if request.url.host == "storage.googleapis.com":
                self.assertNotIn("xi-api-key", request.headers)
                return httpx.Response(200, content=PNG, headers={"Content-Type": "image/png"})
            status = next(statuses)
            return httpx.Response(200, json={
                "id": "job-1", "status": status, "content_mime_type": "image/png",
                "content_url": "https://storage.googleapis.com/generations/test?signature=private",
            })

        factory = httpx.AsyncClient
        with patch.object(image_gen.httpx, "AsyncClient",
                          side_effect=lambda **kw: factory(transport=httpx.MockTransport(handle), **kw)), \
             patch.object(image_gen.asyncio, "sleep", new=AsyncMock()):
            self.assertEqual(await image_gen.generate_image("cafe"), (PNG, "image/png"))
        self.assertEqual(requests[0].url.path, "/v1/flows/image")
        self.assertEqual(requests[1].url.path, "/v1/flows/image/job-1")
        self.assertEqual(len(requests), 4)

    async def test_payment_error_is_sanitized_and_not_retried(self):
        request = httpx.Request("POST", "https://provider.example/v1/flows/image")
        response = httpx.Response(402, request=request, text="private-test-key")
        with patch.object(image_gen, "_generate", new=AsyncMock(
            side_effect=httpx.HTTPStatusError("private-test-key", request=request, response=response),
        )) as generate:
            with self.assertRaisesRegex(image_gen.ImageGenerationError, r"Pro\+"):
                await image_gen.generate_image("cafe")
        self.assertEqual(generate.await_count, 1)

    async def test_signed_download_rejects_private_hosts_and_large_files(self):
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200, content=PNG))) as client:
            with self.assertRaisesRegex(image_gen.ImageGenerationError, "host"):
                await image_gen._download(client, "https://127.0.0.1/private", "image/png")
            with patch.object(image_gen, "MAX_IMAGE_BYTES", 4):
                with self.assertRaisesRegex(image_gen.ImageGenerationError, "size"):
                    await image_gen._download(client, "https://storage.googleapis.com/large", "image/png")

    async def test_timeout_is_bounded(self):
        with patch.object(image_gen, "_generate", new=AsyncMock(side_effect=asyncio.TimeoutError())):
            with self.assertRaisesRegex(image_gen.ImageGenerationError, "timed out"):
                await image_gen.generate_image("cafe")

    async def test_disabled_generation_never_touches_provider_or_db(self):
        self.settings.ELEVENLABS_IMAGE_ENABLED = False
        with patch.object(image_gen, "generate_image", new=AsyncMock()) as request:
            self.assertFalse(await image_gen.generate_content_image(object(), self.content))
        request.assert_not_awaited()

    async def test_persists_versioned_image_and_skips_duplicate_generation(self):
        with patch.object(image_gen, "generate_image", new=AsyncMock(return_value=(PNG, "image/png"))) as request:
            self.assertTrue(await image_gen.generate_content_image(self.db, self.content))
            self.db.refresh(self.content)
            self.assertTrue((Path(self.directory.name) / self.content.image_path).is_file())
            self.assertIn(self.content.image_path, DailyContentOut.model_validate(self.content).image_url)
            self.assertTrue(await image_gen.generate_content_image(self.db, self.content))
        self.assertEqual(request.await_count, 1)

    async def test_old_theme_response_cannot_overwrite_changed_content(self):
        async def change_theme(_prompt):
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
        with patch.object(image_gen, "generate_image", new=AsyncMock(
            side_effect=image_gen.ImageGenerationError("provider failure"),
        )):
            self.assertFalse(await image_gen.generate_content_image(self.db, self.content))
        self.assertEqual(self.db.query(DailyContent).count(), 1)
        self.assertIsNone(self.content.image_path)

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

    def test_serves_only_visible_content_and_matching_image_filename(self):
        filename = image_gen.store_image(Path(self.directory.name), PNG, "image/png")
        self.content.image_path = filename
        self.db.commit()
        app = FastAPI()
        app.include_router(daily.router, prefix="/api/v1/daily")
        app.dependency_overrides[get_db] = lambda: self.db
        with patch.object(daily, "settings", self.settings), TestClient(app) as client:
            url = self.content.image_url
            response = client.get(url)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.content, PNG)
            self.assertIn("max-age", response.headers["cache-control"])
            self.assertEqual(client.get(url.replace(filename, "invalid.png")).status_code, 404)
            self.content.status = "hidden"
            self.db.commit()
            self.assertEqual(client.get(url).status_code, 404)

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

