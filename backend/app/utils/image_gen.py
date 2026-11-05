"""Bounded ElevenLabs Flows jobs; provider failures never discard content."""

import asyncio
import hashlib
import logging
import re
import uuid
from pathlib import Path
from typing import Optional
from urllib.parse import urlsplit

import httpx
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.daily import DailyContent

logger = logging.getLogger("easyspeak.image_gen")
MAX_IMAGE_BYTES = 10 * 1024 * 1024
IMAGE_NAME = re.compile(r"^[a-f0-9]{64}\.(png|jpg|webp)$")
CATEGORY_SCENES = {
    "life": "A neighborhood cafe counter, coffee and a friendly everyday exchange",
    "travel": "A traveler with a suitcase asking directions at a city transit stop",
    "work": "Two colleagues discussing a project across a tidy modern desk",
    "social": "Friends sharing a relaxed conversation at a park picnic table",
    "shopping": "A shopper choosing fresh groceries at a neighborhood store",
    "health": "A calm clinic reception with a professional greeting a visitor",
    "education": "Learners practicing English around a library study table",
    "communication": "A desk with a phone, an open laptop and a personal note",
    "emergency": "A first-aid station and a helper offering assistance, no injury",
    "entertainment": "Friends outside a cinema with music and film props, no lettering",
}
_STYLE = (
    "Editorial scene illustration for an English practice app. Flat cut-paper "
    "geometric shapes, crisp charcoal outlines, light neutral background, "
    "mint, coral, yellow and restrained violet accents, subtle paper texture. "
    "Show a recognizable setting with one coherent focal scene. Keep important "
    "subjects in the middle third with quiet space at the top and bottom for a "
    "wide cover crop. No text, letters, numbers, logos, UI frames or watermarks."
)


class ImageGenerationError(Exception):
    """Sanitized provider failure, safe for operator output."""


def image_generation_enabled() -> bool:
    settings = get_settings()
    return bool(settings.ELEVENLABS_IMAGE_ENABLED and settings.ELEVENLABS_API_KEY)


def build_prompt(theme_zh: str, theme_en: str, category: str, fallback: bool = False) -> str:
    subject = CATEGORY_SCENES.get(category, CATEGORY_SCENES["life"]) if fallback else f"{theme_zh} ({theme_en})"
    return f"{_STYLE} Scene: {subject}. Landscape 3:2 composition."


def theme_fingerprint(content: DailyContent) -> tuple[str, str, str]:
    return content.theme_zh, content.theme_en, content.category


def image_request(prompt: str) -> dict:
    model = get_settings().ELEVENLABS_IMAGE_MODEL
    body = {"model_id": model, "prompt": prompt, "aspect_ratio": "3:2"}
    if model in {"gpt-image-1", "gpt-image-1.5"}:
        body["quality"] = "low"
    elif model == "gemini-2.5-flash-image":
        pass
    elif model in {"gemini-3.1-flash-lite-image", "gemini-3.1-flash-image", "gemini-3-pro-image"}:
        body["resolution"] = "1K"
    else:
        raise ImageGenerationError("Unsupported model; use a documented low-cost Flows image model.")
    return body


def _payload(response: httpx.Response) -> dict:
    response.raise_for_status()
    data = response.json()
    if not isinstance(data, dict):
        raise ImageGenerationError("Invalid image job response.")
    return data


