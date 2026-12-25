"""Bounded backend-owned Gemini Live Duplex WebSocket relay (Live Interactions API v1beta).

Speaks `wss://generativelanguage.googleapis.com/{api_version}/interactions/live` upstream while
exposing the same normalized client WebSocket contract as `gemini_relay` and `qwen_relay`.
"""
import asyncio
import base64
import json
import logging
import time
from datetime import timedelta
from typing import Optional

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

from app.config import get_settings
from app.database import SessionLocal
from app.models.quota import ConversationSession
from app.utils.conversation_policy import parse_policy_snapshot
from app.utils.conversation_provider import (
    DEFAULT_GEMINI_DUPLEX_SYSTEM_PROMPT,
    GEMINI_DUPLEX_DEFAULT_MODEL,
    gemini_duplex_thinking_level,
    gemini_duplex_url,
    gemini_proxy,
    get_gemini_duplex_system_prompt,
)
from app.utils.conversation_sessions import finalize_relay, lock_quota, now
from app.utils.conversation_live_translation import LiveTranslationPipeline
from app.utils.conversation_transcripts import RelayTranscript, queue_relay_snapshot
from app.utils.gemini_relay import (
    GEMINI_OPENING_PROMPT,
    RelayProtocolError,
    _is_session_revoked,
    _validate_output_pcm_mime,
    decode_gemini_frame,
)
from app.utils.user_exception_events import (
    GEMINI_EVENTS,
    ExceptionDefinition,
    UserExceptionEvent,
    gemini_definition,
    new_event_id,
)
from app.utils.user_exceptions import enqueue_user_exception
from app.utils.user_identity import UserIdentitySnapshot, identity_from_openid

logger = logging.getLogger("easyspeak.gemini_duplex_relay")
TRANSCRIPT_CHECKPOINT_SECONDS = 5
MAX_UPSTREAM_FRAME_BYTES = 1_048_576
MAX_OUTPUT_PCM_CHUNK_BYTES = 48_000
MAX_QUEUED_OUTPUT_SAMPLES = 240_000
INPUT_BYTES_PER_SECOND = 32_000
MAX_INPUT_FRAME_BYTES = 19_200
MAX_INPUT_BURST_BYTES = 96_000.0
UPSTREAM_SEND_TIMEOUT_SECONDS = 5.0
CLIENT_SEND_TIMEOUT_SECONDS = 5.0
SILENCE_KEEPALIVE_INTERVAL_SECONDS = 5.0
SILENCE_KEEPALIVE_CHECK_SECONDS = 2.0
SILENCE_FRAME_BYTES = 6400  # 200ms of 16kHz 16-bit mono zero PCM

READY_EVENT_TYPES = ("interaction.start", "interaction.created", "interaction.status_update")
MEDIA_AUDIO_EVENT_TYPES = ("output.audio.append", "output.audio.delta", "media.audio")
TRANSCRIPT_START_EVENT_TYPES = ("transcript.start", "output.transcript.start")
TRANSCRIPT_DELTA_EVENT_TYPES = ("output.transcript.delta", "transcript.delta", "content.delta")
TRANSCRIPT_STOP_EVENT_TYPES = ("output.transcript.stop", "transcript.stop")

_running: dict[str, tuple[asyncio.Event, asyncio.Event]] = {}


