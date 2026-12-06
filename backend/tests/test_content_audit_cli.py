"""Tests for scripts/content_audit_cli.py deterministic validation, HTTP flow, and flock lock."""
import copy
import fcntl
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import content_audit_cli  # noqa: E402


def _sample_batch() -> dict:
    phrases = [
        {
            "phrase": f"make your point {i}",
            "meaning": f"表达观点 {i}",
            "explanation": "会议沟通表达",
            "examples": [{"en": f"Try to make your point {i} during the meeting.", "cn": "在会议中表达你的观点。"}],
            "source": "场景编写",
        }
        for i in range(10)
    ]
    words = [
        {
            "word": f"consensus_{i}",
            "phonetic": "/kənˈsensəs/",
            "part_of_speech": "n.",
            "meaning": "共识",
            "example": f"The team reached a consensus_{i} after discussion.",
            "example_cn": "团队讨论后达成了共识。",
            "usage_note": "常见搭配 reach a consensus",
            "context_meanings": [{"context": "团队会议", "meaning": "共同意见"}],
        }
        for i in range(10)
    ]
    return {
        "run_id": "run123",
        "audit_prompt": "audit",
        "total_unaudited": 1,
        "items": [
            {
                "revision_id": "rev-cli-1",
                "date": "2099-12-20",
                "difficulty": "intermediate",
                "cefr_level": "B1-B2",
                "payload_hash": "hash12345678",
                "locked_phrases": ["make your point 0"],
                "locked_words": ["consensus_0"],
                "recent_phrases": ["play devil's advocate"],
                "sibling_tiers": [],
                "content": {
                    "date": "2099-12-20",
                    "difficulty": "intermediate",
                    "cefr_level": "B1-B2",
                    "theme_zh": "开会推进",
                    "theme_en": "Running Meetings",
                    "category": "work",
                    "category_zh": "职场商务",
                    "introduction": "Intro",
                    "practice_tips": "Tips",
                    "phrases": phrases,
                    "words": words,
                },
            }
        ],
    }


def _valid_revised_result() -> dict:
    return {
        "run_id": "run123",
        "auditor_model": "gemini-4-neon-high",
        "results": [
            {
                "revision_id": "rev-cli-1",
                "expected_payload_hash": "hash12345678",
                "verdict": "revised",
                "overall_score": 76,
                "post_revision_score": 92,
                "dimension_scores": {
                    "topic_relevance": 80,
                    "difficulty_fit": 75,
                    "authenticity": 76,
                    "quiz_readiness": 72,
                    "accuracy": 78,
                },
                "summary": "整体不错，替换一条低质短语。",
                "cross_tier_note": "",
                "phrase_reviews": [
                    {
                        "index": 1,
                        "original_text": "make your point 1",
                        "action": "replace",
                        "score": 65,
                        "estimated_cefr": "A2",
                        "issues": ["template_like"],
                        "comment": "偏机械",
                        "replace_reason": "替换为更地道的推进会议表达",
                        "replacement": {
                            "phrase": "circle back to",
                            "meaning": "稍后回头再谈",
                            "explanation": "会议中把议题暂放、稍后再讨论的常用表达。",
                            "examples": [
                                {
                                    "en": "Let us circle back to the budget after we review the timeline.",
                                    "cn": "我们先看时间线，稍后再回头讨论预算。",
                                }
                            ],
                            "source": "场景编写",
                        },
                    }
                ],
                "word_reviews": [],
            }
        ],
    }


