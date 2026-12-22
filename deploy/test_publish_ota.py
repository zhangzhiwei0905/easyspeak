"""Unit tests for deploy/publish_ota.py automatic changelog summary pre-fill."""

import io
import json
import sys
import tempfile
import unittest
from argparse import Namespace
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

DEPLOY_DIR = Path(__file__).resolve().parent
if str(DEPLOY_DIR) not in sys.path:
    sys.path.insert(0, str(DEPLOY_DIR))

import publish_ota


class PublishOtaNotesPrefillTest(unittest.TestCase):
    def test_format_changelog_summary_splits_numbered_points(self):
        raw = "语音升级：1. 第一条优化内容；2. 第二条优化内容。"
        formatted = publish_ota.format_changelog_summary_for_ota(raw)
        self.assertEqual(formatted, "语音升级：\n1. 第一条优化内容\n2. 第二条优化内容。")

        plain = "优化音频播放体验"
        self.assertEqual(publish_ota.format_changelog_summary_for_ota(plain), "优化音频播放体验")

        long_text = "x" * (publish_ota.MAX_OTA_NOTES_CHARS + 50)
        self.assertEqual(len(publish_ota.format_changelog_summary_for_ota(long_text)), publish_ota.MAX_OTA_NOTES_CHARS)

    def test_load_changelog_summary_reads_real_0295_entry(self):
        summary = publish_ota.load_changelog_summary("0.29.5")
        self.assertIn("1. 管理后台「语音对话」新增全量 15 项对话提示词配置", summary)
        self.assertIn("\n2. 优化全双工与标准语音默认提示词", summary)
        self.assertLessEqual(len(summary), publish_ota.MAX_OTA_NOTES_CHARS)
        self.assertEqual(publish_ota.load_changelog_summary("9.99.99"), "")

    def test_load_changelog_summary_unescapes_quotes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "changelog.ts"
            path.write_text(
                "export const APP_CHANGELOG = [\n"
                "  { version: '1.2.3', date: '2026-12-22 10:00:00', summary: '修复 \\'引号\\'：1. A；2. B' },\n"
                "]\n",
                encoding="utf-8",
            )
            self.assertEqual(publish_ota.load_changelog_summary("1.2.3", path), "修复 '引号'：\n1. A\n2. B")

    def _run_stage(self, *, notes, existing_pending):
        captured = {}
        with tempfile.TemporaryDirectory() as tmp:
            fake_zip = Path(tmp) / "easyspeak-ota-0.29.5.zip"
            fake_zip.write_bytes(b"zip-bytes")

            def fake_admin(method, _base, _key, payload=None):
                if method == "GET":
                    return {
                        "ota": {"version": "0.29.4", "notes": "old live"},
                        "pending_ota": existing_pending,
                    }
                captured["put"] = payload
                return payload

            args = Namespace(
                version="0.29.5",
                skip_build=True,
                base_url="https://example.invalid",
                admin_key="fake-key",
                host="aliyun",
                publish_now=False,
                notes=notes,
                min_native_version="0.28.2",
                min_native_build=8,
                mandatory=False,
            )
            stdout = io.StringIO()
            with (
                patch.object(publish_ota, "build_ota_zip", return_value=(fake_zip, "a" * 64)),
                patch.object(publish_ota, "upload_to_server"),
                patch.object(publish_ota, "verify_https_sha256"),
                patch.object(publish_ota, "admin_request", side_effect=fake_admin),
                redirect_stdout(stdout),
            ):
                publish_ota.cmd_ota(args)
            return json.loads(stdout.getvalue()), captured["put"]

    def test_cmd_ota_autofills_from_changelog_when_notes_omitted(self):
        out, put = self._run_stage(notes=None, existing_pending=None)
        self.assertEqual(out["notes_source"], "changelog_auto")
        self.assertIn("1. 管理后台「语音对话」新增全量 15 项对话提示词配置", put["pending_ota"]["notes"])
        self.assertEqual(put["ota"]["version"], "0.29.4")

    def test_cmd_ota_preserves_existing_same_version_draft_notes(self):
        out, put = self._run_stage(
            notes=None,
            existing_pending={"version": "0.29.5", "notes": "管理员手写的草稿"},
        )
        self.assertEqual(out["notes_source"], "existing_pending")
        self.assertEqual(put["pending_ota"]["notes"], "管理员手写的草稿")

    def test_cmd_ota_prefers_explicit_cli_notes(self):
        out, put = self._run_stage(
            notes="手动指定说明",
            existing_pending={"version": "0.29.5", "notes": "管理员手写的草稿"},
        )
        self.assertEqual(out["notes_source"], "cli")
        self.assertEqual(put["pending_ota"]["notes"], "手动指定说明")

        out_empty, put_empty = self._run_stage(
            notes="",
            existing_pending={"version": "0.29.5", "notes": "管理员手写的草稿"},
        )
        self.assertEqual(out_empty["notes_source"], "empty")
        self.assertEqual(put_empty["pending_ota"]["notes"], "")


if __name__ == "__main__":
    unittest.main()
