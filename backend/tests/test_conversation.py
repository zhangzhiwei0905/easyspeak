"""Authenticated ElevenLabs Conversational AI token proxy tests."""
import asyncio
import hashlib
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.models.user import User
from app.routers import conversation
from app.routers.auth import get_current_user


class ConversationApiTest(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(conversation.router, prefix="/api/v1/conversation")
        app.dependency_overrides[get_current_user] = lambda: User(openid="test-user")
        self.app = app
        self.client = TestClient(app)

    @staticmethod
    def _settings(**overrides):
        values = {
            "ELEVENLABS_API_KEY": "secret-key",
            "ELEVENLABS_AGENT_ID": "agent-123",
            "ELEVENLABS_API_BASE": "https://api.elevenlabs.io",
        }
        values.update(overrides)
        return SimpleNamespace(**values)

    def test_token_proxy_requires_authentication(self):
        self.app.dependency_overrides.pop(get_current_user)
        response = self.client.get(
            "/api/v1/conversation/token",
            headers={"Authorization": "Bearer invalid-token"},
        )

        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json()["detail"], "Invalid or expired token")

    def test_token_proxy_returns_short_lived_token(self):
        request_token = AsyncMock(return_value={
            "token": "short-lived-token",
            "conversation_id": "conversation-123",
        })
        with patch.object(conversation, "get_settings", return_value=self._settings()), \
                patch.object(conversation, "_request_conversation_token", request_token):
            response = self.client.get("/api/v1/conversation/token")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(response.json(), {
            "token": "short-lived-token",
            "conversation_id": "conversation-123",
        })
        request_token.assert_awaited_once_with(
            "https://api.elevenlabs.io",
            "secret-key",
            "agent-123",
            f"easyspeak:{hashlib.sha256(b'test-user').hexdigest()[:24]}",
        )

    def test_token_proxy_rejects_missing_configuration(self):
        settings = self._settings(ELEVENLABS_API_KEY="")
        with patch.object(conversation, "get_settings", return_value=settings), \
                patch.object(conversation, "_request_conversation_token", new=AsyncMock()) as request_token:
            response = self.client.get("/api/v1/conversation/token")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(response.json()["detail"], "实时对话尚未配置")
        request_token.assert_not_awaited()

    def test_token_proxy_maps_upstream_failure(self):
        request = httpx.Request("GET", "https://api.elevenlabs.io/v1/convai/conversation/token")
        response = httpx.Response(401, request=request, text="unauthorized")
        request_token = AsyncMock(side_effect=httpx.HTTPStatusError("upstream failed", request=request, response=response))
        with patch.object(conversation, "get_settings", return_value=self._settings()), \
                patch.object(conversation, "_request_conversation_token", request_token):
            result = self.client.get("/api/v1/conversation/token")

        self.assertEqual(result.status_code, 502)
        self.assertEqual(result.headers["cache-control"], "no-store")
        self.assertEqual(result.json()["detail"], "实时对话服务暂时不可用")

    def test_token_proxy_maps_invalid_upstream_payload(self):
        request_token = AsyncMock(side_effect=ValueError("missing token"))
        with patch.object(conversation, "get_settings", return_value=self._settings()), \
                patch.object(conversation, "_request_conversation_token", request_token):
            response = self.client.get("/api/v1/conversation/token")

        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json()["detail"], "实时对话服务暂时不可用")

    def test_token_proxy_does_not_log_upstream_secrets(self):
        request = httpx.Request("GET", "https://api.elevenlabs.io/v1/convai/conversation/token")
        response = httpx.Response(403, request=request, text="secret-key short-lived-token")
        failure = httpx.HTTPStatusError("upstream failed", request=request, response=response)
        with patch.object(conversation, "get_settings", return_value=self._settings()), \
                patch.object(conversation, "_request_conversation_token", AsyncMock(side_effect=failure)), \
                self.assertLogs("easyspeak.conversation", level="WARNING") as logs:
            result = self.client.get("/api/v1/conversation/token")

        self.assertEqual(result.status_code, 502)
        self.assertNotIn("secret-key", " ".join(logs.output))
        self.assertNotIn("short-lived-token", " ".join(logs.output))

    def test_upstream_request_validates_payload_and_authorization(self):
        for payload in [
            {"token": "valid-token", "conversation_id": "conversation-123"},
            {},
            {"token": ""},
            {"token": "  "},
            {"token": 123},
            {"token": "valid-token", "conversation_id": 123},
            [],
        ]:
            with self.subTest(payload=payload):
                client = AsyncMock()
                client.get.return_value = httpx.Response(
                    200,
                    request=httpx.Request("GET", "https://api.elevenlabs.io/v1/convai/conversation/token"),
                    json=payload,
                )
                client.__aenter__.return_value = client
                with patch.object(conversation.httpx, "AsyncClient", return_value=client):
                    call = conversation._request_conversation_token(
                        "https://api.elevenlabs.io/", "secret-key", "agent-123", "participant"
                    )
                    if isinstance(payload, dict) and payload.get("conversation_id") == "conversation-123":
                        self.assertEqual(asyncio.run(call), payload)
                    else:
                        with self.assertRaises(ValueError):
                            asyncio.run(call)

                client.get.assert_awaited_once_with(
                    "https://api.elevenlabs.io/v1/convai/conversation/token",
                    params={"agent_id": "agent-123", "participant_name": "participant"},
                    headers={"xi-api-key": "secret-key"},
                )

    def test_token_proxy_maps_network_timeout(self):
        failure = httpx.ReadTimeout("private upstream details")
        with patch.object(conversation, "get_settings", return_value=self._settings()), \
                patch.object(conversation, "_request_conversation_token", AsyncMock(side_effect=failure)):
            response = self.client.get("/api/v1/conversation/token")

        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json()["detail"], "实时对话服务暂时不可用")
        self.assertNotIn("private", response.text)


if __name__ == "__main__":
    unittest.main()
