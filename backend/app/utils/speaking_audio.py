"""ElevenLabs-only STT and TTS adapter for scenario translation practice."""
from collections import OrderedDict
from dataclasses import dataclass
import re
from typing import Optional
from urllib.parse import urlparse

import httpx

from app.config import Settings


class SpeakingAudioError(RuntimeError):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class TranscriptResult:
    text: str
    language_code: Optional[str]
    language_probability: Optional[float]
    audio_duration_seconds: Optional[float]


_CACHE_MAX = 64
_tts_cache: OrderedDict[tuple[str, str, str, str], bytes] = OrderedDict()
STT_MODEL_IDS = frozenset({"scribe_v2", "scribe_v3"})
TTS_MODEL_IDS = frozenset({
    "eleven_multilingual_v2",
    "eleven_turbo_v2_5",
    "eleven_flash_v2_5",
})
_VOICE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def api_base(settings: Settings) -> str:
    base = (getattr(settings, "ELEVENLABS_API_BASE", "") or "").strip().rstrip("/")
    parsed = urlparse(base)
    if parsed.scheme != "https" or not parsed.netloc or parsed.username or parsed.password:
        raise SpeakingAudioError("elevenlabs_unavailable")
    return base


def provider_ready(settings: Settings) -> bool:
    try:
        api_base(settings)
    except SpeakingAudioError:
        return False
    stt_model = getattr(settings, "ELEVENLABS_STT_MODEL", "").strip()
    tts_model = getattr(settings, "ELEVENLABS_TTS_MODEL", "").strip()
    voice_id = getattr(settings, "ELEVENLABS_TTS_VOICE_ID", "").strip()
    return bool(
        getattr(settings, "ELEVENLABS_API_KEY", "")
        and stt_model in STT_MODEL_IDS
        and tts_model in TTS_MODEL_IDS
        and _VOICE_ID_RE.fullmatch(voice_id)
    )


def _number(value) -> Optional[float]:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    return None


async def transcribe_audio(
    settings: Settings,
    audio: bytes,
    *,
    filename: str,
    content_type: str,
) -> TranscriptResult:
    base = api_base(settings)
    model = getattr(settings, "ELEVENLABS_STT_MODEL", "").strip()
    if (
        not getattr(settings, "ELEVENLABS_API_KEY", "")
        or model not in STT_MODEL_IDS
    ):
        raise SpeakingAudioError("elevenlabs_unavailable")
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                f"{base}/v1/speech-to-text",
                headers={"xi-api-key": settings.ELEVENLABS_API_KEY},
                files={"file": (filename or "speech.webm", audio, content_type)},
                data={
                    "model_id": model,
                    "language_code": "en",
                    "no_verbatim": "true",
                    "tag_audio_events": "false",
                    "diarize": "false",
                },
            )
    except httpx.HTTPError as exc:
        raise SpeakingAudioError("stt_failed") from exc
    if response.status_code != 200:
        raise SpeakingAudioError("stt_failed")
    try:
        payload = response.json()
    except ValueError as exc:
        raise SpeakingAudioError("stt_failed") from exc
    if not isinstance(payload, dict):
        raise SpeakingAudioError("stt_failed")
    text = payload.get("text")
    if not isinstance(text, str) or not text.strip():
        raise SpeakingAudioError("empty_transcript")
    text = text.strip()
    if len(text) > 2000:
        raise SpeakingAudioError("transcript_too_long")
    language = payload.get("language_code")
    if language is not None and (not isinstance(language, str) or language.lower() != "en"):
        raise SpeakingAudioError("unsupported_language")
    probability = _number(payload.get("language_probability"))
    if probability is not None and not 0 <= probability <= 1:
        raise SpeakingAudioError("stt_failed")
    return TranscriptResult(
        text=text,
        language_code=language.lower() if isinstance(language, str) else None,
        language_probability=probability,
        audio_duration_seconds=_number(payload.get("audio_duration_secs")),
    )


async def synthesize_speech(settings: Settings, text: str) -> bytes:
    base = api_base(settings)
    api_key = getattr(settings, "ELEVENLABS_API_KEY", "")
    model = getattr(settings, "ELEVENLABS_TTS_MODEL", "").strip()
    voice_id = getattr(settings, "ELEVENLABS_TTS_VOICE_ID", "").strip()
    if (
        not api_key
        or model not in TTS_MODEL_IDS
        or not _VOICE_ID_RE.fullmatch(voice_id)
    ):
        raise SpeakingAudioError("elevenlabs_unavailable")
    if not text.strip() or len(text) > 1200:
        raise SpeakingAudioError("invalid_playback_text")
    cache_key = (base, model, voice_id, text.strip())
    cached = _tts_cache.get(cache_key)
    if cached is not None:
        _tts_cache.move_to_end(cache_key)
        return cached
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                f"{base}/v1/text-to-speech/{voice_id}",
                params={"output_format": "mp3_44100_128"},
                headers={
                    "xi-api-key": api_key,
                    "Accept": "audio/mpeg",
                    "Content-Type": "application/json",
                },
                json={"text": text.strip(), "model_id": model},
            )
    except httpx.HTTPError as exc:
        raise SpeakingAudioError("tts_failed") from exc
    if response.status_code != 200 or len(response.content) < 500:
        raise SpeakingAudioError("tts_failed")
    if len(response.content) > 8 * 1024 * 1024:
        raise SpeakingAudioError("tts_failed")
    content = bytes(response.content)
    _tts_cache[cache_key] = content
    if len(_tts_cache) > _CACHE_MAX:
        _tts_cache.popitem(last=False)
    return content
