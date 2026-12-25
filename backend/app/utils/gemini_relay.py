"""Bounded backend-owned Gemini Live WebSocket relay. No secrets or raw frames reach clients."""
import asyncio
import base64
import json
import logging
import re
import time
from datetime import datetime, timedelta
from typing import Optional

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

from app.config import get_settings
from app.database import SessionLocal
from app.models.quota import ConversationSession
from app.utils.conversation_provider import (
    DEFAULT_GEMINI_SYSTEM_PROMPT,
    GEMINI_DEFAULT_MODEL,
    gemini_proxy,
    gemini_thinking_level,
    gemini_url,
    get_gemini_system_prompt,
)
from app.utils.conversation_policy import parse_policy_snapshot
from app.utils.conversation_sessions import finalize_relay, lock_quota, now
from app.utils.conversation_live_translation import LiveTranslationPipeline
from app.utils.conversation_transcripts import RelayTranscript, queue_relay_snapshot
from app.utils.conversation_wrap import wrap_instruction, wrap_lead_seconds
from app.utils.user_exception_events import (
    GEMINI_EVENTS,
    ExceptionDefinition,
    UserExceptionEvent,
    gemini_definition,
    new_event_id,
)
from app.utils.user_exceptions import enqueue_user_exception
from app.utils.user_identity import UserIdentitySnapshot, identity_from_openid

logger = logging.getLogger("easyspeak.gemini_relay")
TRANSCRIPT_CHECKPOINT_SECONDS = 5
MAX_UPSTREAM_FRAME_BYTES = 1_048_576
MAX_OUTPUT_PCM_CHUNK_BYTES = 48_000
MAX_QUEUED_OUTPUT_SAMPLES = 240_000
INPUT_BYTES_PER_SECOND = 32_000
MAX_INPUT_FRAME_BYTES = 19_200
MAX_INPUT_BURST_BYTES = 96_000.0
UPSTREAM_SEND_TIMEOUT_SECONDS = 5.0
CLIENT_SEND_TIMEOUT_SECONDS = 5.0
GEMINI_AUTOMATIC_ACTIVITY_DETECTION = {
    "disabled": False,
    "startOfSpeechSensitivity": "START_SENSITIVITY_LOW",
    "endOfSpeechSensitivity": "END_SENSITIVITY_LOW",
    "prefixPaddingMs": 120,
    "silenceDurationMs": 500,
}
OUTPUT_RATE_RE = re.compile(r";\s*rate=(\d+)", re.IGNORECASE)
_running: dict[str, tuple[asyncio.Event, asyncio.Event]] = {}

GEMINI_TUTOR_INSTRUCTIONS = DEFAULT_GEMINI_SYSTEM_PROMPT

GEMINI_OPENING_PROMPT = (
    "Start our English conversation with a warm 1-2 sentence greeting (under 20 words total) "
    "and ask one easy question."
)


class RelayProtocolError(ValueError):
    pass


def _record_gemini_failure(
    definition: ExceptionDefinition,
    *,
    sid: Optional[str] = None,
    identity: Optional[UserIdentitySnapshot] = None,
    phase: str = "initializing",
    provider_model: Optional[str] = None,
    responses: Optional[set[str]] = None,
    usage_complete: bool = False,
) -> None:
    metadata = {
        "phase": phase,
        "provider": "gemini",
        "response_count": len(responses or ()),
        "usage_complete": bool(usage_complete),
    }
    if provider_model:
        metadata["provider_model"] = provider_model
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


async def request_stop(sid: str) -> None:
    state = _running.get(sid)
    if state:
        stop, done = state
        stop.set()
        try:
            await asyncio.wait_for(done.wait(), 0.75)
        except asyncio.TimeoutError:
            pass


async def shutdown_relays() -> None:
    states = list(_running.values())
    for stop, _ in states:
        stop.set()
    if states:
        await asyncio.gather(*(done.wait() for _, done in states))


