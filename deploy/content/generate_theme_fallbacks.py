"""Plan or generate category covers with the documented ElevenLabs Flows API."""

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

import httpx
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

load_dotenv(BACKEND / ".env")
os.environ.setdefault("DATABASE_URL", "sqlite://")

from app.config import get_settings  # noqa: E402
from app.utils.image_gen import (  # noqa: E402
    CATEGORY_SCENES, ImageGenerationError, build_prompt, generate_image, store_image,
)

DEFAULT_OUTPUT = ROOT / "web/public/images/fallbacks"
DEFAULT_MANIFEST = ROOT / "web/src/lib/themeFallbacks.json"


async def check_access() -> None:
    settings = get_settings()
    if not settings.ELEVENLABS_API_KEY:
        raise ImageGenerationError("No ElevenLabs API key is configured.")
    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.get(
            settings.ELEVENLABS_API_BASE.rstrip("/") + "/v1/flows/image",
            headers={"xi-api-key": settings.ELEVENLABS_API_KEY},
            params={"page_size": 1},
        )
    if response.status_code == 402:
        raise ImageGenerationError("ElevenLabs images require a Pro+ plan; no generation was submitted.")
    if not response.is_success:
        raise ImageGenerationError(f"Image permission check failed (HTTP {response.status_code}).")
    print("ElevenLabs image access is available.")


async def generate(output: Path, manifest_path: Path, categories: list[str], force: bool) -> None:
    await check_access()
    if not get_settings().ELEVENLABS_IMAGE_ENABLED:
        raise ImageGenerationError("Set ELEVENLABS_IMAGE_ENABLED=true before paid generation.")
    manifest = json.loads(manifest_path.read_text()) if manifest_path.is_file() else {}
    for category in categories:
        previous = manifest.get(category, "")
        if previous and (output / Path(previous).name).is_file() and not force:
            print(f"keep {category}")
            continue
        data, media_type = await generate_image(build_prompt("", "", category, fallback=True))
        filename = store_image(output, data, media_type)
        manifest[category] = f"/images/fallbacks/{filename}"
        temporary = manifest_path.with_suffix(".tmp")
        temporary.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
        temporary.replace(manifest_path)
        print(f"generated {category}: {filename}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--category", choices=list(CATEGORY_SCENES), action="append")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--generate", action="store_true", help="Submit paid generation requests.")
    parser.add_argument("--check", action="store_true", help="Check permissions without generating.")
    args = parser.parse_args()
    try:
        if args.check:
            asyncio.run(check_access())
        elif args.generate:
            asyncio.run(generate(args.output, args.manifest, args.category or list(CATEGORY_SCENES), args.force))
        else:
            print(f"Provider: ElevenLabs Flows; model: {get_settings().ELEVENLABS_IMAGE_MODEL}")
            for category in args.category or CATEGORY_SCENES:
                print(f"{category}: {build_prompt('', '', category, fallback=True)}")
            print("No requests submitted. Use --check, then --generate when authorized.")
    except (ImageGenerationError, httpx.HTTPError, OSError, ValueError) as error:
        message = str(error) if isinstance(error, ImageGenerationError) else type(error).__name__
        parser.exit(1, message + "\n")


if __name__ == "__main__":
    main()
