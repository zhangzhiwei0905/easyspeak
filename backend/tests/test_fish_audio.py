"""No-network Fish Audio provider, accounting and transcript-history contracts."""
import asyncio
import json
import tempfile
import threading
import unittest
import uuid
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.quota import ConversationSession, QuotaTransaction, UserQuota
from app.models.user import User
from app.routers import admin, conversation
from app.routers.auth import get_current_user
from app.utils import conversation_provider as providers
from app.utils import conversation_sessions as sessions
from app.utils import fish_audio as fish
from app.utils import quota as quota_utils
from app.utils import ratelimit
from app.utils.conversation_schema import ensure_conversation_schema
from app.utils.provider import set_setting


def token(session_id="fish-session-1"):
    return {
        "session_id": session_id,
        "expires_at": "2099-01-01T00:00:00Z",
        "max_duration_seconds": 600,
        "transport": "livekit",
        "livekit_url": "wss://livekit.example.invalid",
        "token": "short-lived-participant-token",
    }


def detail(status="completed", seconds=12, messages=True):
    result = {
        "status": status,
        "duration_seconds": seconds,
        "started_at": "2026-11-13T01:00:00Z",
        "ended_at": "2026-11-13T01:00:12Z",
        "items": [
            {"type": "message", "role": "user", "content": "Hello.", "created_at": "2026-11-13T01:00:01Z"},
            {"type": "message", "role": "assistant", "content": "Hi! How are you?", "created_at": "2026-11-13T01:00:02Z"},
        ] if messages else [],
    }
    if status != "completed":
        result.pop("duration_seconds")
    return result


class FishAudioTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.engine = create_engine(f"sqlite:///{self.tmp.name}/test.db", connect_args={"check_same_thread": False})
        self.addCleanup(self.engine.dispose)
        Base.metadata.create_all(self.engine)
        ensure_conversation_schema(self.engine)
        self.Session = sessionmaker(bind=self.engine, autoflush=False)
        self.settings = SimpleNamespace(
            ELEVENLABS_API_KEY="eleven-secret", ELEVENLABS_AGENT_ID="agent",
            ELEVENLABS_API_BASE="https://example.invalid", CONVERSATION_MIN_START_SECONDS=60,
            QWEN_REALTIME_API_KEY="", QWEN_REALTIME_WORKSPACE_ID="",
            QWEN_REALTIME_REGION="cn-beijing", QWEN_REALTIME_MODEL=providers.QWEN_MODEL,
            CONVERSATION_ALLOWED_ORIGINS="", CONVERSATION_GIFT_MINUTES=15,
            FISH_API_KEY="fish-secret", FISH_AGENT_ID="fish-agent",
            FISH_AGENT_API_BASE="https://api.fish.audio", FISH_AGENT_ENGINE="live3",
            FISH_PROXY="",
        )
        for module in (providers, sessions, conversation, fish, quota_utils):
            patcher = patch.object(module, "get_settings", return_value=self.settings)
            patcher.start()
            self.addCleanup(patcher.stop)
        ratelimit._buckets.clear()
        with self.Session() as db:
            db.add_all([User(openid="learner"), User(openid="other")])
            set_setting(db, providers.PROVIDER_KEY, "fish_audio")
            db.commit()
        self.app = FastAPI()
        self.app.include_router(conversation.router, prefix="/api/v1/conversation")
        self.app.include_router(admin.router, prefix="/api/v1/admin")
        def database():
            with self.Session() as db:
                yield db
        self.app.dependency_overrides[get_db] = database
        self.app.dependency_overrides[get_current_user] = lambda: User(openid="learner")
        self.app.dependency_overrides[admin.verify_admin] = lambda: "admin"
        self.client = TestClient(self.app)

    def bootstrap(self):
        with patch.object(fish, "create_agent_session", AsyncMock(return_value=token())) as create:
            response = self.client.post("/api/v1/conversation/sessions", json={})
        self.assertEqual(response.status_code, 200, response.text)
        create.assert_awaited_once()
        return response.json()

    def test_admin_readiness_invalid_configuration_and_selection(self):
        config = self.client.get("/api/v1/admin/conversation/config").json()
        self.assertEqual(config["provider"], "fish_audio")
        self.assertEqual(config["providers"]["fish_audio"], {"ready": True, "model": "live3", "region": None})
        self.assertNotIn("fish-secret", json.dumps(config))
        self.settings.FISH_AGENT_ENGINE = "cascade"
        self.assertEqual(self.client.put("/api/v1/admin/conversation/config", json={"provider": "fish_audio"}).status_code, 422)
        self.assertEqual(self.client.get("/api/v1/admin/conversation/config").json()["provider"], "fish_audio")
        self.settings.FISH_AGENT_ENGINE = "live3"
        self.settings.FISH_AGENT_API_BASE = "http://insecure.example.invalid"
        self.assertFalse(providers.provider_config(self.Session())["providers"]["fish_audio"]["ready"])

    def test_private_bootstrap_pins_identity_and_never_exposes_api_key(self):
        bootstrap = self.bootstrap()
        self.assertEqual(bootstrap["provider"], "fish_audio")
        self.assertEqual(bootstrap["connection"]["type"], "fish_audio_webrtc")
        self.assertEqual(bootstrap["connection"]["session_token"], token())
        self.assertNotIn("fish-secret", json.dumps(bootstrap))
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(row.provider, "fish_audio")
            self.assertEqual(row.provider_model, "live3")
            self.assertEqual(row.provider_session_id, "fish-session-1")
            self.assertIsNone(row.started_at)
            self.assertEqual(row.transcript_status, "pending")

    def test_create_request_disables_recording_and_tools_and_uses_pseudonym(self):
        client = AsyncMock()
        client.post.return_value = httpx.Response(
            200, request=httpx.Request("POST", "https://api.fish.audio/v1/agent/sessions"), json=token())
        client.__aenter__.return_value = client
        with patch.object(fish, "_client", return_value=client):
            result = asyncio.run(fish.create_agent_session(self.settings, "learner", "app-session"))
        self.assertEqual(result, token())
        request = client.post.await_args.kwargs["json"]
        self.assertFalse(request["record_audio"])
        self.assertFalse(request["tool_events"])
        self.assertEqual(request["overrides"]["language"], "en")
        self.assertEqual(request["metadata"], {"easyspeak_session_id": "app-session"})
        self.assertNotIn("learner", request["end_user_id"])
        self.assertNotIn("fish-secret", json.dumps(request))

    def test_invalid_token_and_upstream_failures_are_safe(self):
        invalid = token()
        invalid["livekit_url"] = "https://not-websocket.example.invalid"
        with self.assertRaises(fish.FishUpstreamError):
            fish._validate_token(invalid)
        with patch.object(fish, "create_agent_session", AsyncMock(side_effect=fish.FishUpstreamError("network"))):
            response = self.client.post("/api/v1/conversation/sessions", json={})
        self.assertEqual(response.status_code, 502)
        self.assertNotIn("fish-secret", response.text)
        with self.Session() as db:
            self.assertIsNone(db.query(UserQuota).one().active_session_id)

    def test_completed_settlement_is_provider_verified_and_idempotent(self):
        bootstrap = self.bootstrap()
        with self.Session() as db:
            result, due = fish.apply_fish_detail(db, bootstrap["session_id"], detail(seconds=13))
            self.assertFalse(due)
            self.assertEqual(result["status"], "settled")
            self.assertTrue(result["verified"])
            self.assertEqual(result["consumed_seconds"], 13)
            again, _ = fish.apply_fish_detail(db, bootstrap["session_id"], detail(seconds=13))
            self.assertEqual(again["consumed_seconds"], 13)
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind="consume").count(), 1)
            self.assertEqual(db.query(UserQuota).one().balance_seconds, 887)

    def test_active_observation_sets_balance_deadline_and_failed_costs_zero(self):
        bootstrap = self.bootstrap()
        active = detail("active")
        active["started_at"] = "2020-01-01T00:00:00Z"
        with self.Session() as db:
            _, due = fish.apply_fish_detail(db, bootstrap["session_id"], active)
            self.assertTrue(due)
            row = db.query(ConversationSession).one()
            self.assertIsNotNone(row.deadline_at)
            self.assertEqual(row.status, "pending")
            result, _ = fish.apply_fish_detail(db, bootstrap["session_id"], detail("failed"))
            self.assertEqual(result["consumed_seconds"], 0)
            self.assertEqual(result["status"], "settled")
            self.assertEqual(db.query(UserQuota).one().balance_seconds, 900)

    def test_low_balance_cutoff_charges_actual_overrun_without_hiding_it(self):
        self.settings.CONVERSATION_GIFT_MINUTES = 1
        bootstrap = self.bootstrap()
        self.assertEqual(bootstrap["session_limit_seconds"], 60)
        active = detail("active")
        active["started_at"] = (sessions.now() - timedelta(seconds=61)).isoformat() + "Z"
        with self.Session() as db:
            _, due = fish.apply_fish_detail(db, bootstrap["session_id"], active)
            self.assertTrue(due)
            result, _ = fish.apply_fish_detail(db, bootstrap["session_id"], detail(seconds=65))
            row = db.query(ConversationSession).one()
            self.assertEqual(row.server_duration_seconds, 65)
            self.assertEqual(row.accounted_seconds, 60)
            self.assertEqual(result["balance_seconds"], 0)
            transaction = db.query(QuotaTransaction).filter_by(kind="consume").one()
            self.assertIn("超出余额 5 秒未扣", transaction.note)

    def test_lifecycle_worker_remotely_ends_due_session(self):
        bootstrap = self.bootstrap()
        active = detail("active")
        active["started_at"] = (sessions.now() - timedelta(seconds=601)).isoformat() + "Z"
        get = AsyncMock(side_effect=[active, detail(seconds=602)])
        end = AsyncMock(return_value=204)
        with patch.object(fish, "SessionLocal", self.Session), \
                patch.object(fish, "get_agent_session", get), \
                patch.object(fish, "end_agent_session", end):
            asyncio.run(fish.observe_fish_sessions())
        end.assert_awaited_once_with(self.settings, "fish-session-1")
        with self.Session() as db:
            row = db.query(ConversationSession).filter_by(session_id=bootstrap["session_id"]).one()
            self.assertEqual(row.status, "settled")
            self.assertEqual(row.server_duration_seconds, 602)

    def test_remote_termination_targets_fish_id_and_settles(self):
        bootstrap = self.bootstrap()
        with patch.object(fish, "end_agent_session", AsyncMock(return_value=204)) as end, \
                patch.object(fish, "get_agent_session", AsyncMock(return_value=detail(seconds=8))):
            response = self.client.post("/api/v1/conversation/sessions/terminate", json={"session_id": bootstrap["session_id"]})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["transport_state"], "closed")
        end.assert_awaited_once_with(self.settings, "fish-session-1")
        with self.Session() as db:
            self.assertEqual(db.query(ConversationSession).one().server_duration_seconds, 8)

    def test_history_normalizes_english_messages_and_owner_access(self):
        bootstrap = self.bootstrap()
        with self.Session() as db:
            fish.apply_fish_detail(db, bootstrap["session_id"], detail())
        response = self.client.get("/api/v1/conversation/history")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        item = response.json()["items"][0]
        self.assertEqual(item["message_count"], 2)
        self.assertEqual(item["preview"], "Hello.")
        detail_response = self.client.get(f"/api/v1/conversation/history/{bootstrap['session_id']}")
        self.assertEqual([m["role"] for m in detail_response.json()["messages"]], ["user", "agent"])
        self.assertNotIn("provider_session_id", detail_response.json())
        self.assertNotIn("token", detail_response.text)
        self.app.dependency_overrides[get_current_user] = lambda: User(openid="other")
        self.assertEqual(self.client.get(f"/api/v1/conversation/history/{bootstrap['session_id']}").status_code, 404)

    def test_delete_leaves_tombstone_and_never_reimports(self):
        bootstrap = self.bootstrap()
        with self.Session() as db:
            fish.apply_fish_detail(db, bootstrap["session_id"], detail())
        response = self.client.delete(f"/api/v1/conversation/history/{bootstrap['session_id']}")
        self.assertEqual(response.json(), {"deleted": True})
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(row.transcript_status, "deleted")
            self.assertIsNone(row.transcript_json)
            fish.apply_fish_detail(db, bootstrap["session_id"], detail())
            self.assertEqual(row.transcript_status, "deleted")
            self.assertIsNone(row.transcript_json)
            self.assertEqual(row.server_duration_seconds, 12)
        self.assertEqual(self.client.get(f"/api/v1/conversation/history/{bootstrap['session_id']}").status_code, 404)
        self.assertEqual(self.client.get("/api/v1/conversation/history").json()["total"], 0)

    def test_transcript_failure_does_not_block_settlement_or_replace_good_text(self):
        bootstrap = self.bootstrap()
        malformed = detail(seconds=9)
        malformed["items"] = None
        with self.Session() as db:
            result, _ = fish.apply_fish_detail(db, bootstrap["session_id"], malformed)
            self.assertEqual(result["status"], "settled")
            self.assertEqual(result["consumed_seconds"], 9)
            row = db.query(ConversationSession).one()
            self.assertEqual(row.transcript_status, "failed")
            self.assertIsNone(row.transcript_json)

            fish.apply_fish_detail(db, bootstrap["session_id"], detail(seconds=9))
            saved = row.transcript_json
            self.assertEqual(row.transcript_status, "ready")
            fish.apply_fish_detail(db, bootstrap["session_id"], malformed)
            self.assertEqual(row.transcript_json, saved)
            self.assertEqual(row.transcript_status, "ready")

    def test_worker_retries_transcript_after_settlement(self):
        bootstrap = self.bootstrap()
        malformed = detail(seconds=5)
        malformed["items"] = None
        with self.Session() as db:
            fish.apply_fish_detail(db, bootstrap["session_id"], malformed)
            row = db.query(ConversationSession).one()
            self.assertIsNotNone(row.ended_at)
            self.assertEqual(row.transcript_status, "failed")
        with patch.object(fish, "SessionLocal", self.Session), \
                patch.object(fish, "get_agent_session", AsyncMock(return_value=detail(seconds=5))) as get, \
                patch.object(fish, "end_agent_session", AsyncMock()) as end:
            asyncio.run(fish.observe_fish_sessions())
        get.assert_awaited_once_with(self.settings, "fish-session-1")
        end.assert_not_awaited()
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(row.transcript_status, "ready")
            self.assertEqual(row.server_duration_seconds, 5)
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind="consume").count(), 1)

    def test_delayed_empty_history_stays_pending_and_legacy_empty_ready_is_repaired(self):
        bootstrap = self.bootstrap()
        with self.Session() as db:
            result, _ = fish.apply_fish_detail(
                db, bootstrap["session_id"], detail(seconds=7, messages=False))
            self.assertEqual(result["status"], "settled")
            row = db.query(ConversationSession).one()
            self.assertEqual(row.transcript_status, "pending")
            self.assertIsNone(row.transcript_json)
            self.assertEqual(row.server_duration_seconds, 7)
            # Reproduce the v0.15.0 persisted state after an early empty page.
            row.transcript_status = "ready"
            row.transcript_json = fish.EMPTY_TRANSCRIPT_JSON
            db.commit()
        with patch.object(fish, "SessionLocal", self.Session), \
                patch.object(fish, "get_agent_session", AsyncMock(return_value=detail(seconds=7))) as get, \
                patch.object(fish, "end_agent_session", AsyncMock()) as end:
            asyncio.run(fish.observe_fish_sessions())
        get.assert_awaited_once_with(self.settings, "fish-session-1")
        end.assert_not_awaited()
        with self.Session() as db:
            row = db.query(ConversationSession).one()
            self.assertEqual(row.transcript_status, "ready")
            self.assertEqual(len(json.loads(row.transcript_json)["messages"]), 2)
            self.assertEqual(row.server_duration_seconds, 7)
            self.assertEqual(db.query(QuotaTransaction).filter_by(kind="consume").count(), 1)

    def test_transient_empty_history_does_not_replace_saved_messages(self):
        bootstrap = self.bootstrap()
        with self.Session() as db:
            fish.apply_fish_detail(db, bootstrap["session_id"], detail(seconds=8))
            row = db.query(ConversationSession).one()
            saved = row.transcript_json
            fish.apply_fish_detail(
                db, bootstrap["session_id"], detail(seconds=8, messages=False))
            self.assertEqual(row.transcript_status, "ready")
            self.assertEqual(row.transcript_json, saved)

    def test_transcript_filters_tools_prompts_and_bad_content(self):
        payload = detail()
        payload["items"] = [
            {"type": "system", "role": "system", "text": "secret prompt"},
            {"type": "tool_call", "role": "assistant", "text": "private tool output"},
            {"type": "message", "role": "assistant", "content": "  English only.  "},
            {"type": "message", "role": "user", "content": "Yes."},
            {"type": "message", "role": "user", "text": "Legacy beta field."},
        ]
        snapshot = fish.normalized_transcript(payload)
        self.assertEqual(
            [m["text"] for m in snapshot["messages"]],
            ["English only.", "Yes.", "Legacy beta field."],
        )
        self.assertNotIn("prompt", json.dumps(snapshot))

    def test_old_active_or_unknown_fish_session_blocks_replacement(self):
        bootstrap = self.bootstrap()
        with self.Session() as db:
            quota = db.query(UserQuota).one()
            quota.active_session_expires_at = sessions.now() - timedelta(seconds=1)
            db.commit()
            with patch.object(fish, "get_agent_session", AsyncMock(return_value=detail("active"))):
                with self.assertRaises(Exception) as caught:
                    asyncio.run(fish.prepare_fish_admission(db, "learner"))
            self.assertEqual(getattr(caught.exception, "status_code", None), 409)
        self.assertIsNotNone(bootstrap)

    def test_late_created_fish_credentials_are_discarded_without_releasing_new_call(self):
        attempt = str(uuid.uuid4())
        entered, release = threading.Event(), threading.Event()

        async def delayed_create(settings, openid, app_session_id):
            entered.set()
            while not release.is_set():
                await asyncio.sleep(0.01)
            return token("old-fish-session")

        result = []
        with patch.object(fish, "create_agent_session", delayed_create), \
                patch.object(fish, "end_agent_session", AsyncMock(return_value=204)) as end, \
                patch.object(fish, "get_agent_session", AsyncMock(return_value=detail(seconds=0))):
            thread = threading.Thread(target=lambda: result.append(self.client.post(
                "/api/v1/conversation/sessions", json={"start_attempt_id": attempt})))
            thread.start()
            self.assertTrue(entered.wait(3))
            stopped = self.client.post("/api/v1/conversation/sessions/terminate",
                                       json={"start_attempt_id": attempt})
            self.assertEqual(stopped.status_code, 200, stopped.text)
            with patch.object(fish, "create_agent_session", AsyncMock(return_value=token("new-fish-session"))):
                fresh = self.client.post("/api/v1/conversation/sessions", json={})
            self.assertEqual(fresh.status_code, 200, fresh.text)
            release.set()
            thread.join(3)

        self.assertFalse(thread.is_alive())
        self.assertEqual(result[0].status_code, 409)
        self.assertNotIn("short-lived-participant-token", result[0].text)
        end.assert_awaited_once_with(self.settings, "old-fish-session")
        with self.Session() as db:
            self.assertEqual(db.query(UserQuota).one().active_session_id, fresh.json()["session_id"])
            old = db.query(ConversationSession).filter_by(session_id=stopped.json()["session_id"]).one()
            self.assertEqual(old.provider_session_id, "old-fish-session")
            self.assertEqual(old.status, "settled")


if __name__ == "__main__":
    unittest.main()