class ContentAuditCliTest(unittest.TestCase):
    def test_validate_accepts_good_and_rejects_bad_replacements(self):
        batch = _sample_batch()
        good = _valid_revised_result()
        self.assertEqual(content_audit_cli.validate_result_payload(batch, good), [])

        # Missing verbatim phrase in example -> fails blank check
        bad_blank = copy.deepcopy(good)
        bad_blank["results"][0]["phrase_reviews"][0]["replacement"]["examples"][0]["en"] = (
            "Let us circled back to the budget later."
        )
        errs = content_audit_cli.validate_result_payload(batch, bad_blank)
        self.assertTrue(any("填空" in e for e in errs), errs)

        # Duplicate with recent_phrases -> rejected
        dup_recent = copy.deepcopy(good)
        dup_recent["results"][0]["phrase_reviews"][0]["replacement"]["phrase"] = "play devil's advocate"
        dup_recent["results"][0]["phrase_reviews"][0]["replacement"]["examples"][0]["en"] = (
            "Let me play devil's advocate for a moment in this meeting."
        )
        errs_dup = content_audit_cli.validate_result_payload(batch, dup_recent)
        self.assertTrue(any("近 90 天" in e for e in errs_dup), errs_dup)

        # Replacing locked phrase -> rejected
        locked = copy.deepcopy(good)
        locked["results"][0]["phrase_reviews"][0]["index"] = 0
        errs_lock = content_audit_cli.validate_result_payload(batch, locked)
        self.assertTrue(any("锁定短语" in e for e in errs_lock), errs_lock)

    def test_fetch_submit_and_lock_contention_against_http_server(self):
        batch = _sample_batch()
        submitted: list[dict] = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802
                if self.headers.get("X-API-Key") != "secret-cli-key":
                    self.send_response(403)
                    self.end_headers()
                    return
                if self.path.startswith("/api/v1/admin/content/revisions/audit-queue"):
                    payload = json.dumps(batch).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                else:
                    self.send_response(404)
                    self.end_headers()

            def do_POST(self):  # noqa: N802
                length = int(self.headers.get("Content-Length") or "0")
                raw = self.rfile.read(length).decode("utf-8")
                submitted.append(json.loads(raw))
                resp = json.dumps({
                    "id": "rev-cli-1",
                    "date": "2099-12-20",
                    "difficulty": "intermediate",
                    "audit": {
                        "verdict": "revised",
                        "overall_score": 76,
                        "post_revision_score": 92,
                        "replaced_phrase_count": 1,
                        "replaced_word_count": 0,
                    },
                }).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

            def log_message(self, format, *args):  # noqa: A002
                return

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            env_file = tmp_dir / "audit.env"
            env_file.write_text(
                f"EASYSPEAK_API_BASE=http://127.0.0.1:{port}/api/v1\n"
                "EASYSPEAK_ADMIN_API_KEY=secret-cli-key\n",
                encoding="utf-8",
            )
            batch_path = tmp_dir / "batch.json"
            result_path = tmp_dir / "result.json"
            lock_path = tmp_dir / "audit.lock"

            old_env = os.environ.get("EASYSPEAK_AUDIT_ENV")
            os.environ["EASYSPEAK_AUDIT_ENV"] = str(env_file)
            try:
                rc_fetch = content_audit_cli.main([
                    "fetch", "--limit", "3", "--out", str(batch_path), "--lock-file", str(lock_path),
                ])
                self.assertEqual(rc_fetch, 0)
                self.assertTrue(batch_path.is_file())

                result_path.write_text(json.dumps(_valid_revised_result()), encoding="utf-8")
                rc_val = content_audit_cli.main([
                    "validate", "--batch", str(batch_path), "--result", str(result_path),
                ])
                self.assertEqual(rc_val, 0)

                rc_sub = content_audit_cli.main([
                    "submit", "--batch", str(batch_path), "--result", str(result_path), "--lock-file", str(lock_path),
                ])
                self.assertEqual(rc_sub, 0)
                self.assertEqual(len(submitted), 1)
                self.assertEqual(submitted[0]["auditor_model"], "gemini-4-neon-high")
                self.assertFalse(batch_path.exists())
                self.assertFalse(result_path.exists())

                # Verify non-blocking flock skips cleanly when lock is already held
                with lock_path.open("w", encoding="utf-8") as held:
                    fcntl.flock(held.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                    rc_locked = content_audit_cli.main([
                        "fetch", "--out", str(batch_path), "--lock-file", str(lock_path),
                    ])
                    self.assertEqual(rc_locked, 0)
                    self.assertFalse(batch_path.exists())
            finally:
                if old_env is None:
                    os.environ.pop("EASYSPEAK_AUDIT_ENV", None)
                else:
                    os.environ["EASYSPEAK_AUDIT_ENV"] = old_env
                server.shutdown()
                server.server_close()


if __name__ == "__main__":
    unittest.main()
