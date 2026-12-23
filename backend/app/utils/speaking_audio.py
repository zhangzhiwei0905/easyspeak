"""ElevenLabs-only STT and TTS adapter for scenario translation practice."""
from collections import OrderedDict
from dataclasses import dataclass
import logging
import re
from typing import Optional
from urllib.parse import urlparse

import httpx

from app.config import Settings

logger = logging.getLogger(__name__)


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
    "eleven_v4",
    "eleven_v4_turbo",
})
_VOICE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_HAS_ENGLISH_LETTER_RE = re.compile(r"[A-Za-z]")
_HAS_WORD_CHAR_RE = re.compile(r"\w")
_HAS_ASCII_DIGIT_RE = re.compile(r"[0-9]")


def api_base(settings: Settings) -> str:
    base = (getattr(settings, "ELEVENLABS_API_BASE", "") or "").strip().rstrip("/")
    parsed = urlparse(base)
    if parsed.scheme != "https" or not parsed.netloc or parsed.username or parsed.password:
        raise SpeakingAudioError("elevenlabs_unavailable")
    return base


def _http_proxy(settings: Settings) -> Optional[str]:
    proxy = (getattr(settings, "ELEVENLABS_PROXY", "") or "").strip()
    return proxy or None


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


def _normalize_english_language(language: object) -> Optional[str]:
    if language is None:
        return None
    if not isinstance(language, str):
        raise SpeakingAudioError("unsupported_language")
    normalized = language.strip().lower().replace("_", "-")
    if normalized in {"en", "eng"} or normalized.startswith("en-"):
        return "en"
    raise SpeakingAudioError("unsupported_language")


def validate_english_transcript(raw_text: object) -> str:
    """Validate spoken or typed English translation text."""
    if not isinstance(raw_text, str) or not raw_text.strip():
        raise SpeakingAudioError("empty_transcript")
    text = raw_text.strip()
    if len(text) > 2000:
        raise SpeakingAudioError("transcript_too_long")
    if not _HAS_ENGLISH_LETTER_RE.search(text):
        if not _HAS_WORD_CHAR_RE.search(text):
            raise SpeakingAudioError("empty_transcript")
        if not _HAS_ASCII_DIGIT_RE.search(text):
            raise SpeakingAudioError("unsupported_language")
    return text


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
    upload_mime = (content_type or "audio/webm").split(";", 1)[0].strip() or "audio/webm"
    try:
        async with httpx.AsyncClient(timeout=30.0, proxy=_http_proxy(settings)) as client:
            response = await client.post(
                f"{base}/v1/speech-to-text",
                headers={"xi-api-key": settings.ELEVENLABS_API_KEY},
                files={"file": (filename or "speech.webm", audio, upload_mime)},
                data={
                    "model_id": model,
                    "language_code": "en",
                    "no_verbatim": "true",
                    "tag_audio_events": "false",
                    "diarize": "false",
                },
            )
    except httpx.HTTPError as exc:
        logger.warning(
            "speaking STT transport error model=%s bytes=%d mime=%s err=%s",
            model, len(audio), upload_mime, type(exc).__name__,
        )
        raise SpeakingAudioError("stt_failed") from exc
    if response.status_code != 200:
        logger.warning(
            "speaking STT non-200 model=%s status=%d bytes=%d mime=%s",
            model, response.status_code, len(audio), upload_mime,
        )
        raise SpeakingAudioError("stt_failed")
    try:
        payload = response.json()
    except ValueError as exc:
        logger.warning(
            "speaking STT invalid JSON model=%s status=%d bytes=%d mime=%s",
            model, response.status_code, len(audio), upload_mime,
        )
        raise SpeakingAudioError("stt_failed") from exc
    if not isinstance(payload, dict):
        raise SpeakingAudioError("stt_failed")
    raw_text = payload.get("text")
    raw_language = payload.get("language_code")
    probability = _number(payload.get("language_probability"))
    audio_secs = _number(payload.get("audio_duration_secs"))
    if not isinstance(raw_text, str) or not raw_text.strip():
        logger.warning(
            "speaking STT empty_transcript model=%s bytes=%d mime=%s lang=%s prob=%s stt_secs=%s",
            model, len(audio), upload_mime, raw_language, probability, audio_secs,
        )
        raise SpeakingAudioError("empty_transcript")
    try:
        text = validate_english_transcript(raw_text)
    except SpeakingAudioError as exc:
        if exc.code == "empty_transcript":
            logger.warning(
                "speaking STT punctuation_only model=%s bytes=%d mime=%s lang=%s stt_secs=%s text_len=%d",
                model, len(audio), upload_mime, raw_language, audio_secs, len(raw_text.strip()),
            )
        elif exc.code == "unsupported_language":
            logger.warning(
                "speaking STT non_english_text model=%s bytes=%d mime=%s lang=%s prob=%s stt_secs=%s text_len=%d",
                model, len(audio), upload_mime, raw_language, probability, audio_secs, len(raw_text.strip()),
            )
        raise
    try:
        normalized_lang = _normalize_english_language(raw_language)
    except SpeakingAudioError:
        logger.warning(
            "speaking STT unsupported_language model=%s bytes=%d mime=%s lang=%s prob=%s stt_secs=%s text_len=%d",
            model, len(audio), upload_mime, raw_language, probability, audio_secs, len(text),
        )
        raise
    if probability is not None and not 0 <= probability <= 1:
        raise SpeakingAudioError("stt_failed")
    return TranscriptResult(
        text=text,
        language_code=normalized_lang,
        language_probability=probability,
        audio_duration_seconds=audio_secs,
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
        async with httpx.AsyncClient(timeout=30.0, proxy=_http_proxy(settings)) as client:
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
