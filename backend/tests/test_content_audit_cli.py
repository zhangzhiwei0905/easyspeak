"""Tests for scripts/content_audit_cli.py deterministic validation, HTTP flow, and flock lock."""
from contextlib import contextmanager, redirect_stdout
import copy
from datetime import timedelta
import fcntl
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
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

    @contextmanager
    def _mock_audit_env(self, batch_factory):
        """Spin up a local HTTP mock server and temporary state/config paths."""
        state = {"get_calls": 0, "post_calls": 0, "get_paths": []}

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802
                if self.headers.get("X-API-Key") != "secret-cli-key":
                    self.send_response(403)
                    self.end_headers()
                    return
                if self.path.startswith("/api/v1/admin/content/revisions/audit-queue"):
                    state["get_calls"] += 1
                    state["get_paths"].append(self.path)
                    payload = json.dumps(batch_factory(state["get_calls"])).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                else:
                    self.send_response(404)
                    self.end_headers()

            def do_POST(self):  # noqa: N802
                state["post_calls"] += 1
                length = int(self.headers.get("Content-Length") or "0")
                _ = self.rfile.read(length)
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
            old_env = os.environ.get("EASYSPEAK_AUDIT_ENV")
            os.environ["EASYSPEAK_AUDIT_ENV"] = str(env_file)
            try:
                yield {
                    "dir": tmp_dir,
                    "env_file": env_file,
                    "batch_path": tmp_dir / "batch.json",
                    "result_path": tmp_dir / "result.json",
                    "lock_path": tmp_dir / "audit.lock",
                    "state_path": tmp_dir / "state.json",
                    "counts": state,
                }
            finally:
                if old_env is None:
                    os.environ.pop("EASYSPEAK_AUDIT_ENV", None)
                else:
                    os.environ["EASYSPEAK_AUDIT_ENV"] = old_env
                server.shutdown()
                server.server_close()

    def _run_cli(self, argv: list[str]) -> tuple[int, str]:
        buf = io.StringIO()
        with redirect_stdout(buf):
            rc = content_audit_cli.main(argv)
        return rc, buf.getvalue()

    def test_lease_lock_blocks_concurrent_fetch_and_recovers_after_expiry(self):
        def make_batch(call_idx: int) -> dict:
            b = _sample_batch()
            b["run_id"] = f"run-{call_idx}"
            return b

        with self._mock_audit_env(make_batch) as ctx:
            rc1, out1 = self._run_cli([
                "fetch",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc1, 0)
            self.assertIn("FETCHED 1 revision(s)", out1)
            self.assertEqual(ctx["counts"]["get_calls"], 1)

            state = json.loads(ctx["state_path"].read_text(encoding="utf-8"))
            self.assertEqual(state["active_lease"]["run_id"], "run-1")
            batch_before = ctx["batch_path"].read_text(encoding="utf-8")

            # Second fetch after flock release is still blocked by unexpired session lease (0 HTTP calls)
            rc2, out2 = self._run_cli([
                "fetch",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc2, 0)
            self.assertTrue(out2.startswith("LOCKED:"), out2)
            self.assertEqual(ctx["counts"]["get_calls"], 1)
            self.assertEqual(ctx["batch_path"].read_text(encoding="utf-8"), batch_before)

            # Expired lease allows fetch to proceed and overwrite the lease
            expired = content_audit_cli.shanghai_now() - timedelta(minutes=1)
            state["active_lease"]["expires_at"] = expired.isoformat(timespec="seconds")
            ctx["state_path"].write_text(json.dumps(state), encoding="utf-8")

            rc3, out3 = self._run_cli([
                "fetch",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc3, 0)
            self.assertIn("FETCHED 1 revision(s)", out3)
            self.assertEqual(ctx["counts"]["get_calls"], 2)
            state_after = json.loads(ctx["state_path"].read_text(encoding="utf-8"))
            self.assertEqual(state_after["active_lease"]["run_id"], "run-2")

    def test_strategy_a_skips_after_drain_and_respects_force_and_revision_id(self):
        def factory(call_idx: int) -> dict:
            if call_idx == 2:
                # Same-day evening check for target_date=2099-12-20 sees no manual edits
                return {"run_id": "run-empty", "audit_prompt": "audit", "total_unaudited": 0, "items": []}
            return _sample_batch()

        with self._mock_audit_env(factory) as ctx:
            rc_f, _ = self._run_cli([
                "fetch",
                "--skip-if-done-today",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_f, 0)
            ctx["result_path"].write_text(json.dumps(_valid_revised_result()), encoding="utf-8")
            rc_s, out_s = self._run_cli([
                "submit",
                "--batch", str(ctx["batch_path"]),
                "--result", str(ctx["result_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_s, 0)
            self.assertIn("QUEUE DRAINED:", out_s)

            state = json.loads(ctx["state_path"].read_text(encoding="utf-8"))
            today = content_audit_cli.shanghai_today_str()
            self.assertIsNone(state["active_lease"])
            self.assertEqual(state["last_completed_date"], today)
            self.assertEqual(state["last_target_date"], "2099-12-20")
            self.assertEqual(state["last_remaining_unaudited"], 0)

            # Same-day evening trigger checks target_date=2099-12-20; no edits -> SKIPPED
            rc_skip, out_skip = self._run_cli([
                "fetch",
                "--skip-if-done-today",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_skip, 0)
            self.assertTrue(out_skip.startswith("SKIPPED:"), out_skip)
            self.assertIn("2099-12-20", out_skip)
            self.assertEqual(ctx["counts"]["get_calls"], 2)
            self.assertIn("target_date=2099-12-20", ctx["counts"]["get_paths"][1])

            # --force bypasses same-day target pin and omits target_date
            rc_force, out_force = self._run_cli([
                "fetch",
                "--skip-if-done-today",
                "--force",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_force, 0)
            self.assertIn("FETCHED 1 revision(s)", out_force)
            self.assertEqual(ctx["counts"]["get_calls"], 3)
            self.assertNotIn("target_date=", ctx["counts"]["get_paths"][2])

            # Clear done mark & active lease, verify --revision-id bypasses skip and does not set done mark
            rc_u, _ = self._run_cli([
                "unlock",
                "--clear-done-today",
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_u, 0)
            rc_rev, out_rev = self._run_cli([
                "fetch",
                "--skip-if-done-today",
                "--revision-id", "rev-cli-1",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_rev, 0)
            self.assertIn("FETCHED 1 revision(s)", out_rev)
            ctx["result_path"].write_text(json.dumps(_valid_revised_result()), encoding="utf-8")
            rc_rev_s, out_rev_s = self._run_cli([
                "submit",
                "--batch", str(ctx["batch_path"]),
                "--result", str(ctx["result_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_rev_s, 0)
            self.assertNotIn("QUEUE DRAINED:", out_rev_s)
            state_rev = json.loads(ctx["state_path"].read_text(encoding="utf-8"))
            self.assertNotIn("last_completed_date", state_rev)
            self.assertNotIn("last_target_date", state_rev)

    def test_same_day_pins_target_date_skips_next_day_backlog_and_catches_manual_edit(self):
        def make_backlog_batch(call_idx: int) -> dict:
            if call_idx == 1:
                # 09:00 fetches 2099-12-20 while 2099-12-21 backlog also exists (total_unaudited=4)
                b = _sample_batch()
                b["run_id"] = "run-1"
                b["total_unaudited"] = 4
                return b
            if call_idx == 2:
                # 18:00 check: even if an older server ignores target_date and returns 2099-12-21,
                # CLI must filter it out and SKIP instead of advancing to 2099-12-21.
                b_next = _sample_batch()
                b_next["run_id"] = "run-2"
                b_next["total_unaudited"] = 3
                b_next["items"][0]["date"] = "2099-12-21"
                b_next["items"][0]["content"]["date"] = "2099-12-21"
                return b_next
            # Call 3: manual edit happened on 2099-12-20 -> server returns 2099-12-20 again
            b_edited = _sample_batch()
            b_edited["run_id"] = "run-3"
            b_edited["total_unaudited"] = 1
            b_edited["items"][0]["payload_hash"] = "editedhash999"
            return b_edited

        with self._mock_audit_env(make_backlog_batch) as ctx:
            rc_f1, _ = self._run_cli([
                "fetch",
                "--skip-if-done-today",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_f1, 0)
            ctx["result_path"].write_text(json.dumps({**_valid_revised_result(), "run_id": "run-1"}), encoding="utf-8")
            rc_s1, out_s1 = self._run_cli([
                "submit",
                "--batch", str(ctx["batch_path"]),
                "--result", str(ctx["result_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_s1, 0)
            self.assertIn("TARGET COMPLETED:", out_s1)
            self.assertIn("2099-12-20", out_s1)

            state = json.loads(ctx["state_path"].read_text(encoding="utf-8"))
            today = content_audit_cli.shanghai_today_str()
            self.assertIsNone(state["active_lease"])
            self.assertEqual(state["last_remaining_unaudited"], 3)
            self.assertEqual(state["last_completed_date"], today)
            self.assertEqual(state["last_target_date"], "2099-12-20")

            # 18:00 check with no edits on 2099-12-20 must SKIP (never touch 2099-12-21)
            rc_f2, out_f2 = self._run_cli([
                "fetch",
                "--skip-if-done-today",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_f2, 0)
            self.assertTrue(out_f2.startswith("SKIPPED:"), out_f2)
            self.assertIn("2099-12-20", out_f2)
            self.assertFalse(ctx["batch_path"].exists())
            self.assertIn("target_date=2099-12-20", ctx["counts"]["get_paths"][1])

            # After a manual edit on 2099-12-20, same-day run fetches the edited 2099-12-20 revision
            rc_f3, out_f3 = self._run_cli([
                "fetch",
                "--skip-if-done-today",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_f3, 0)
            self.assertIn("FETCHED 1 revision(s)", out_f3)
            self.assertIn("2099-12-20", out_f3)
            self.assertIn("target_date=2099-12-20", ctx["counts"]["get_paths"][2])

    def test_empty_queue_marks_today_done_and_unlock_behavior(self):
        def empty_batch(call_idx: int) -> dict:
            return {"run_id": f"empty-{call_idx}", "audit_prompt": "audit", "total_unaudited": 0, "items": []}

        with self._mock_audit_env(empty_batch) as ctx:
            rc_e, out_e = self._run_cli([
                "fetch",
                "--skip-if-done-today",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_e, 0)
            self.assertTrue(out_e.startswith("EMPTY:"), out_e)
            state = json.loads(ctx["state_path"].read_text(encoding="utf-8"))
            today = content_audit_cli.shanghai_today_str()
            self.assertEqual(state["last_completed_date"], today)
            self.assertIsNone(state["active_lease"])

            rc_skip, out_skip = self._run_cli([
                "fetch",
                "--skip-if-done-today",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_skip, 0)
            self.assertTrue(out_skip.startswith("SKIPPED:"), out_skip)
            self.assertEqual(ctx["counts"]["get_calls"], 1)

            # Seed an active_lease and verify unlock keeps last_completed_date unless --clear-done-today
            state["active_lease"] = {"run_id": "stale", "expires_at": "2099-01-01T00:00:00+08:00"}
            ctx["state_path"].write_text(json.dumps(state), encoding="utf-8")

            rc_u1, _ = self._run_cli([
                "unlock",
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_u1, 0)
            s1 = json.loads(ctx["state_path"].read_text(encoding="utf-8"))
            self.assertIsNone(s1["active_lease"])
            self.assertEqual(s1["last_completed_date"], today)

            rc_u2, _ = self._run_cli([
                "unlock",
                "--clear-done-today",
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_u2, 0)
            s2 = json.loads(ctx["state_path"].read_text(encoding="utf-8"))
            self.assertIsNone(s2["active_lease"])
            self.assertNotIn("last_completed_date", s2)

    def test_failed_load_config_leaves_state_untouched(self):
        with self._mock_audit_env(lambda _n: _sample_batch()) as ctx:
            os.environ["EASYSPEAK_AUDIT_ENV"] = str(ctx["dir"] / "missing.env")
            rc_err = content_audit_cli.main([
                "fetch",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_err, 1)
            self.assertFalse(ctx["state_path"].exists())

            os.environ["EASYSPEAK_AUDIT_ENV"] = str(ctx["env_file"])
            rc_ok, out_ok = self._run_cli([
                "fetch",
                "--out", str(ctx["batch_path"]),
                "--lock-file", str(ctx["lock_path"]),
                "--state-file", str(ctx["state_path"]),
            ])
            self.assertEqual(rc_ok, 0)
            self.assertIn("FETCHED 1 revision(s)", out_ok)


if __name__ == "__main__":
    unittest.main()
