#!/usr/bin/env python3
"""CLI to prewarm fixed daily-course and training-camp ElevenLabs TTS audio into L2 cache."""
from __future__ import annotations

import argparse
import asyncio
from datetime import date, timedelta
from pathlib import Path
import sys
from zoneinfo import ZoneInfo

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database import SessionLocal  # noqa: E402
from app.models.daily import DailyContent  # noqa: E402
from app.utils import tts_prewarm  # noqa: E402


def _collect_daily_texts(args: argparse.Namespace) -> list[str]:
    texts: list[str] = []
    with SessionLocal() as db:
        query = db.query(DailyContent.id, DailyContent.date)
        if args.all_daily:
            rows = query.order_by(DailyContent.date.asc(), DailyContent.id.asc()).all()
        elif args.date:
            target = date.fromisoformat(args.date)
            rows = query.filter(DailyContent.date == target).order_by(DailyContent.id.asc()).all()
        elif args.days is not None:
            today = date.today()
            try:
                from datetime import datetime
                today = datetime.now(ZoneInfo("Asia/Shanghai")).date()
            except Exception:
                pass
            start = today - timedelta(days=max(0, args.days))
            end = today + timedelta(days=max(0, args.days))
            rows = (
                query.filter(DailyContent.date >= start, DailyContent.date <= end)
                .order_by(DailyContent.date.asc(), DailyContent.id.asc())
                .all()
            )
        else:
            rows = []

        for content_id, _dt in rows:
            texts.extend(tts_prewarm.collect_content_tts_texts(db, content_id))
    return texts


def main() -> int:
    parser = argparse.ArgumentParser(description="Prewarm fixed ElevenLabs TTS cache.")
    parser.add_argument("--date", help="Target daily lesson date (YYYY-MM-DD).")
    parser.add_argument("--days", type=int, help="Prewarm daily lessons within +/- N days of today.")
    parser.add_argument("--all-daily", action="store_true", help="Prewarm all daily lessons.")
    parser.add_argument("--camp", action="store_true", help="Prewarm all registered speaking camps.")
    parser.add_argument("--concurrency", type=int, default=3, help="Max concurrent synthesis calls.")
    parser.add_argument("--type", dest="accent_type", type=int, default=2, choices=(1, 2), help="1=UK, 2=US.")
    parser.add_argument("--dry-run", action="store_true", help="Print counts and samples without calling TTS.")
    args = parser.parse_args()

    if not any((args.date, args.days is not None, args.all_daily, args.camp)):
        parser.error("Specify at least one of --date, --days, --all-daily, or --camp.")

    candidates: list[str] = []
    if args.date or args.days is not None or args.all_daily:
        candidates.extend(_collect_daily_texts(args))
    if args.camp:
        candidates.extend(tts_prewarm.collect_camp_tts_texts())

    # Deduplicate preserving order via helper.
    unique = tts_prewarm._clean_dedup(candidates)
    total_chars = sum(len(t) for t in unique)
    print(f"Collected {len(unique)} unique texts ({total_chars} chars).")
    if args.dry_run:
        for sample in unique[:10]:
            print(f"  - {sample}")
        if len(unique) > 10:
            print(f"  ... ({len(unique) - 10} more)")
        return 0

    stats = asyncio.run(
        tts_prewarm.prewarm_texts(
            unique,
            type_=args.accent_type,
            tier="fixed",
            concurrency=args.concurrency,
        )
    )
    print(f"Prewarm done: {stats}")
    return 0 if stats["failed"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
