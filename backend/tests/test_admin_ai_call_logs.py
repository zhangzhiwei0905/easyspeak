"""Unit and Admin API tests for system-wide AI call logging."""
import asyncio
from datetime import datetime, timedelta
import json
import sys
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.database as app_db  # noqa: E402
import app.models  # noqa: F401, E402
from app.models.ai_call_log import AICallLog  # noqa: E402
from app.routers import admin_ai_logs  # noqa: E402
from app.utils import ai_call_log, camp_ai, image_gen  # noqa: E402
from app.utils.provider import ProviderConfig, ProviderError, chat_completion, chat_completion_stream  # noqa: E402

ADMIN_HEADERS = {"X-API-Key": "change-me-in-production"}


class FakeResponse:
    def __init__(self, status_code: int, body: dict):
        self.status_code = status_code
        self._body = body
        self.text = json.dumps(body)

    def json(self):
        return self._body


class FakeStreamResponse:
    def __init__(self, status_code: int, lines: list[str], body: str = ""):
        self.status_code = status_code
        self._lines = lines
        self._body = body

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def aiter_lines(self):
        for line in self._lines:
            yield line

    async def aread(self):
        return self._body.encode("utf-8")


class FakeAsyncClient:
    def __init__(self, *, post_resp=None, stream_resp=None):
        self._post_resp = post_resp
        self._stream_resp = stream_resp

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def post(self, *args, **kwargs):
        return self._post_resp

    def stream(self, *args, **kwargs):
        return self._stream_resp


class AdminAICallLogsTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        self.SessionLocal = sessionmaker(bind=self.engine, expire_on_commit=False, autoflush=False)
        app_db.Base.metadata.create_all(self.engine)

        self._orig_session_local = app_db.SessionLocal
        app_db.SessionLocal = self.SessionLocal

        app = FastAPI()
        app.include_router(admin_ai_logs.router, prefix="/api/v1/admin")

        def override_get_db():
            with self.SessionLocal() as session:
                yield session

        app.dependency_overrides[app_db.get_db] = override_get_db
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        app_db.SessionLocal = self._orig_session_local
        self.engine.dispose()

    def test_chat_completion_and_stream_record_success_and_error(self):
        cfg = ProviderConfig(
            base_url="https://mock.example/v1",
            api_key="sk-top-secret-key-999",
            model="gemini-3.8-flash",
            temperature=0.5,
            protocol="openai_compatible",
            provider_id="p1",
            provider_name="MockGemini",
        )

        ok_resp = FakeResponse(200, {"choices": [{"message": {"content": "pong"}, "finish_reason": "stop"}]})
        with ai_call_log.ai_call_scene("camp_checkin_eval"):
            out = asyncio.run(
                chat_completion(
                    cfg,
                    [{"role": "user", "content": "Say pong with sk-top-secret-key-999"}],
                    client=FakeAsyncClient(post_resp=ok_resp),
                )
            )
        self.assertEqual(out, "pong")

        err_stream = FakeStreamResponse(500, [], body="fail with sk-top-secret-key-999")
        with self.assertRaises(ProviderError), ai_call_log.ai_call_scene("content_audit"):
            asyncio.run(
                chat_completion_stream(
                    cfg,
                    [{"role": "user", "content": "Audit content"}],
                    client=FakeAsyncClient(stream_resp=err_stream),
                )
            )

        with self.SessionLocal() as db:
            rows = db.query(AICallLog).order_by(AICallLog.id.asc()).all()
            self.assertEqual(len(rows), 2)

            ok_row, fail_row = rows[0], rows[1]
            self.assertEqual(ok_row.scene, "camp_checkin_eval")
            self.assertEqual(ok_row.model, "gemini-3.8-flash")
            self.assertFalse(ok_row.stream)
            self.assertEqual(ok_row.status, "success")
            self.assertIsNone(ok_row.error_log)
            self.assertIn("[redacted]", ok_row.prompt_text)
            self.assertNotIn("sk-top-secret-key-999", ok_row.prompt_text)

            self.assertEqual(fail_row.scene, "content_audit")
            self.assertTrue(fail_row.stream)
            self.assertEqual(fail_row.status, "error")
            self.assertIsNotNone(fail_row.error_log)
            self.assertIn("500", fail_row.error_log)
            self.assertNotIn("sk-top-secret-key-999", fail_row.error_log)

    def test_camp_json_parse_failure_promotes_log_to_error(self):
        cfg = ProviderConfig(
            base_url="https://mock.example/v1",
            api_key="sk-json-test",
            model="gemini-3.8-flash",
            temperature=0.5,
            protocol="openai_compatible",
            provider_id="p1",
            provider_name="Gemini",
        )
        bad_resp = FakeResponse(200, {"choices": [{"message": {"content": "not valid json"}, "finish_reason": "stop"}]})

        async def _fake_post(*args, **kwargs):
            return bad_resp

        fake_client = FakeAsyncClient()
        fake_client.post = _fake_post

        with self.SessionLocal() as db, \
             patch.object(camp_ai, "resolve_provider", return_value=cfg), \
             patch("app.utils.provider._build_async_client", return_value=fake_client):
            with self.assertRaises(camp_ai.CampAIError):
                asyncio.run(
                    camp_ai._call_json_llm(
                        db,
                        [{"role": "user", "content": "Hello"}],
                        temperature=0.2,
                        max_tokens=2048,
                        scene="camp_roleplay_turn",
                    )
                )

        with self.SessionLocal() as db:
            rows = db.query(AICallLog).order_by(AICallLog.id.asc()).all()
            self.assertEqual(len(rows), 2)
            for row in rows:
                self.assertEqual(row.scene, "camp_roleplay_turn")
                self.assertEqual(row.status, "error")
                self.assertIn("JSON parse failed", row.error_log or "")

    def test_image_gen_and_admin_endpoints_filter_detail_and_prune(self):
        img_cfg = image_gen.ImageProviderConfig(
            base_url="https://dashscope.aliyuncs.com/api/v1",
            api_key="sk-img-secret",
            model="wan2.7-image-pro",
            size="1024x1024",
            enabled=True,
            provider_name="Bailian",
        )
        with patch.object(image_gen, "_generate", AsyncMock(return_value=(b"\x89PNG\r\n", "image/png"))):
            data, mime = asyncio.run(image_gen.generate_image("A warm cafe cover", img_cfg))
            self.assertEqual(mime, "image/png")
            self.assertTrue(data.startswith(b"\x89PNG"))

        with self.assertRaises(image_gen.ImageGenerationError), \
             patch.object(image_gen, "_generate", AsyncMock(side_effect=image_gen.ImageGenerationError("bad quota"))):
            asyncio.run(image_gen.generate_image("Failing prompt", img_cfg))

        with self.SessionLocal() as db:
            db.add(AICallLog(
                created_at=datetime.utcnow() - timedelta(days=45),
                scene="old_job",
                model="legacy-model",
                protocol="openai_compatible",
                status="success",
                duration_ms=100,
                prompt_text="old prompt",
                error_log=None,
            ))
            db.commit()

        no_hdr = self.client.get("/api/v1/admin/ai/call-logs")
        self.assertEqual(no_hdr.status_code, 422)
        unauth = self.client.get("/api/v1/admin/ai/call-logs", headers={"X-API-Key": "wrong"})
        self.assertEqual(unauth.status_code, 403)

        resp = self.client.get("/api/v1/admin/ai/call-logs?days=0", headers=ADMIN_HEADERS)
        self.assertEqual(resp.status_code, 200, resp.text)
        body = resp.json()
        self.assertEqual(body["summary"]["total_calls"], 3)
        self.assertEqual(body["summary"]["success_count"], 2)
        self.assertEqual(body["summary"]["error_count"], 1)
        self.assertIn("wan2.7-image-pro", body["summary"]["models"])
        self.assertIn("image_gen", body["summary"]["scenes"])

        success_items = [item for item in body["items"] if item["status"] == "success"]
        error_items = [item for item in body["items"] if item["status"] == "error"]
        self.assertTrue(all(item["error_preview"] is None for item in success_items))
        self.assertEqual(len(error_items), 1)
        self.assertIn("bad quota", error_items[0]["error_preview"])

        err_list = self.client.get("/api/v1/admin/ai/call-logs?days=7&status=error", headers=ADMIN_HEADERS).json()
        self.assertEqual(err_list["total"], 1)

        ok_detail = self.client.get(
            f"/api/v1/admin/ai/call-logs/{success_items[0]['id']}",
            headers=ADMIN_HEADERS,
        ).json()
        self.assertIsNone(ok_detail["error_log"])
        self.assertTrue(ok_detail["prompt_text"])

        err_detail = self.client.get(
            f"/api/v1/admin/ai/call-logs/{error_items[0]['id']}",
            headers=ADMIN_HEADERS,
        ).json()
        self.assertIn("bad quota", err_detail["error_log"])
        self.assertEqual(err_detail["prompt_text"], "Failing prompt")

        missing = self.client.get("/api/v1/admin/ai/call-logs/99999", headers=ADMIN_HEADERS)
        self.assertEqual(missing.status_code, 404)

        pruned = self.client.delete("/api/v1/admin/ai/call-logs?older_than_days=30", headers=ADMIN_HEADERS)
        self.assertEqual(pruned.status_code, 200)
        self.assertEqual(pruned.json()["deleted"], 1)


if __name__ == "__main__":
    unittest.main()
