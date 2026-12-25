"""Bounded backend-owned Qwen transport. No raw upstream events reach clients."""
import asyncio
import base64
import json
import logging
import time
from collections import defaultdict
from datetime import datetime, timedelta

from fastapi import WebSocket, WebSocketDisconnect
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed
from app.config import get_settings
from app.database import SessionLocal
from app.models.quota import ConversationSession
from app.utils.admin_voice_test import consume_admin_ticket
from app.utils.conversation_policy import parse_policy_snapshot
from app.utils.conversation_provider import qwen_url
from app.utils.conversation_sessions import consume_ticket, finalize_qwen, now, recover_orphans
from app.utils.conversation_live_translation import LiveTranslationPipeline
from app.utils.conversation_transcripts import QwenTranscript, queue_qwen_snapshot
from app.utils.conversation_wrap import is_wrap_control_text, wrap_instruction, wrap_lead_seconds
from app.utils.user_exception_events import (
    QWEN_EVENTS,
    ExceptionDefinition,
    UserExceptionEvent,
    new_event_id,
    qwen_definition,
)
from app.utils.user_exceptions import enqueue_user_exception
from app.utils.user_identity import UserIdentitySnapshot, identity_from_openid

logger = logging.getLogger("easyspeak.relay")
TRANSCRIPT_CHECKPOINT_SECONDS = 5
_pending = defaultdict(int)
_running = {}

TUTOR_INSTRUCTIONS = (
    "You are a friendly English conversation tutor. Keep each turn short and natural. "
    "Respond to the learner's actual meaning, then, unless the learner explicitly asks to stop "
    "or says goodbye, end with exactly one specific, easy follow-up question that helps them "
    "continue speaking. Treat short answers such as yes, no, maybe, or a single word as meaningful; "
    "acknowledge them and ask one next question instead of stopping. If the learner is unsure, "
    "suggest one concrete topic or a simple choice. Ask only one question at a time. Allow thinking "
    "pauses while the learner speaks and do not talk over them. When interrupted, follow the "
    "learner's latest intent; do not assume they heard your unfinished reply. Never score or "
    "judge pronunciation, accent, or speaking speed."
)

TUTOR_SESSION = {
    "modalities": ["text", "audio"],
    "instructions": TUTOR_INSTRUCTIONS,
    "audio": {"input": {"format": {"type": "pcm", "rate": 16000}},
              "output": {"format": {"type": "pcm", "rate": 24000}, "voice": "Tina"}},
    "input_audio_transcription": {"model": "qwen3-asr-flash-realtime"},
    "turn_detection": {"type": "semantic_vad"},
}


class RelayProtocolError(ValueError):
    pass


def _record_qwen_failure(
    definition: ExceptionDefinition,
    *,
    sid=None,
    identity=None,
    phase="initializing",
    provider_model=None,
    provider_region=None,
    responses=None,
    usage_complete=False,
) -> None:
    metadata = {
        "phase": phase,
        "provider": "qwen",
        "response_count": len(responses or ()),
        "usage_complete": bool(usage_complete),
    }
    if provider_model:
        metadata["provider_model"] = provider_model
    if provider_region:
        metadata["provider_region"] = provider_region
    enqueue_user_exception(UserExceptionEvent(
        event_id=new_event_id(),
        occurred_at=datetime.utcnow(),
        identity=identity or identity_from_openid(None),
        source="server",
        definition=definition,
        session_id=sid,
        app_version=getattr(get_settings(), "APP_VERSION", None),
        metadata=metadata,
    ))


async def recovery_loop():
    while True:
        try:
            with SessionLocal() as db:
                recover_orphans(db)
        except Exception as exc:
            logger.warning("Qwen recovery delayed: %s", type(exc).__name__)
        await asyncio.sleep(5)