def _image_type(data: bytes, media_type: str) -> str:
    signatures = {
        "image/png": data.startswith(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg": data.startswith(b"\xff\xd8\xff"),
        "image/webp": data.startswith(b"RIFF") and data[8:12] == b"WEBP",
    }
    if not signatures.get(media_type):
        raise ImageGenerationError("Image output format does not match its content.")
    return media_type


async def _download(client: httpx.AsyncClient, url: str, media_type: str) -> bytes:
    parsed = urlsplit(url)
    allowed = {host.strip().lower() for host in get_settings().ELEVENLABS_IMAGE_DOWNLOAD_HOSTS.split(",")}
    if parsed.scheme != "https" or parsed.hostname not in allowed or parsed.username or parsed.password:
        raise ImageGenerationError("Image download host is not allowed.")
    chunks = []
    size = 0
    # Never forward the API key to the signed storage URL or follow redirects.
    async with client.stream("GET", url, follow_redirects=False) as response:
        response.raise_for_status()
        async for chunk in response.aiter_bytes():
            size += len(chunk)
            if size > MAX_IMAGE_BYTES:
                raise ImageGenerationError("Image exceeds the download size limit.")
            chunks.append(chunk)
    data = b"".join(chunks)
    _image_type(data, media_type)
    return data


async def _generate(prompt: str) -> tuple[bytes, str]:
    settings = get_settings()
    if not image_generation_enabled():
        raise ImageGenerationError("ElevenLabs image generation is disabled or unconfigured.")
    url = f"{settings.ELEVENLABS_API_BASE.rstrip('/')}/v1/flows/image"
    headers = {"xi-api-key": settings.ELEVENLABS_API_KEY}
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=False) as client:
        job = _payload(await client.post(url, headers=headers, json=image_request(prompt)))
        generation_id = job.get("id")
        if not isinstance(generation_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", generation_id):
            raise ImageGenerationError("Invalid image job ID.")
        interval = 2.0
        while True:
            await asyncio.sleep(interval)
            result = _payload(await client.get(f"{url}/{generation_id}", headers=headers))
            status = result.get("status")
            if status == "failed":
                raise ImageGenerationError("ElevenLabs image generation failed.")
            if status == "completed":
                output_url = result.get("content_url")
                media_type = result.get("content_mime_type")
                if not isinstance(output_url, str) or media_type not in {"image/png", "image/jpeg", "image/webp"}:
                    raise ImageGenerationError("Invalid image output.")
                return await _download(client, output_url, media_type), media_type
            if status not in {"pending", "generating"}:
                raise ImageGenerationError("Unknown image job state.")
            interval = min(interval * 1.5, 15.0)


async def generate_image(prompt: str) -> tuple[bytes, str]:
    try:
        return await asyncio.wait_for(_generate(prompt), timeout=get_settings().ELEVENLABS_IMAGE_TIMEOUT)
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        message = "ElevenLabs images require Pro+ and Flows permission." if status == 402 else f"Image provider rejected the request (HTTP {status})."
        raise ImageGenerationError(message) from None
    except (httpx.HTTPError, asyncio.TimeoutError, ValueError):
        raise ImageGenerationError("Image provider returned invalid data or timed out.") from None


def store_image(root: Path, data: bytes, media_type: str) -> str:
    _image_type(data, media_type)
    suffix = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}[media_type]
    filename = hashlib.sha256(data).hexdigest() + suffix
    root.mkdir(parents=True, exist_ok=True)
    temporary = root / f".{uuid.uuid4().hex}.tmp"
    try:
        temporary.write_bytes(data)
        temporary.replace(root / filename)
    finally:
        temporary.unlink(missing_ok=True)
    return filename


async def generate_content_image(
    db: Session, content: DailyContent, expected_theme: Optional[tuple[str, str, str]] = None,
) -> bool:
    if not image_generation_enabled():
        return False
    content_id = content.id
    snapshot = theme_fingerprint(content)
    if expected_theme is not None and snapshot != expected_theme:
        return False
    root = Path(get_settings().DAILY_IMAGE_DIR)
    previous_image = content.image_path
    if previous_image and (root / previous_image).is_file():
        return True
    try:
        prompt = build_prompt(*snapshot)
        db.rollback()  # Release the read transaction while waiting for the provider.
        data, media_type = await generate_image(prompt)
        filename = store_image(root, data, media_type)
        updated = db.query(DailyContent).filter(
            DailyContent.id == content_id,
            DailyContent.theme_zh == snapshot[0],
            DailyContent.theme_en == snapshot[1],
            DailyContent.category == snapshot[2],
            DailyContent.image_path == previous_image,
        ).update({DailyContent.image_path: filename}, synchronize_session=False)
        db.commit()
        return bool(updated)
    except (ImageGenerationError, OSError):
        db.rollback()
        logger.warning("daily image generation unavailable for content %s", content_id)
        return False
