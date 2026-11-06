"""Plan, check or generate category covers via the OpenAI-compatible image provider.

Storage follows the backend configuration: OSS (easyspeak/categories/…) when the
four OSS_* env vars are set, otherwise the local DAILY_IMAGE_DIR/categories/.
Served publicly by GET /api/v1/daily/category-image/{category}; the web build's
themeFallbacks.json manifest stays a local-dev extra and is left untouched here.

Usage:
  python deploy/content/generate_theme_fallbacks.py            # plan only (prompts + readiness)
  python deploy/content/generate_theme_fallbacks.py --check    # read-only readiness report
  python deploy/content/generate_theme_fallbacks.py --generate # PAID: one image per missing category
  … --generate --only life,travel   … --generate --force      # regenerate even if present
"""

import argparse
import asyncio
import os
import sys
from pathlib import Path

from dotenv import load_dotenv

_HERE = Path(__file__).resolve()
ROOT = _HERE.parents[2] if len(_HERE.parents) > 2 else Path("/")  # 容器内 /tmp 下运行时兜底
BACKEND = ROOT / "backend"
if not (BACKEND / "app" / "main.py").is_file() and Path("/app/app/main.py").is_file():
    BACKEND = Path("/app")  # 服务器容器内运行：WORKDIR /app 下是 app/ 包
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

load_dotenv(BACKEND / ".env")
os.environ.setdefault("DATABASE_URL", "sqlite://")

from app.config import get_settings  # noqa: E402
from app.utils.image_gen import (  # noqa: E402
    CATEGORY_SCENES, ImageGenerationError, build_prompt, find_category_image,
    generate_category_image,
)
from app.utils.provider import resolve_image_provider  # noqa: E402
from app.utils.oss import oss_configured  # noqa: E402


def _db():
    import app.models  # noqa: F401 — 注册全部表
    from app.database import Base, SessionLocal, engine

    Base.metadata.create_all(engine)  # sqlite 兜底时无表；Postgres 幂等
    return SessionLocal()


def report() -> None:
    with _db() as db:
        cfg = resolve_image_provider(db)
    settings = get_settings()
    storage = "OSS (easyspeak/categories/)" if oss_configured() else f"local ({settings.DAILY_IMAGE_DIR}/categories)"
    print(f"Provider: OpenAI-compatible images/generations; model: {cfg.model}")
    print(f"Base URL: {cfg.base_url} (source: {cfg.sources['base_url']})")
    print(f"Enabled: {cfg.enabled} | api_key: {'set' if cfg.api_key else 'MISSING'} "
          f"(source: {cfg.sources['api_key']}) | size: {cfg.size or '(model default)'}")
    print(f"Storage: {storage}")
    for category in CATEGORY_SCENES:
        found = find_category_image(category)
        state = "ready" if found else "missing"
        print(f"  {category}: {state}")
    print("No requests submitted. Use --check (read-only), then --generate when authorized.")


async def generate(categories: list[str], force: bool) -> None:
    with _db() as db:
        cfg = resolve_image_provider(db)
    if not (cfg.enabled and cfg.api_key):
        raise ImageGenerationError(
            "图像生成未启用：请在后台「AI 设置」打开图像生成开关（或设置 IMAGE_ENABLED=true）。"
        )
    for category in categories:
        with _db() as db:
            created = await generate_category_image(db, category, force=force)
        print(f"{'generated' if created else 'kept (already ready)'} {category}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", help="Comma-separated category keys (default: all 10)")
    parser.add_argument("--force", action="store_true", help="Regenerate even if the image exists.")
    parser.add_argument("--generate", action="store_true", help="Submit paid generation requests.")
    parser.add_argument("--check", action="store_true", help="Read-only readiness report (same as default plan).")
    args = parser.parse_args()
    if args.only:
        categories = [c.strip() for c in args.only.split(",") if c.strip()]
        unknown = [c for c in categories if c not in CATEGORY_SCENES]
        if unknown:
            parser.exit(2, f"Unknown categories: {', '.join(unknown)}\n")
    else:
        categories = list(CATEGORY_SCENES)
    try:
        if args.generate:
            asyncio.run(generate(categories, args.force))
        else:
            report()
    except (ImageGenerationError, OSError, ValueError) as error:
        message = str(error) if isinstance(error, ImageGenerationError) else type(error).__name__
        parser.exit(1, message + "\n")


if __name__ == "__main__":
    main()