async def request_stop(sid):
    state = _running.get(sid)
    if state:
        stop, done = state
        stop.set()
        try:
            await asyncio.wait_for(done.wait(), 0.75)
        except asyncio.TimeoutError:
            pass  # Application revocation is committed; closure is still unconfirmed.
    from app.utils.gemini_relay import request_stop as stop_gemini
    await stop_gemini(sid)
    from app.utils.gemini_duplex_relay import request_stop as stop_gemini_duplex
    await stop_gemini_duplex(sid)


async def shutdown_relays():
    states = list(_running.values())
    for stop, _ in states:
        stop.set()
    if states:
        await asyncio.gather(*(done.wait() for _, done in states))
    from app.utils.gemini_relay import shutdown_relays as shutdown_gemini
    await shutdown_gemini()
    from app.utils.gemini_duplex_relay import shutdown_relays as shutdown_gemini_duplex
    await shutdown_gemini_duplex()


def decode_event(raw):
    if not isinstance(raw, str) or len(raw) > 160_000:
        raise RelayProtocolError("Invalid upstream frame")
    try:
        event = json.loads(raw)
    except (TypeError, ValueError) as exc:
        raise RelayProtocolError("Invalid upstream frame") from exc
    if not isinstance(event, dict) or not isinstance(event.get("type"), str):
        raise RelayProtocolError("Invalid upstream event")
    return event


async def relay_socket(websocket: WebSocket):
    settings = get_settings()
    origins = {value.strip() for value in settings.CONVERSATION_ALLOWED_ORIGINS.split(",") if value.strip()}
    ip = websocket.client.host if websocket.client else "unknown"
    if websocket.headers.get("origin") not in origins or _pending[ip] >= 4:
        logger.warning(
            "Relay origin/limit rejected: origin=%r pending=%d",
            websocket.headers.get("origin"),
            _pending[ip],
        )
        await websocket.close(code=1008)
        return
    _pending[ip] += 1
    sid = None
    try:
        await websocket.accept()
        message = await asyncio.wait_for(websocket.receive(), 3)
        first = message.get("text")
        if not isinstance(first, str) or len(first) > 4096:
            raise RelayProtocolError("Invalid admission")
        auth = json.loads(first)
        if (not isinstance(auth, dict) or auth.get("type") != "authenticate"
                or not isinstance(auth.get("ticket"), str) or len(auth["ticket"]) > 128):
            raise RelayProtocolError("Invalid admission")
        admin_ticket = None
        with SessionLocal() as db:
            sid = consume_ticket(db, auth["ticket"])
            provider = db.query(ConversationSession.provider).filter_by(session_id=sid).scalar() if sid else None
        if sid is None:
            admin_ticket = consume_admin_ticket(auth["ticket"])
            if admin_ticket is None:
                raise RelayProtocolError("Invalid admission")
            sid = admin_ticket.session_id
            provider = admin_ticket.provider
    except (ValueError, RuntimeError, WebSocketDisconnect, asyncio.TimeoutError):
        _record_qwen_failure(
            qwen_definition("Invalid admission"),
            phase="admission",
        )
        await websocket.close(code=1008)
        return
    finally:
        _pending[ip] -= 1
        if not _pending[ip]:
            del _pending[ip]
    if provider == "gemini":
        from app.utils.gemini_relay import run_gemini_relay
        await run_gemini_relay(websocket, sid, settings, admin_test=admin_ticket)
        return
    if provider == "gemini_duplex":
        from app.utils.gemini_duplex_relay import run_gemini_duplex_relay
        await run_gemini_duplex_relay(websocket, sid, settings, admin_test=admin_ticket)
        return
    await run_relay(websocket, sid, settings, admin_test=admin_ticket)