def decode_gemini_frame(raw) -> dict:
    """Decode text or UTF-8 binary WebSocket frames from Gemini Live API."""
    if isinstance(raw, (bytes, bytearray)):
        if len(raw) > MAX_UPSTREAM_FRAME_BYTES:
            raise RelayProtocolError("Invalid upstream frame")
        try:
            text = bytes(raw).decode("utf-8")
        except UnicodeDecodeError as exc:
            raise RelayProtocolError("Invalid upstream frame") from exc
    elif isinstance(raw, str):
        if len(raw.encode("utf-8", errors="ignore")) > MAX_UPSTREAM_FRAME_BYTES:
            raise RelayProtocolError("Invalid upstream frame")
        text = raw
    else:
        raise RelayProtocolError("Invalid upstream frame")
    try:
        event = json.loads(text)
    except (TypeError, ValueError) as exc:
        raise RelayProtocolError("Invalid upstream frame") from exc
    if not isinstance(event, dict):
        raise RelayProtocolError("Invalid upstream event")
    return event


def _is_session_revoked(sid: str) -> bool:
    with SessionLocal() as db:
        row = (
            db.query(ConversationSession.stop_requested_at, ConversationSession.ended_at)
            .filter_by(session_id=sid)
            .first()
        )
        return bool(row and (row[0] is not None or row[1] is not None))


def _validate_output_pcm_mime(mime: str) -> None:
    lowered = mime.strip().lower()
    if not lowered.startswith("audio/pcm"):
        raise RelayProtocolError("Invalid output PCM")
    match = OUTPUT_RATE_RE.search(lowered)
    if match and int(match.group(1)) != 24000:
        raise RelayProtocolError("Invalid output PCM")


