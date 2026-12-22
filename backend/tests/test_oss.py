"""Tests for the zero-dependency Aliyun OSS V1 signing module (ported from forjing)."""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import httpx

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.utils import oss  # noqa: E402


def _settings(**overrides) -> SimpleNamespace:
    values = dict(
        OSS_BUCKET="forjing", OSS_ENDPOINT="oss-cn-shenzhen.aliyuncs.com",
        OSS_ACCESS_KEY_ID="test-ak", OSS_ACCESS_KEY_SECRET="test-secret",
    )
    values.update(overrides)
    return SimpleNamespace(**values)


class OssSignatureTest(unittest.TestCase):
    def setUp(self):
        patcher = patch("app.utils.oss.get_settings", return_value=_settings())
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_v1_signature_known_vectors(self):
        # 期望值由独立脚本按 forjing storage.ts 的同一算法预计算（HMAC-SHA1 + base64）
        with patch("app.utils.oss.get_settings", return_value=_settings(OSS_ACCESS_KEY_SECRET="test-secret")):
            self.assertEqual(
                oss._signature("PUT", "image/png", 1730900000, "easyspeak/daily/abc.png"),
                "I2JoAD22uj02YOwjWXyrlx6sO9E=",
            )
            self.assertEqual(
                oss._signature("GET", "", 1730900123, "easyspeak/categories/travel.png"),
                "5fA7TKW75F1J3e7C/hOA21hhp5k=",
            )

    def test_get_url_shape(self):
        url = oss.oss_get_url("easyspeak/daily/abc.png", expires_sec=3600)
        self.assertTrue(url.startswith(
            "https://forjing.oss-cn-shenzhen.aliyuncs.com/easyspeak/daily/abc.png?"
            "OSSAccessKeyId=test-ak&Expires="))
        self.assertIn("&Signature=", url)

    def test_object_key_layout(self):
        self.assertEqual(oss.daily_key("a.png"), "easyspeak/daily/a.png")
        self.assertEqual(oss.category_key("life.png"), "easyspeak/categories/life.png")
        self.assertEqual(oss.tts_key("fixed/eleven_v4/bella/abc.mp3"), "easyspeak/tts/fixed/eleven_v4/bella/abc.mp3")


class OssConfiguredTest(unittest.TestCase):
    def setUp(self):
        # 共享连接池客户端是进程级缓存，patch httpx.Client 的测试必须前后重置，
        # 否则上一个测试注入的 MockTransport 客户端会泄漏到下一个测试
        oss._reset_client()
        self.addCleanup(oss._reset_client)

    def test_not_configured_when_any_env_missing(self):
        for missing in ("OSS_BUCKET", "OSS_ENDPOINT", "OSS_ACCESS_KEY_ID", "OSS_ACCESS_KEY_SECRET"):
            values = dict(
                OSS_BUCKET="forjing", OSS_ENDPOINT="oss.example",
                OSS_ACCESS_KEY_ID="ak", OSS_ACCESS_KEY_SECRET="sk",
            )
            values[missing] = ""
            with patch("app.utils.oss.get_settings", return_value=SimpleNamespace(**values)):
                self.assertFalse(oss.oss_configured(), missing)

    def test_put_sends_bytes_and_content_type(self):
        seen = {}

        def handle(request: httpx.Request) -> httpx.Response:
            seen["method"] = request.method
            seen["path"] = request.url.path
            seen["body"] = request.content
            seen["content_type"] = request.headers.get("content-type")
            return httpx.Response(200)

        factory = httpx.Client
        with patch("app.utils.oss.get_settings", return_value=_settings()), \
             patch.object(oss.httpx, "Client",
                          side_effect=lambda **kw: factory(transport=httpx.MockTransport(handle), **kw)):
            oss.oss_put("easyspeak/daily/a.png", b"image-bytes", "image/png")
        self.assertEqual(seen["method"], "PUT")
        self.assertEqual(seen["path"], "/easyspeak/daily/a.png")
        self.assertEqual(seen["body"], b"image-bytes")
        self.assertEqual(seen["content_type"], "image/png")

    def test_put_failure_raises_oss_error(self):
        factory = httpx.Client
        with patch("app.utils.oss.get_settings", return_value=_settings()), \
             patch.object(oss.httpx, "Client",
                          side_effect=lambda **kw: factory(
                              transport=httpx.MockTransport(lambda _: httpx.Response(403, text="denied")), **kw)):
            with self.assertRaises(oss.OssError):
                oss.oss_put("easyspeak/daily/a.png", b"x", "image/png")

    def test_shared_client_reused_across_stat_calls(self):
        # 冷探测一轮最多 30 次 HEAD，共享客户端只建一次连接池（免去逐次 TLS 握手）
        constructed = []
        factory = httpx.Client

        def counting(**kw):
            constructed.append(kw)
            return factory(
                transport=httpx.MockTransport(
                    lambda _: httpx.Response(200, headers={"Content-Length": "3",
                                                           "Last-Modified": "Wed, 15 Nov 2023 06:13:20 GMT"})),
                **kw)

        with patch("app.utils.oss.get_settings", return_value=_settings()), \
             patch.object(oss.httpx, "Client", side_effect=counting):
            first = oss.oss_stat("easyspeak/categories/life.png")
            second = oss.oss_stat("easyspeak/categories/life.jpg")
        self.assertEqual(len(constructed), 1)
        self.assertEqual(first, second)
        self.assertEqual(first[0], 3)

    def test_get_returns_bytes_or_none_on_miss_or_error(self):
        audio = b"ID3" + b"\x00" * 600
        factory = httpx.Client

        def ok_handler(request: httpx.Request) -> httpx.Response:
            self.assertEqual(request.method, "GET")
            return httpx.Response(200, content=audio)

        with patch("app.utils.oss.get_settings", return_value=_settings()), \
             patch.object(oss.httpx, "Client",
                          side_effect=lambda **kw: factory(transport=httpx.MockTransport(ok_handler), **kw)):
            self.assertEqual(oss.oss_get("easyspeak/tts/a.mp3"), audio)

        oss._reset_client()
        with patch("app.utils.oss.get_settings", return_value=_settings()), \
             patch.object(oss.httpx, "Client",
                          side_effect=lambda **kw: factory(
                              transport=httpx.MockTransport(lambda _: httpx.Response(404)), **kw)):
            self.assertIsNone(oss.oss_get("easyspeak/tts/missing.mp3"))

        oss._reset_client()

        def boom(_request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("network down")

        with patch("app.utils.oss.get_settings", return_value=_settings()), \
             patch.object(oss.httpx, "Client",
                          side_effect=lambda **kw: factory(transport=httpx.MockTransport(boom), **kw)):
            self.assertIsNone(oss.oss_get("easyspeak/tts/err.mp3"))


if __name__ == "__main__":
    unittest.main()