async def run_relay(websocket, sid, settings, *, admin_test=None):
    stop, done = asyncio.Event(), asyncio.Event()
    _running[sid] = (stop, done)
    started = None
    limit = 0
    usage = {}
    responses = set()
    missing_usage = False
    tasks = []
    ready = False
    epoch = 0
    active_response = None
    suppressed = set()
    texts = {}
    transcript = QwenTranscript()
    final_keys = set()
    audio_responses = set()
    final_responses = set()
    item_responses = {}
    pending_user_items = set()
    user_speech_pending = False
    checkpoint_task = None
    capture_failed = False
    capture_owner = None
    session_owner = None
    initial_translation_enabled = False
    live_translator = None
    phase = "initializing"
    identity = UserIdentitySnapshot(None, False, "anonymous", "未登录", None)
    provider_model = None
    provider_region = None
    queue = asyncio.Queue(maxsize=100)
    queued_samples = 0
    last_client = time.monotonic()
    budget = 6400.0
    last_input = time.monotonic()
    control_count = 0
    control_window = time.monotonic()
    owner = asyncio.current_task()

    async def observe_revocation():
        if admin_test is not None:
            await stop.wait()
            owner.cancel()
            return
        # Starts BEFORE connect/readiness, also observes stops committed by other workers.
        while True:
            try:
                await asyncio.wait_for(stop.wait(), 0.2)
            except asyncio.TimeoutError:
                with SessionLocal() as db:
                    session = db.query(ConversationSession).filter_by(session_id=sid).one()
                    if session.stop_requested_at or session.ended_at:
                        stop.set()
            if stop.is_set():
                owner.cancel()
                return

    observer = asyncio.create_task(observe_revocation())
    try:
        if admin_test is not None:
            identity = identity_from_openid("admin-test")
            capture_owner = None
            provider_model = admin_test.model
            provider_region = admin_test.region
            url = qwen_url(settings, provider_model, provider_region)
            session_config = TUTOR_SESSION
            opening_prompt = None
            limit = admin_test.limit_seconds
        else:
            from app.utils.conversation_scenario import parse_session_scenario
            with SessionLocal() as db:
                session = db.query(ConversationSession).filter_by(session_id=sid).one()
                identity = identity_from_openid(session.openid)
                session_owner = session.openid
                capture_owner = session.openid if session.transcript_status is not None else None
                from app.models.conversation_experience import UserConversationPreference
                pref_row = (
                    db.query(UserConversationPreference.translation_enabled)
                    .filter_by(openid=session.openid)
                    .first()
                )
                initial_translation_enabled = bool(pref_row[0]) if pref_row else False
                provider_model = session.provider_model
                provider_region = session.provider_region
                url = qwen_url(settings, session.provider_model, session.provider_region)
                policy = parse_policy_snapshot(getattr(session, "policy_snapshot_json", None))
                scenario = parse_session_scenario(getattr(session, "scenario_snapshot_json", None))
                if policy and isinstance(policy.get("system_prompt"), str) and policy["system_prompt"].strip():
                    session_config = {**TUTOR_SESSION, "instructions": policy["system_prompt"].strip()}
                    opening_prompt = (
                        policy["opening_prompt"].strip()
                        if getattr(session, "mode", "free") == "topic"
                        and isinstance(policy.get("opening_prompt"), str)
                        and policy["opening_prompt"].strip()
                        else None
                    )
                elif scenario and isinstance(scenario.get("system_prompt"), str) and scenario["system_prompt"].strip():
                    session_config = {**TUTOR_SESSION, "instructions": scenario["system_prompt"].strip()}
                    opening_prompt = (
                        scenario["opening_prompt"].strip()
                        if getattr(session, "mode", "free") == "topic"
                        and isinstance(scenario.get("opening_prompt"), str)
                        and scenario["opening_prompt"].strip()
                        else None
                    )
                else:
                    session_config = TUTOR_SESSION
                    opening_prompt = None
                limit = session.session_limit_seconds
        async with connect(url, additional_headers={"Authorization": f"Bearer {settings.QWEN_REALTIME_API_KEY}"},
                           open_timeout=5, close_timeout=1, max_size=160_000, max_queue=4,
                           write_limit=32768, proxy=None) as upstream:
            async def send_upstream(event):
                await asyncio.wait_for(upstream.send(json.dumps(event)), 1)

            def try_emit_translation(event):
                if not ready:
                    return
                limit_q = int(queue.maxsize * 0.75) if event.get("status") == "streaming" else max(1, queue.maxsize - 4)
                if queue.qsize() >= limit_q:
                    return
                try:
                    queue.put_nowait((event, 0))
                except asyncio.QueueFull:
                    pass

            if admin_test is None and session_owner:
                live_translator = LiveTranslationPipeline(
                    session_factory=SessionLocal,
                    session_id=sid,
                    openid=session_owner,
                    emit=try_emit_translation,
                    enabled=initial_translation_enabled,
                )

            async def emit(event, samples=0):
                nonlocal queued_samples
                if queued_samples + samples > 48000:
                    raise RelayProtocolError("Output overload")
                queued_samples += samples
                try:
                    queue.put_nowait((event, samples))
                except asyncio.QueueFull as exc:
                    raise RelayProtocolError("Output overload") from exc

            async def write_client():
                nonlocal queued_samples
                while True:
                    event, samples = await queue.get()
                    try:
                        if event.get("type") == "audio" and event["epoch"] != epoch:
                            continue
                        await asyncio.wait_for(websocket.send_json(event), 1)
                    finally:
                        queued_samples -= samples

            async def read_client():
                nonlocal last_client, budget, last_input, control_count, control_window, capture_failed, epoch, active_response
                while True:
                    message = await websocket.receive()
                    if message["type"] == "websocket.disconnect":
                        capture_failed = True
                        return
                    stamp = time.monotonic()
                    last_client = stamp
                    audio = message.get("bytes")
                    if audio is not None:
                        if not ready or len(audio) < 640 or len(audio) % 2 or len(audio) > 6400:
                            raise RelayProtocolError("Invalid PCM frame")
                        budget = min(6400, budget + (stamp - last_input) * 32000)
                        last_input = stamp
                        if len(audio) > budget:
                            raise RelayProtocolError("Input overload")
                        budget -= len(audio)
                        await send_upstream({"type": "input_audio_buffer.append", "audio": base64.b64encode(audio).decode()})
                    else:
                        raw = message.get("text", "")
                        if len(raw) > 4096:
                            raise RelayProtocolError("Control overload")
                        if stamp - control_window >= 1:
                            control_count, control_window = 0, stamp
                        control_count += 1
                        if control_count > 20:
                            raise RelayProtocolError("Control overload")
                        try:
                            event = json.loads(raw)
                        except (TypeError, ValueError) as exc:
                            raise RelayProtocolError("Invalid control") from exc
                        if not isinstance(event, dict):
                            raise RelayProtocolError("Invalid control")
                        kind = event.get("type")
                        if kind == "stop":
                            return
                        if kind == "ping":
                            await emit({"type": "pong"})
                        elif kind == "playback":
                            position = event.get("played_samples")
                            if (not isinstance(event.get("response_id"), str)
                                    or not isinstance(position, int) or isinstance(position, bool)
                                    or not 0 <= position <= 24_000 * 600):
                                raise RelayProtocolError("Invalid playback position")
                            # Playback evidence is advisory, never quota evidence. History truncation is unsupported.
                        elif kind == "interrupt":
                            epoch += 1
                            if active_response:
                                suppressed.add(active_response)
                                await send_upstream({"type": "response.cancel"})
                                active_response = None
                            await emit({"type": "interrupted", "epoch": epoch})
                        elif kind == "translation_pref":
                            enabled = event.get("enabled")
                            if not isinstance(enabled, bool):
                                raise RelayProtocolError("Invalid translation preference")
                            if live_translator is not None:
                                live_translator.set_enabled(enabled)
                        else:
                            raise RelayProtocolError("Unsupported control")

            async def initialize():
                nonlocal ready, started, limit, phase
                while True:
                    event = decode_event(await upstream.recv())
                    if event["type"] == "session.created":
                        provider_id = event.get("session", {}).get("id")
                        if admin_test is None and isinstance(provider_id, str) and len(provider_id) <= 1024:
                            with SessionLocal() as db:
                                db.query(ConversationSession).filter_by(session_id=sid).update({"provider_session_id": provider_id})
                                db.commit()
                        await send_upstream({"type": "session.update", "session": session_config})
                        break
                    if event["type"] == "error":
                        raise RelayProtocolError("Upstream initialization rejected")
                while True:
                    event = decode_event(await upstream.recv())
                    if event["type"] == "error":
                        raise RelayProtocolError("Upstream initialization rejected")
                    if event["type"] == "session.updated":
                        break
                if admin_test is None:
                    with SessionLocal() as db:
                        from app.utils.conversation_sessions import lock_quota
                        identity = db.query(ConversationSession.openid).filter_by(session_id=sid).one()
                        quota = lock_quota(db, identity[0])
                        session = db.query(ConversationSession).filter_by(session_id=sid).one()
                        if (session.stop_requested_at or session.ended_at or quota.active_session_id != sid
                                or quota.balance_seconds < settings.CONVERSATION_MIN_START_SECONDS):
                            raise RelayProtocolError("Session stopped during initialization")
                        limit = min(limit, quota.balance_seconds, 600)
                        session.session_limit_seconds = limit
                        session.started_at = session.last_activity_at = now()
                        session.voice_connected_at = session.voice_connected_at or session.started_at
                        session.deadline_at = now() + timedelta(seconds=limit)
                        quota.active_session_expires_at = now() + timedelta(seconds=15)
                        session.transport_expires_at = now() + timedelta(seconds=15)
                        db.commit()
                started = time.monotonic()
                ready = True
                phase = "active"
                if live_translator is not None and live_translator.enabled:
                    live_translator.start_prewarm()
                await emit({
                    "type": "ready",
                    "session_limit_seconds": limit,
                    "live_translation": live_translator is not None,
                })
                if opening_prompt:
                    await send_upstream({
                        "type": "conversation.item.create",
                        "item": {
                            "type": "message",
                            "role": "user",
                            "content": [{"type": "input_text", "text": opening_prompt}],
                        },
                    })
                    await send_upstream({"type": "response.create"})

            async def read_upstream():
                nonlocal epoch, active_response, missing_usage, capture_failed, user_speech_pending
                async for raw in upstream:
                    event = decode_event(raw)
                    kind = event["type"]
                    rid = event.get("response_id") or (event.get("response") or {}).get("id")
                    if rid is not None and (not isinstance(rid, str) or len(rid) > 256):
                        raise RelayProtocolError("Invalid response identity")
                    if kind in ("conversation.item.created", "input_audio_buffer.committed", "response.output_item.added"):
                        item_data = event.get("item")
                        item_id = event.get("item_id") or (item_data.get("id") if isinstance(item_data, dict) else None)
                        transcript.observe_item(item_id)
                        if isinstance(item_id, str) and 0 < len(item_id) <= 256:
                            if rid and len(item_responses) < 512:
                                item_responses[item_id] = rid
                            if kind == "input_audio_buffer.committed":
                                user_speech_pending = False
                            content = item_data.get("content") if isinstance(item_data, dict) else None
                            text_only_user = (
                                kind == "conversation.item.created"
                                and isinstance(item_data, dict)
                                and item_data.get("role") == "user"
                                and isinstance(content, list)
                                and bool(content)
                                and all(isinstance(part, dict) and part.get("type") == "input_text" for part in content)
                            )
                            if (kind == "input_audio_buffer.committed"
                                    or (kind == "conversation.item.created" and isinstance(item_data, dict)
                                        and item_data.get("role") == "user" and not text_only_user)):
                                if ("user", item_id) not in transcript.messages:
                                    if len(pending_user_items) < 512:
                                        pending_user_items.add(item_id)
                                    else:
                                        capture_failed = True
                    if kind == "response.created" and rid:
                        if len(responses) >= 256:
                            raise RelayProtocolError("Too many responses")
                        responses.add(rid)
                        active_response = rid
                    elif kind == "input_audio_buffer.speech_started":
                        user_speech_pending = True
                        epoch += 1
                        if active_response:
                            suppressed.add(active_response)
                            await send_upstream({"type": "response.cancel"})
                            active_response = None
                        await emit({"type": "interrupted", "epoch": epoch})
                    elif kind == "response.done" and rid:
                        response = event.get("response", {})
                        if response.get("status") not in (None, "completed"):
                            capture_failed = True
                        if isinstance(response.get("usage"), dict):
                            # Retain the upstream token breakdown, not an invented invoice estimate.
                            record = response["usage"]
                            if len(json.dumps(record)) > 8192:
                                raise RelayProtocolError("Usage overload")
                            if len(usage) >= 256 and rid not in usage:
                                raise RelayProtocolError("Usage overload")
                            usage[rid] = record
                            await emit({"type": "usage", "complete": False})
                        else:
                            missing_usage = True
                        if active_response == rid:
                            active_response = None
                    elif kind == "response.audio.delta":
                        if not rid or rid in suppressed:
                            continue
                        if len(audio_responses) < 256:
                            audio_responses.add(rid)
                        item_id = event.get("item_id")
                        if isinstance(item_id, str) and len(item_id) <= 256 and len(item_responses) < 512:
                            item_responses[item_id] = rid
                        audio = event.get("delta", "")
                        if not isinstance(audio, str) or len(audio) > 128000:
                            raise RelayProtocolError("Invalid output PCM")
                        try:
                            pcm = base64.b64decode(audio, validate=True)
                        except ValueError as exc:
                            raise RelayProtocolError("Invalid output PCM") from exc
                        if len(pcm) % 2:
                            raise RelayProtocolError("Invalid output PCM")
                        await emit({"type": "audio", "response_id": rid, "epoch": epoch,
                                    "sample_rate": 24000, "audio": audio}, len(pcm) // 2)
                    elif kind in ("conversation.item.input_audio_transcription.delta", "conversation.item.input_audio_transcription.completed",
                                  "response.audio_transcript.delta", "response.audio_transcript.done"):
                        if rid in suppressed:
                            continue
                        item = event.get("item_id") or rid
                        if not isinstance(item, str) or len(item) > 256:
                            raise RelayProtocolError("Invalid transcript identity")
                        role = "user" if kind.startswith("conversation.") else "agent"
                        key = (role, item)
                        final = kind.endswith((".completed", ".done"))
                        text = event.get("transcript", "") if final else texts.get(key, "") + event.get("delta", "")
                        if role == "user" and is_wrap_control_text(text):
                            continue
                        if not isinstance(text, str) or len(text) > 16000 or (key not in texts and len(texts) >= 512):
                            raise RelayProtocolError("Transcript overload")
                        texts[key] = text
                        transcript.observe_item(item)
                        if final:
                            final_keys.add(key)
                            capture_rid = rid or item_responses.get(item)
                            if role == "user" or (capture_rid not in suppressed and (capture_rid or not suppressed)):
                                if transcript.add_final(role, item, text, capture_rid):
                                    if role == "user":
                                        pending_user_items.discard(item)
                                    elif capture_rid and len(final_responses) < 256:
                                        final_responses.add(capture_rid)
                        await emit({"type": "transcript", "item_id": item, "role": role, "text": text, "final": final})
                        if role == "agent" and live_translator is not None:
                            if final:
                                live_translator.on_agent_final(item, text)
                            else:
                                live_translator.on_agent_delta(item, text)
                    elif kind == "error":
                        code = event.get("error", {}).get("code", "")
                        if code not in ("response_cancel_not_active", "response_cancel_not_active_error"):
                            raise RelayProtocolError("Upstream rejected session")

            async def checkpoint():
                nonlocal checkpoint_task
                last_snapshot = None
                while True:
                    await asyncio.sleep(TRANSCRIPT_CHECKPOINT_SECONDS)
                    if not capture_owner or (checkpoint_task is not None and not checkpoint_task.done()):
                        continue
                    if checkpoint_task is not None and not checkpoint_task.result():
                        last_snapshot = None
                    snapshot = transcript.snapshot(suppressed, partial=True)
                    if snapshot.messages and snapshot != last_snapshot:
                        checkpoint_task = queue_qwen_snapshot(SessionLocal, sid, capture_owner, snapshot)
                        last_snapshot = snapshot

            async def monitor():
                while True:
                    await asyncio.sleep(5)
                    if time.monotonic() - last_client > 30:
                        return
                    if admin_test is not None:
                        continue
                    with SessionLocal() as db:
                        from app.utils.conversation_sessions import lock_quota
                        identity = db.query(ConversationSession.openid).filter_by(session_id=sid).one()
                        quota = lock_quota(db, identity[0])
                        session = db.query(ConversationSession).filter_by(session_id=sid).one()
                        if session.stop_requested_at or session.ended_at or quota.active_session_id != sid:
                            db.rollback()
                            return
                        session.last_activity_at = now()
                        session.relay_active_seconds = min(limit, max(0, time.monotonic() - started))
                        session.provider_usage = json.dumps(usage)
                        session.usage_complete = False
                        quota.active_session_expires_at = now() + timedelta(seconds=15)
                        session.transport_expires_at = now() + timedelta(seconds=15)
                        db.commit()

            tasks = [asyncio.create_task(write_client()), asyncio.create_task(read_client())]
            init = asyncio.create_task(initialize())
            setup_deadline = asyncio.create_task(asyncio.sleep(5))
            tasks.extend([init, setup_deadline])
            # Setup has a total <=10-second budget (5-second connect + 5-second session readiness).
            finished, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in finished:
                task.result()
            if init not in finished:
                if setup_deadline in finished:
                    raise RelayProtocolError("Readiness timeout")
                return
            setup_deadline.cancel()
            tasks.remove(setup_deadline)
            await asyncio.gather(setup_deadline, return_exceptions=True)
            async def wrap_watcher():
                lead = wrap_lead_seconds(limit)
                await asyncio.sleep(max(0.0, float(limit - lead)))
                with SessionLocal() as db:
                    claimed = (
                        db.query(ConversationSession)
                        .filter(
                            ConversationSession.session_id == sid,
                            ConversationSession.ended_at.is_(None),
                            ConversationSession.stop_requested_at.is_(None),
                            ConversationSession.wrap_cue_sent_at.is_(None),
                        )
                        .update({ConversationSession.wrap_cue_sent_at: now()}, synchronize_session=False)
                    )
                    db.commit()
                if claimed and not stop.is_set():
                    try:
                        await send_upstream({
                            "type": "conversation.item.create",
                            "item": {
                                "type": "message",
                                "role": "user",
                                "content": [{"type": "input_text", "text": wrap_instruction(lead)}],
                            },
                        })
                        if active_response is None:
                            await send_upstream({"type": "response.create"})
                    except Exception:
                        logger.warning("Qwen wrap cue failed sid=%s", sid)
                await stop.wait()

            read = asyncio.create_task(read_upstream())
            tasks.extend([read, asyncio.create_task(monitor()), asyncio.create_task(checkpoint()),
                          asyncio.create_task(asyncio.sleep(limit)), asyncio.create_task(stop.wait())])
            if admin_test is None and wrap_lead_seconds(limit) > 0:
                tasks.append(asyncio.create_task(wrap_watcher()))
            finished, _ = await asyncio.wait([task for task in tasks if task is not init], return_when=asyncio.FIRST_COMPLETED)
            for task in finished:
                task.result()
            capture_failed |= read in finished
            if active_response:
                await send_upstream({"type": "response.cancel"})
    except asyncio.CancelledError:
        if not stop.is_set():
            capture_failed = True
            raise
    except RelayProtocolError as exc:
        capture_failed = True
        definition = qwen_definition(str(exc))
        _record_qwen_failure(
            definition,
            sid=sid,
            identity=identity,
            phase=phase,
            provider_model=provider_model,
            provider_region=provider_region,
            responses=responses,
            usage_complete=bool(responses) and responses.issubset(usage) and not missing_usage,
        )
        logger.warning("Qwen relay stopped: code=%s", definition.code)
        try:
            await asyncio.wait_for(websocket.send_json({"type": "error", "message": "实时对话连接中断，请重试"}), 1)
        except Exception:
            pass
    except (OSError, ConnectionClosed, asyncio.TimeoutError):
        capture_failed = True
        definition = (
            QWEN_EVENTS["readiness_timeout"]
            if phase == "initializing" and not ready
            else QWEN_EVENTS["upstream_transport_error"]
        )
        _record_qwen_failure(
            definition,
            sid=sid,
            identity=identity,
            phase=phase,
            provider_model=provider_model,
            provider_region=provider_region,
            responses=responses,
            usage_complete=bool(responses) and responses.issubset(usage) and not missing_usage,
        )
        logger.warning("Qwen relay stopped: code=%s", definition.code)
        try:
            await asyncio.wait_for(websocket.send_json({"type": "error", "message": "实时对话连接中断，请重试"}), 1)
        except Exception:
            pass
    except Exception as exc:
        capture_failed = True
        definition = qwen_definition("")
        _record_qwen_failure(
            definition,
            sid=sid,
            identity=identity,
            phase=phase,
            provider_model=provider_model,
            provider_region=provider_region,
            responses=responses,
            usage_complete=bool(responses) and responses.issubset(usage) and not missing_usage,
        )
        # Only the fixed code is logged: upstream exceptions may embed credentials, frames or URLs.
        logger.warning("Qwen relay stopped: code=%s exception=%s", definition.code, type(exc).__name__)
        try:
            await asyncio.wait_for(websocket.send_json({"type": "error", "message": "实时对话连接中断，请重试"}), 1)
        except Exception:
            pass
    finally:
        observer.cancel()
        await asyncio.gather(observer, return_exceptions=True)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if live_translator is not None:
            await live_translator.close()
        seconds = min(limit, time.monotonic() - started) if started is not None else 0
        try:
            if admin_test is None:
                try:
                    with SessionLocal() as db:
                        finalize_qwen(db, sid, seconds, usage=json.dumps(usage),
                                      complete=bool(responses) and responses.issubset(usage) and not missing_usage)
                except Exception:
                    _record_qwen_failure(
                        QWEN_EVENTS["settlement_failed"],
                        sid=sid,
                        identity=identity,
                        phase="finalizing",
                        provider_model=provider_model,
                        provider_region=provider_region,
                        responses=responses,
                        usage_complete=bool(responses) and responses.issubset(usage) and not missing_usage,
                    )
                    logger.warning("Qwen relay settlement failed")
            if ready and capture_owner:
                partial = (capture_failed or bool(active_response) or user_speech_pending or bool(pending_user_items)
                           or bool(texts.keys() - final_keys) or bool(audio_responses - final_responses))
                queue_qwen_snapshot(SessionLocal, sid, capture_owner, transcript.snapshot(suppressed, partial),
                                    final=True, predecessor=checkpoint_task)
            try:
                await asyncio.wait_for(websocket.send_json({"type": "ended"}), 1)
                await asyncio.wait_for(websocket.close(code=1000), 1)
            except Exception:
                pass
        finally:
            _running.pop(sid, None)
            done.set()