async def run_gemini_relay(websocket, sid: str, settings, *, admin_test=None) -> None:
    stop, done = asyncio.Event(), asyncio.Event()
    _running[sid] = (stop, done)
    started: Optional[float] = None
    limit = 0
    usage: dict[str, dict] = {}
    responses: set[str] = set()
    saw_usage = False
    tasks: list[asyncio.Task] = []
    ready = False
    epoch = 0
    active_response: Optional[str] = None
    suppressed: set[str] = set()
    texts: dict[tuple[str, str], str] = {}
    transcript = RelayTranscript()
    final_keys: set[tuple[str, str]] = set()
    audio_responses: set[str] = set()
    final_responses: set[str] = set()
    turn_seq = 0
    user_turn_id: Optional[str] = None
    user_text = ""
    agent_turn_id: Optional[str] = None
    agent_text = ""
    checkpoint_task = None
    capture_failed = False
    go_away_received = False
    capture_owner: Optional[str] = None
    session_owner: Optional[str] = None
    initial_translation_enabled = False
    live_translator: Optional[LiveTranslationPipeline] = None
    phase = "initializing"
    identity = UserIdentitySnapshot(None, False, "anonymous", "未登录", None)
    provider_model: Optional[str] = None
    queue: asyncio.Queue = asyncio.Queue(maxsize=240)
    queued_samples = 0
    upstream_audio_queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=200)
    queued_input_bytes = 0
    upstream_drained = asyncio.Event()
    upstream_drained.set()
    last_client = time.monotonic()
    budget = MAX_INPUT_BURST_BYTES
    last_input = time.monotonic()
    control_count = 0
    control_window = time.monotonic()
    owner = asyncio.current_task()

    async def observe_revocation():
        if admin_test is not None:
            await stop.wait()
            owner.cancel()
            return
        while True:
            try:
                await asyncio.wait_for(stop.wait(), 0.75)
            except asyncio.TimeoutError:
                if await asyncio.to_thread(_is_session_revoked, sid):
                    stop.set()
            if stop.is_set():
                owner.cancel()
                return

    observer = asyncio.create_task(observe_revocation())
    try:
        if admin_test is not None:
            identity = identity_from_openid("admin-test")
            capture_owner = None
            provider_model = admin_test.model.strip()
            url = gemini_url(settings, provider_model)
            proxy = gemini_proxy(settings)
            thinking_level = gemini_thinking_level(settings)
            voice = (getattr(settings, "GEMINI_LIVE_VOICE", "Aoede") or "Aoede").strip()
            instructions = (admin_test.system_prompt or GEMINI_TUTOR_INSTRUCTIONS).strip()
            opening_prompt = GEMINI_OPENING_PROMPT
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
                provider_model = (session.provider_model or getattr(settings, "GEMINI_LIVE_MODEL", GEMINI_DEFAULT_MODEL)).strip()
                url = gemini_url(settings, provider_model)
                proxy = gemini_proxy(settings)
                thinking_level = gemini_thinking_level(settings)
                voice = (getattr(settings, "GEMINI_LIVE_VOICE", "Aoede") or "Aoede").strip()
                policy = parse_policy_snapshot(getattr(session, "policy_snapshot_json", None))
                scenario = parse_session_scenario(getattr(session, "scenario_snapshot_json", None))
                if policy and isinstance(policy.get("system_prompt"), str) and policy["system_prompt"].strip():
                    instructions = policy["system_prompt"].strip()
                    opening = policy.get("opening_prompt")
                    opening_prompt = (
                        opening.strip()
                        if isinstance(opening, str) and opening.strip()
                        else GEMINI_OPENING_PROMPT
                    )
                elif scenario and isinstance(scenario.get("system_prompt"), str) and scenario["system_prompt"].strip():
                    instructions = scenario["system_prompt"].strip()
                    if getattr(session, "mode", "free") == "topic" and isinstance(scenario.get("opening_prompt"), str) and scenario["opening_prompt"].strip():
                        opening_prompt = scenario["opening_prompt"].strip()
                    else:
                        opening_prompt = GEMINI_OPENING_PROMPT
                else:
                    instructions, _ = get_gemini_system_prompt(db)
                    opening_prompt = GEMINI_OPENING_PROMPT
                limit = session.session_limit_seconds

        async with connect(
            url,
            additional_headers={"x-goog-api-key": settings.GEMINI_API_KEY},
            proxy=proxy,
            open_timeout=8,
            close_timeout=1,
            max_size=MAX_UPSTREAM_FRAME_BYTES,
            max_queue=8,
            write_limit=65536,
        ) as upstream:
            async def send_upstream(payload: dict) -> None:
                await asyncio.wait_for(upstream.send(json.dumps(payload)), UPSTREAM_SEND_TIMEOUT_SECONDS)

            async def write_upstream() -> None:
                nonlocal queued_input_bytes
                carry: Optional[bytes] = None
                while True:
                    if carry is not None:
                        chunk = carry
                        carry = None
                    else:
                        chunk = await upstream_audio_queue.get()
                    consumed = len(chunk)
                    try:
                        if upstream_audio_queue.qsize() >= 3 and len(chunk) < 6400:
                            parts = [chunk]
                            total = len(chunk)
                            while not upstream_audio_queue.empty():
                                nxt = upstream_audio_queue.get_nowait()
                                if total + len(nxt) > 6400:
                                    carry = nxt
                                    break
                                parts.append(nxt)
                                total += len(nxt)
                                consumed += len(nxt)
                            chunk = b"".join(parts)
                        await send_upstream({
                            "realtimeInput": {
                                "audio": {
                                    "mimeType": "audio/pcm;rate=16000",
                                    "data": base64.b64encode(chunk).decode("ascii"),
                                }
                            }
                        })
                    finally:
                        queued_input_bytes = max(0, queued_input_bytes - consumed)
                        if queued_input_bytes == 0 and carry is None and upstream_audio_queue.empty():
                            upstream_drained.set()

            async def emit(event: dict, samples: int = 0) -> None:
                nonlocal queued_samples
                if queued_samples + samples > MAX_QUEUED_OUTPUT_SAMPLES:
                    raise RelayProtocolError("Output overload")
                queued_samples += samples
                try:
                    queue.put_nowait((event, samples))
                except asyncio.QueueFull as exc:
                    raise RelayProtocolError("Output overload") from exc

            def try_emit_translation(event: dict) -> None:
                if not ready:
                    return
                limit_q = 180 if event.get("status") == "streaming" else 230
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

            async def write_client() -> None:
                nonlocal queued_samples
                while True:
                    event, samples = await queue.get()
                    try:
                        if event.get("type") == "audio" and event["epoch"] != epoch:
                            continue
                        await asyncio.wait_for(websocket.send_json(event), CLIENT_SEND_TIMEOUT_SECONDS)
                    finally:
                        queued_samples -= samples

            async def read_client() -> None:
                nonlocal last_client, budget, last_input, control_count, control_window, capture_failed, queued_input_bytes, epoch, active_response
                while True:
                    message = await websocket.receive()
                    if message["type"] == "websocket.disconnect":
                        capture_failed = True
                        return
                    stamp = time.monotonic()
                    last_client = stamp
                    audio = message.get("bytes")
                    if audio is not None:
                        if not ready or len(audio) < 640 or len(audio) % 2 or len(audio) > MAX_INPUT_FRAME_BYTES:
                            raise RelayProtocolError("Invalid PCM frame")
                        budget = min(MAX_INPUT_BURST_BYTES, budget + (stamp - last_input) * INPUT_BYTES_PER_SECOND)
                        last_input = stamp
                        if len(audio) > budget or queued_input_bytes + len(audio) > MAX_INPUT_BURST_BYTES:
                            raise RelayProtocolError("Input overload")
                        budget -= len(audio)
                        try:
                            upstream_audio_queue.put_nowait(audio)
                        except asyncio.QueueFull as exc:
                            raise RelayProtocolError("Input overload") from exc
                        queued_input_bytes += len(audio)
                        upstream_drained.clear()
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
                            try:
                                await asyncio.wait_for(upstream_drained.wait(), 2.0)
                            except asyncio.TimeoutError:
                                pass
                            return
                        if kind == "ping":
                            await emit({"type": "pong"})
                        elif kind == "playback":
                            position = event.get("played_samples")
                            if (
                                not isinstance(event.get("response_id"), str)
                                or not isinstance(position, int)
                                or isinstance(position, bool)
                                or not 0 <= position <= 24_000 * 600
                            ):
                                raise RelayProtocolError("Invalid playback position")
                        elif kind == "interrupt":
                            epoch += 1
                            if active_response:
                                suppressed.add(active_response)
                            await finalize_agent_turn(active_response)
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

            async def initialize() -> None:
                nonlocal ready, started, limit, phase
                generation_config: dict = {
                    "responseModalities": ["AUDIO"],
                    "speechConfig": {
                        "voiceConfig": {
                            "prebuiltVoiceConfig": {"voiceName": voice},
                        }
                    },
                }
                if thinking_level is not None:
                    generation_config["thinkingConfig"] = {"thinkingLevel": thinking_level}
                setup_payload = {
                    "setup": {
                        "model": f"models/{provider_model}",
                        "generationConfig": generation_config,
                        "systemInstruction": {
                            "parts": [{"text": instructions}],
                        },
                        "realtimeInputConfig": {
                            "automaticActivityDetection": dict(GEMINI_AUTOMATIC_ACTIVITY_DETECTION),
                        },
                        "inputAudioTranscription": {},
                        "outputAudioTranscription": {},
                    }
                }
                await send_upstream(setup_payload)
                while True:
                    event = decode_gemini_frame(await upstream.recv())
                    if "error" in event:
                        raise RelayProtocolError("Upstream initialization rejected")
                    if "setupComplete" in event:
                        break

                if admin_test is None:
                    with SessionLocal() as db:
                        owner_openid = db.query(ConversationSession.openid).filter_by(session_id=sid).one()[0]
                        quota = lock_quota(db, owner_openid)
                        session = db.query(ConversationSession).filter_by(session_id=sid).one()
                        if (
                            session.stop_requested_at
                            or session.ended_at
                            or quota.active_session_id != sid
                            or quota.balance_seconds < settings.CONVERSATION_MIN_START_SECONDS
                        ):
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
                await send_upstream({
                    "clientContent": {
                        "turns": [{"role": "user", "parts": [{"text": opening_prompt}]}],
                        "turnComplete": True,
                    }
                })

            async def finalize_user_turn() -> None:
                nonlocal user_turn_id, user_text
                if user_turn_id is None:
                    return
                item_id = user_turn_id
                text = user_text
                user_turn_id = None
                user_text = ""
                if text.strip():
                    transcript.add_final("user", item_id, text, None)
                    final_keys.add(("user", item_id))
                    await emit({"type": "transcript", "item_id": item_id, "role": "user", "text": text, "final": True})

            async def finalize_agent_turn(rid: Optional[str] = None) -> None:
                nonlocal agent_turn_id, agent_text
                if agent_turn_id is None:
                    return
                item_id = agent_turn_id
                text = agent_text
                capture_rid = rid or active_response
                agent_turn_id = None
                agent_text = ""
                if text.strip():
                    if transcript.add_final("agent", item_id, text, capture_rid):
                        if capture_rid and len(final_responses) < 256:
                            final_responses.add(capture_rid)
                    final_keys.add(("agent", item_id))
                    await emit({"type": "transcript", "item_id": item_id, "role": "agent", "text": text, "final": True})
                    if live_translator is not None:
                        live_translator.on_agent_final(item_id, text)

            def ensure_agent_response() -> str:
                nonlocal turn_seq, active_response
                if active_response is not None:
                    return active_response
                turn_seq += 1
                rid = f"g-{turn_seq}"
                if len(responses) >= 256:
                    raise RelayProtocolError("Too many responses")
                responses.add(rid)
                active_response = rid
                return rid

            async def read_upstream() -> None:
                nonlocal epoch, active_response, saw_usage, turn_seq, user_turn_id, user_text, agent_turn_id, agent_text, go_away_received
                async for raw in upstream:
                    event = decode_gemini_frame(raw)
                    if "error" in event:
                        raise RelayProtocolError("Upstream rejected session")

                    usage_meta = event.get("usageMetadata")
                    if isinstance(usage_meta, dict):
                        if len(json.dumps(usage_meta)) > 8192:
                            raise RelayProtocolError("Usage overload")
                        usage_key = active_response or f"turn-{turn_seq}"
                        if len(usage) >= 256 and usage_key not in usage:
                            raise RelayProtocolError("Usage overload")
                        usage[usage_key] = usage_meta
                        saw_usage = True
                        await emit({"type": "usage", "complete": False})

                    if "goAway" in event:
                        go_away_received = True
                        await finalize_user_turn()
                        await finalize_agent_turn(active_response)
                        active_response = None
                        break

                    server_content = event.get("serverContent")
                    if not isinstance(server_content, dict):
                        continue

                    if server_content.get("interrupted") is True:
                        epoch += 1
                        if active_response:
                            suppressed.add(active_response)
                        await finalize_agent_turn(active_response)
                        active_response = None
                        await emit({"type": "interrupted", "epoch": epoch})

                    in_tr = server_content.get("inputTranscription")
                    if isinstance(in_tr, dict):
                        await finalize_agent_turn(active_response)
                        chunk = in_tr.get("text", "")
                        if not isinstance(chunk, str):
                            raise RelayProtocolError("Invalid transcript identity")
                        finished = bool(in_tr.get("finished"))
                        if user_turn_id is None and (chunk or finished):
                            turn_seq += 1
                            user_turn_id = f"u-{turn_seq}"
                        if user_turn_id is not None:
                            key = ("user", user_turn_id)
                            if len(user_text) + len(chunk) > 16000 or (key not in texts and len(texts) >= 512):
                                raise RelayProtocolError("Transcript overload")
                            user_text += chunk
                            texts[key] = user_text
                            transcript.observe_item(user_turn_id)
                            if finished:
                                await finalize_user_turn()
                            elif user_text:
                                await emit({
                                    "type": "transcript",
                                    "item_id": user_turn_id,
                                    "role": "user",
                                    "text": user_text,
                                    "final": False,
                                })

                    model_turn = server_content.get("modelTurn")
                    if isinstance(model_turn, dict):
                        parts = model_turn.get("parts")
                        if isinstance(parts, list):
                            for part in parts:
                                if not isinstance(part, dict) or part.get("thought") is True:
                                    continue
                                inline = part.get("inlineData")
                                if not isinstance(inline, dict):
                                    continue
                                mime = inline.get("mimeType")
                                if not isinstance(mime, str) or not mime.strip().lower().startswith("audio/pcm"):
                                    continue
                                await finalize_user_turn()
                                _validate_output_pcm_mime(mime)
                                encoded = inline.get("data", "")
                                if not isinstance(encoded, str) or len(encoded) > MAX_UPSTREAM_FRAME_BYTES:
                                    raise RelayProtocolError("Invalid output PCM")
                                try:
                                    pcm = base64.b64decode(encoded, validate=True)
                                except ValueError as exc:
                                    raise RelayProtocolError("Invalid output PCM") from exc
                                if len(pcm) % 2:
                                    raise RelayProtocolError("Invalid output PCM")
                                if not pcm:
                                    continue
                                rid = ensure_agent_response()
                                if len(audio_responses) < 256:
                                    audio_responses.add(rid)
                                for offset in range(0, len(pcm), MAX_OUTPUT_PCM_CHUNK_BYTES):
                                    chunk_pcm = pcm[offset:offset + MAX_OUTPUT_PCM_CHUNK_BYTES]
                                    await emit(
                                        {
                                            "type": "audio",
                                            "response_id": rid,
                                            "epoch": epoch,
                                            "sample_rate": 24000,
                                            "audio": base64.b64encode(chunk_pcm).decode("ascii"),
                                        },
                                        len(chunk_pcm) // 2,
                                    )

                    out_tr = server_content.get("outputTranscription")
                    if isinstance(out_tr, dict):
                        await finalize_user_turn()
                        chunk = out_tr.get("text", "")
                        if not isinstance(chunk, str):
                            raise RelayProtocolError("Invalid transcript identity")
                        finished = bool(out_tr.get("finished"))
                        if chunk or finished or agent_turn_id is not None:
                            rid = ensure_agent_response()
                            if agent_turn_id is None:
                                agent_turn_id = f"a-{turn_seq}"
                            key = ("agent", agent_turn_id)
                            if len(agent_text) + len(chunk) > 16000 or (key not in texts and len(texts) >= 512):
                                raise RelayProtocolError("Transcript overload")
                            agent_text += chunk
                            texts[key] = agent_text
                            transcript.observe_item(agent_turn_id)
                            if finished:
                                await finalize_agent_turn(rid)
                            elif agent_text:
                                await emit({
                                    "type": "transcript",
                                    "item_id": agent_turn_id,
                                    "role": "agent",
                                    "text": agent_text,
                                    "final": False,
                                })
                                if live_translator is not None:
                                    live_translator.on_agent_delta(agent_turn_id, agent_text)

                    if server_content.get("turnComplete") is True:
                        await finalize_user_turn()
                        await finalize_agent_turn(active_response)
                        active_response = None

            async def checkpoint() -> None:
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
                        checkpoint_task = queue_relay_snapshot(SessionLocal, sid, capture_owner, "gemini", snapshot)
                        last_snapshot = snapshot

            async def monitor() -> None:
                while True:
                    await asyncio.sleep(5)
                    if time.monotonic() - last_client > 30:
                        return
                    if admin_test is not None:
                        continue
                    with SessionLocal() as db:
                        owner_openid = db.query(ConversationSession.openid).filter_by(session_id=sid).one()[0]
                        quota = lock_quota(db, owner_openid)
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

            tasks = [
                asyncio.create_task(write_client()),
                asyncio.create_task(write_upstream()),
                asyncio.create_task(read_client()),
            ]
            init = asyncio.create_task(initialize())
            setup_deadline = asyncio.create_task(asyncio.sleep(10))
            tasks.extend([init, setup_deadline])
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

            async def wrap_watcher() -> None:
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
                            "clientContent": {
                                "turns": [{"role": "user", "parts": [{"text": wrap_instruction(lead)}]}],
                                "turnComplete": True,
                            }
                        })
                    except Exception:
                        logger.warning("Gemini wrap cue failed sid=%s", sid)
                await stop.wait()

            read = asyncio.create_task(read_upstream())
            tasks.extend([
                read,
                asyncio.create_task(monitor()),
                asyncio.create_task(checkpoint()),
                asyncio.create_task(asyncio.sleep(limit)),
                asyncio.create_task(stop.wait()),
            ])
            if admin_test is None and wrap_lead_seconds(limit) > 0:
                tasks.append(asyncio.create_task(wrap_watcher()))
            finished, _ = await asyncio.wait(
                [task for task in tasks if task is not init],
                return_when=asyncio.FIRST_COMPLETED,
            )
            for task in finished:
                task.result()
            capture_failed |= read in finished and not go_away_received
    except asyncio.CancelledError:
        if not stop.is_set():
            capture_failed = True
            raise
    except RelayProtocolError as exc:
        capture_failed = True
        definition = gemini_definition(str(exc))
        _record_gemini_failure(
            definition,
            sid=sid,
            identity=identity,
            phase=phase,
            provider_model=provider_model,
            responses=responses,
            usage_complete=saw_usage and not capture_failed and active_response is None,
        )
        logger.warning("Gemini relay stopped: code=%s", definition.code)
        try:
            await asyncio.wait_for(websocket.send_json({"type": "error", "message": "实时对话连接中断，请重试"}), 1)
        except Exception:
            pass
    except (OSError, ConnectionClosed, asyncio.TimeoutError):
        capture_failed = True
        definition = (
            GEMINI_EVENTS["readiness_timeout"]
            if phase == "initializing" and not ready
            else GEMINI_EVENTS["upstream_transport_error"]
        )
        _record_gemini_failure(
            definition,
            sid=sid,
            identity=identity,
            phase=phase,
            provider_model=provider_model,
            responses=responses,
            usage_complete=saw_usage and not capture_failed and active_response is None,
        )
        logger.warning("Gemini relay stopped: code=%s", definition.code)
        try:
            await asyncio.wait_for(websocket.send_json({"type": "error", "message": "实时对话连接中断，请重试"}), 1)
        except Exception:
            pass
    except Exception as exc:
        capture_failed = True
        definition = gemini_definition("")
        _record_gemini_failure(
            definition,
            sid=sid,
            identity=identity,
            phase=phase,
            provider_model=provider_model,
            responses=responses,
            usage_complete=saw_usage and not capture_failed and active_response is None,
        )
        logger.warning("Gemini relay stopped: code=%s exception=%s", definition.code, type(exc).__name__)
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
        had_unfinalized = bool(user_text.strip() or agent_text.strip() or (texts.keys() - final_keys))
        if user_turn_id and user_text.strip():
            transcript.add_final("user", user_turn_id, user_text, None)
        if agent_turn_id and agent_text.strip():
            transcript.add_final("agent", agent_turn_id, agent_text, active_response)
        usage_complete = bool(saw_usage and not capture_failed and active_response is None)
        try:
            if admin_test is None:
                try:
                    with SessionLocal() as db:
                        finalize_relay(
                            db,
                            sid,
                            seconds,
                            usage=json.dumps(usage),
                            complete=usage_complete,
                            provider="gemini",
                        )
                except Exception:
                    _record_gemini_failure(
                        GEMINI_EVENTS["settlement_failed"],
                        sid=sid,
                        identity=identity,
                        phase="finalizing",
                        provider_model=provider_model,
                        responses=responses,
                        usage_complete=usage_complete,
                    )
                    logger.warning("Gemini relay settlement failed")
            if ready and capture_owner:
                partial = (
                    capture_failed
                    or bool(active_response)
                    or had_unfinalized
                    or bool(audio_responses - final_responses)
                )
                queue_relay_snapshot(
                    SessionLocal,
                    sid,
                    capture_owner,
                    "gemini",
                    transcript.snapshot(suppressed, partial),
                    final=True,
                    predecessor=checkpoint_task,
                )
            try:
                await asyncio.wait_for(websocket.send_json({"type": "ended"}), 1)
                await asyncio.wait_for(websocket.close(code=1000), 1)
            except Exception:
                pass
        finally:
            _running.pop(sid, None)
            done.set()