def _record_duplex_failure(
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
        "provider": "gemini_duplex",
        "response_count": len(responses or ()),
        "usage_complete": bool(usage_complete),
    }
    if provider_model:
        metadata["provider_model"] = provider_model
    enqueue_user_exception(UserExceptionEvent(
        event_id=new_event_id(),
        occurred_at=now(),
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


def _event_type(event: dict) -> str:
    raw = event.get("event_type") or event.get("type") or ""
    return raw if isinstance(raw, str) else ""


def _status_is_failed(event: dict) -> bool:
    for candidate in (event.get("status"), (event.get("interaction") or {}).get("status") if isinstance(event.get("interaction"), dict) else None):
        if isinstance(candidate, str) and candidate.lower() in ("failed", "error", "aborted"):
            return True
    return False


def _format_upstream_error(event: dict, api_key: str = "") -> str:
    """Extract sanitized upstream error code/status/message for server logs."""
    err = event.get("error") if isinstance(event.get("error"), dict) else {}
    parts: list[str] = []
    code = err.get("code") or event.get("code")
    if isinstance(code, str) and code.strip():
        parts.append(f"code={code.strip()}")
    status = err.get("status") or event.get("status")
    if isinstance(status, str) and status.strip():
        parts.append(f"status={status.strip()}")
    ev_type = _event_type(event)
    if ev_type:
        parts.append(f"event={ev_type}")
    message = err.get("message") or event.get("message")
    if isinstance(message, str) and message.strip():
        parts.append(f"message={message.strip()}")
    detail = " ".join(parts) or "unknown"
    if api_key:
        detail = detail.replace(api_key, "[redacted]")
    detail = detail.replace("\r", " ").replace("\n", " ").strip()
    return detail[:240]


async def run_gemini_duplex_relay(websocket, sid: str, settings, *, admin_test=None) -> None:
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
    open_streams: dict[str, dict] = {}
    transcript = RelayTranscript()
    final_keys: set[tuple[str, str]] = set()
    audio_responses: set[str] = set()
    final_responses: set[str] = set()
    turn_seq = 0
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
    last_upstream_audio_sent = time.monotonic()
    budget = MAX_INPUT_BURST_BYTES
    last_input = time.monotonic()
    control_count = 0
    control_window = time.monotonic()
    initial_events: list[dict] = []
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
            url = gemini_duplex_url(settings, provider_model)
            proxy = gemini_proxy(settings)
            thinking_level = gemini_duplex_thinking_level(settings)
            voice = (getattr(settings, "GEMINI_DUPLEX_VOICE", "Fola") or "Fola").strip()
            language = (getattr(settings, "GEMINI_DUPLEX_LANGUAGE", "en-US") or "en-US").strip()
            instructions = (admin_test.system_prompt or DEFAULT_GEMINI_DUPLEX_SYSTEM_PROMPT).strip()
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
                provider_model = (
                    session.provider_model or getattr(settings, "GEMINI_DUPLEX_MODEL", GEMINI_DUPLEX_DEFAULT_MODEL)
                ).strip()
                url = gemini_duplex_url(settings, provider_model)
                proxy = gemini_proxy(settings)
                thinking_level = gemini_duplex_thinking_level(settings)
                voice = (getattr(settings, "GEMINI_DUPLEX_VOICE", "Fola") or "Fola").strip()
                language = (getattr(settings, "GEMINI_DUPLEX_LANGUAGE", "en-US") or "en-US").strip()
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
                    if (
                        getattr(session, "mode", "free") == "topic"
                        and isinstance(scenario.get("opening_prompt"), str)
                        and scenario["opening_prompt"].strip()
                    ):
                        opening_prompt = scenario["opening_prompt"].strip()
                    else:
                        opening_prompt = GEMINI_OPENING_PROMPT
                else:
                    instructions, _ = get_gemini_duplex_system_prompt(db)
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
            send_lock = asyncio.Lock()

            async def send_upstream(payload: dict, timeout: float = UPSTREAM_SEND_TIMEOUT_SECONDS) -> None:
                async with send_lock:
                    await asyncio.wait_for(upstream.send(json.dumps(payload)), timeout)

            async def send_audio_chunk(chunk: bytes) -> None:
                nonlocal last_upstream_audio_sent
                await send_upstream({
                    "event_type": "input.audio.append",
                    "data": base64.b64encode(chunk).decode("ascii"),
                })
                last_upstream_audio_sent = time.monotonic()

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
                        if upstream_audio_queue.qsize() >= 3 and len(chunk) < SILENCE_FRAME_BYTES:
                            parts = [chunk]
                            total = len(chunk)
                            while not upstream_audio_queue.empty():
                                nxt = upstream_audio_queue.get_nowait()
                                if total + len(nxt) > SILENCE_FRAME_BYTES:
                                    carry = nxt
                                    break
                                parts.append(nxt)
                                total += len(nxt)
                                consumed += len(nxt)
                            chunk = b"".join(parts)
                        await send_audio_chunk(chunk)
                    finally:
                        queued_input_bytes = max(0, queued_input_bytes - consumed)
                        if queued_input_bytes == 0 and carry is None and upstream_audio_queue.empty():
                            upstream_drained.set()

            async def keepalive_silence() -> None:
                silence = b"\x00" * SILENCE_FRAME_BYTES
                while True:
                    await asyncio.sleep(SILENCE_KEEPALIVE_CHECK_SECONDS)
                    if ready and time.monotonic() - last_upstream_audio_sent >= SILENCE_KEEPALIVE_INTERVAL_SECONDS:
                        await send_audio_chunk(silence)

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

            def ensure_agent_response() -> str:
                nonlocal turn_seq, active_response
                if active_response is not None:
                    return active_response
                turn_seq += 1
                rid = f"gd-{turn_seq}"
                if len(responses) >= 256:
                    raise RelayProtocolError("Too many responses")
                responses.add(rid)
                active_response = rid
                return rid

            async def finalize_stream(stream_id: str) -> None:
                entry = open_streams.pop(stream_id, None)
                if not entry:
                    return
                text = (entry["final_text"] + entry["interim_text"]).strip()
                role = entry["role"]
                item_id = entry["item_id"]
                rid = entry.get("response_id") or active_response
                if text:
                    if role == "agent":
                        if transcript.add_final("agent", item_id, text, rid):
                            if rid and len(final_responses) < 256:
                                final_responses.add(rid)
                    else:
                        transcript.add_final("user", item_id, text, None)
                    final_keys.add((role, item_id))
                    await emit({"type": "transcript", "item_id": item_id, "role": role, "text": text, "final": True})
                    if role == "agent" and live_translator is not None:
                        live_translator.on_agent_final(item_id, text)

            async def finalize_all_streams() -> None:
                for stream_id in list(open_streams.keys()):
                    await finalize_stream(stream_id)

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
                            await finalize_all_streams()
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
                nonlocal ready, started, limit, phase, last_upstream_audio_sent
                full_instruction = instructions
                if opening_prompt.strip():
                    full_instruction = (
                        f"{instructions}\n\n"
                        f"Begin the conversation immediately with a brief opening aligned to: {opening_prompt.strip()}"
                    )
                generation_config: dict = {
                    "speech_config": [{"voice": voice, "language": language}],
                    "audio_config": {"input_stream": "audio/pcm;rate=16000"},
                }
                if thinking_level is not None:
                    generation_config["thinking_level"] = thinking_level
                create_payload = {
                    "event_type": "interaction.create",
                    "model": provider_model,
                    "store": False,
                    "system_instruction": full_instruction,
                    "generation_config": generation_config,
                }
                await send_upstream(create_payload)
                last_upstream_audio_sent = time.monotonic()

                while True:
                    event = decode_gemini_frame(await upstream.recv())
                    ev_type = _event_type(event)
                    if "error" in event or ev_type in ("error", "interaction.failed") or _status_is_failed(event):
                        logger.warning(
                            "Gemini Duplex upstream init error: model=%s detail=%s",
                            provider_model,
                            _format_upstream_error(event, getattr(settings, "GEMINI_API_KEY", "") or ""),
                        )
                        raise RelayProtocolError("Upstream initialization rejected")
                    if ev_type.startswith("step."):
                        continue
                    if ev_type in READY_EVENT_TYPES:
                        break
                    if (
                        ev_type in MEDIA_AUDIO_EVENT_TYPES
                        or ev_type in TRANSCRIPT_START_EVENT_TYPES
                        or ev_type in TRANSCRIPT_DELTA_EVENT_TYPES
                    ):
                        initial_events.append(event)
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
                    "full_duplex": True,
                    "live_translation": live_translator is not None,
                })
                await send_audio_chunk(b"\x00" * SILENCE_FRAME_BYTES)

            async def handle_upstream_event(event: dict) -> bool:
                nonlocal epoch, active_response, saw_usage, turn_seq, go_away_received
                ev_type = _event_type(event)
                if ev_type.startswith("step."):
                    return True
                if "error" in event or ev_type in ("error", "interaction.failed") or _status_is_failed(event):
                    logger.warning(
                        "Gemini Duplex upstream session error: model=%s detail=%s",
                        provider_model,
                        _format_upstream_error(event, getattr(settings, "GEMINI_API_KEY", "") or ""),
                    )
                    raise RelayProtocolError("Upstream rejected session")

                if ev_type in ("interaction.status_update", "session.usage"):
                    meta = event.get("usage") or event.get("usage_metadata") or event.get("usageMetadata")
                    if isinstance(meta, dict):
                        if len(json.dumps(meta)) > 8192:
                            raise RelayProtocolError("Usage overload")
                        usage_key = active_response or f"duplex-{turn_seq}"
                        if len(usage) >= 256 and usage_key not in usage:
                            raise RelayProtocolError("Usage overload")
                        usage[usage_key] = meta
                        saw_usage = True
                        await emit({"type": "usage", "complete": False})
                    return True

                if ev_type in ("interaction.requires_reconnection", "interaction.completed"):
                    go_away_received = True
                    await finalize_all_streams()
                    active_response = None
                    return False

                if ev_type == "output.interrupted":
                    epoch += 1
                    if active_response:
                        suppressed.add(active_response)
                    await finalize_all_streams()
                    active_response = None
                    await emit({"type": "interrupted", "epoch": epoch})
                    return True

                if ev_type == "output.audio.stop":
                    active_response = None
                    return True

                if ev_type in MEDIA_AUDIO_EVENT_TYPES:
                    mime = event.get("mime_type") or event.get("mimeType")
                    if isinstance(mime, str) and mime.strip():
                        _validate_output_pcm_mime(mime)
                    encoded = event.get("data") or event.get("audio") or event.get("delta") or ""
                    if not isinstance(encoded, str) or len(encoded) > MAX_UPSTREAM_FRAME_BYTES:
                        raise RelayProtocolError("Invalid output PCM")
                    try:
                        pcm = base64.b64decode(encoded, validate=True)
                    except ValueError as exc:
                        raise RelayProtocolError("Invalid output PCM") from exc
                    if len(pcm) % 2:
                        raise RelayProtocolError("Invalid output PCM")
                    if not pcm:
                        return True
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
                    return True

                if ev_type in TRANSCRIPT_START_EVENT_TYPES:
                    stream_id = event.get("transcript_id")
                    if not isinstance(stream_id, str) or not stream_id:
                        stream_id = f"tr-{turn_seq + 1}"
                    source = str(event.get("source") or "model").lower()
                    role = "user" if source == "user" else "agent"
                    if stream_id not in open_streams:
                        turn_seq += 1
                        rid = ensure_agent_response() if role == "agent" else None
                        item_id = f"{'u' if role == 'user' else 'a'}-{turn_seq}"
                        open_streams[stream_id] = {
                            "role": role,
                            "final_text": "",
                            "interim_text": "",
                            "item_id": item_id,
                            "response_id": rid,
                        }
                        transcript.observe_item(item_id)
                    return True

                if ev_type in TRANSCRIPT_DELTA_EVENT_TYPES:
                    stream_id = event.get("transcript_id")
                    if not isinstance(stream_id, str) or not stream_id:
                        stream_id = f"default-{event.get('source') or 'model'}"
                    entry = open_streams.get(stream_id)
                    if entry is None:
                        source = str(event.get("source") or "model").lower()
                        role = "user" if source == "user" else "agent"
                        turn_seq += 1
                        rid = ensure_agent_response() if role == "agent" else None
                        item_id = f"{'u' if role == 'user' else 'a'}-{turn_seq}"
                        entry = {
                            "role": role,
                            "final_text": "",
                            "interim_text": "",
                            "item_id": item_id,
                            "response_id": rid,
                        }
                        open_streams[stream_id] = entry
                        transcript.observe_item(item_id)
                    chunk = event.get("text") if isinstance(event.get("text"), str) else event.get("delta")
                    if chunk is None:
                        return True
                    if not isinstance(chunk, str):
                        raise RelayProtocolError("Invalid transcript identity")
                    tr_type = str(event.get("transcription_type") or "").lower()
                    key = (entry["role"], entry["item_id"])
                    if tr_type == "interim":
                        if len(entry["final_text"]) + len(chunk) > 16000 or (key not in texts and len(texts) >= 512):
                            raise RelayProtocolError("Transcript overload")
                        entry["interim_text"] = chunk
                    else:
                        if len(entry["final_text"]) + len(chunk) > 16000 or (key not in texts and len(texts) >= 512):
                            raise RelayProtocolError("Transcript overload")
                        entry["final_text"] += chunk
                        entry["interim_text"] = ""
                    display = entry["final_text"] + entry["interim_text"]
                    texts[key] = display
                    if display:
                        await emit({
                            "type": "transcript",
                            "item_id": entry["item_id"],
                            "role": entry["role"],
                            "text": display,
                            "final": False,
                        })
                        if (
                            entry["role"] == "agent"
                            and tr_type != "interim"
                            and entry["final_text"]
                            and live_translator is not None
                        ):
                            live_translator.on_agent_delta(entry["item_id"], entry["final_text"])
                    return True

                if ev_type in TRANSCRIPT_STOP_EVENT_TYPES:
                    stream_id = event.get("transcript_id")
                    if isinstance(stream_id, str) and stream_id in open_streams:
                        await finalize_stream(stream_id)
                    return True

                return True

            async def read_upstream() -> None:
                while initial_events:
                    keep_going = await handle_upstream_event(initial_events.pop(0))
                    if not keep_going:
                        return
                async for raw in upstream:
                    event = decode_gemini_frame(raw)
                    keep_going = await handle_upstream_event(event)
                    if not keep_going:
                        break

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
                        checkpoint_task = queue_relay_snapshot(
                            SessionLocal, sid, capture_owner, "gemini_duplex", snapshot
                        )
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

            try:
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

                read = asyncio.create_task(read_upstream())
                tasks.extend([
                    read,
                    asyncio.create_task(keepalive_silence()),
                    asyncio.create_task(monitor()),
                    asyncio.create_task(checkpoint()),
                    asyncio.create_task(asyncio.sleep(limit)),
                    asyncio.create_task(stop.wait()),
                ])
                finished, _ = await asyncio.wait(
                    [task for task in tasks if task is not init],
                    return_when=asyncio.FIRST_COMPLETED,
                )
                for task in finished:
                    task.result()
                capture_failed |= read in finished and not go_away_received
            finally:
                if ready:
                    try:
                        await send_upstream({"event_type": "interaction.complete"}, timeout=1.0)
                    except Exception:
                        pass
    except asyncio.CancelledError:
        if not stop.is_set():
            capture_failed = True
            raise
    except RelayProtocolError as exc:
        capture_failed = True
        definition = gemini_definition(str(exc))
        _record_duplex_failure(
            definition,
            sid=sid,
            identity=identity,
            phase=phase,
            provider_model=provider_model,
            responses=responses,
            usage_complete=saw_usage and not capture_failed and active_response is None,
        )
        logger.warning("Gemini Duplex relay stopped: code=%s", definition.code)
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
        _record_duplex_failure(
            definition,
            sid=sid,
            identity=identity,
            phase=phase,
            provider_model=provider_model,
            responses=responses,
            usage_complete=saw_usage and not capture_failed and active_response is None,
        )
        logger.warning("Gemini Duplex relay stopped: code=%s", definition.code)
        try:
            await asyncio.wait_for(websocket.send_json({"type": "error", "message": "实时对话连接中断，请重试"}), 1)
        except Exception:
            pass
    except Exception as exc:
        capture_failed = True
        definition = gemini_definition("")
        _record_duplex_failure(
            definition,
            sid=sid,
            identity=identity,
            phase=phase,
            provider_model=provider_model,
            responses=responses,
            usage_complete=saw_usage and not capture_failed and active_response is None,
        )
        logger.warning("Gemini Duplex relay stopped: code=%s exception=%s", definition.code, type(exc).__name__)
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
        had_unfinalized = bool(open_streams or (texts.keys() - final_keys))
        for entry in list(open_streams.values()):
            text = (entry["final_text"] + entry["interim_text"]).strip()
            if text:
                transcript.add_final(
                    entry["role"],
                    entry["item_id"],
                    text,
                    entry.get("response_id") if entry["role"] == "agent" else None,
                )
        open_streams.clear()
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
                            provider="gemini_duplex",
                        )
                except Exception:
                    _record_duplex_failure(
                        GEMINI_EVENTS["settlement_failed"],
                        sid=sid,
                        identity=identity,
                        phase="finalizing",
                        provider_model=provider_model,
                        responses=responses,
                        usage_complete=usage_complete,
                    )
                    logger.warning("Gemini Duplex relay settlement failed")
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
                    "gemini_duplex",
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
