"""Idempotent backfill for unified activity streak fields and permanent achievements.

Usage:
    python3 scripts/backfill_user_activity_and_achievements.py --dry-run
    python3 scripts/backfill_user_activity_and_achievements.py --apply
"""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import SessionLocal
from app.models.user import User, UserAchievement
from app.utils.achievements import (
    ULTIMATE_ACHIEVEMENT_ID,
    _ULTIMATE_PREREQUISITES,
    _check_achievements,
    sync_user_activity_and_achievements,
)
from app.utils.activity import activity_snapshot, study_business_date


def _mask_suffix(openid: str) -> str:
    return f"...{openid[-6:]}" if len(openid) >= 6 else f"...{openid}"


def main() -> int:
    parser = argparse.ArgumentParser(description="Backfill user streaks and achievements from unified activity.")
    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument("--dry-run", action="store_true", help="Inspect changes without writing to the database.")
    mode_group.add_argument("--apply", action="store_true", help="Persist streak updates and missing achievements.")
    args = parser.parse_args()
    apply_changes = bool(args.apply)

    now = datetime.now(timezone.utc)
    today = study_business_date(now)
    users_scanned = 0
    fields_updated = 0
    users_unlocked = 0
    unlocked_counter: Counter[str] = Counter()

    db = SessionLocal()
    try:
        openids = [row[0] for row in db.query(User.openid).order_by(User.openid.asc()).all()]
        print(f"MODE={'apply' if apply_changes else 'dry-run'} today={today.isoformat()} users={len(openids)}")

        for openid in openids:
            users_scanned += 1
            user = db.query(User).filter(User.openid == openid).first()
            if user is None:
                continue

            before_tuple = (
                user.study_streak or 0,
                user.total_study_days or 0,
                user.last_study_date,
            )

            if not apply_changes:
                snapshot = activity_snapshot(user.openid, db, now)
                active_dates = snapshot.active_dates
                new_streak = snapshot.current_streak
                new_total = max(user.total_study_days or 0, len(active_dates))
                latest = max(active_dates) if active_dates else None
                new_last = (
                    latest
                    if (latest is not None and (user.last_study_date is None or latest > user.last_study_date))
                    else user.last_study_date
                )
                after_tuple = (new_streak, new_total, new_last)
                persisted = {
                    row[0]
                    for row in db.query(UserAchievement.achievement_id)
                    .filter(UserAchievement.openid == user.openid)
                    .all()
                }
                unlocked_map, _ = _check_achievements(user, db, snapshot)
                missing = [aid for aid, ok in unlocked_map.items() if ok and aid not in persisted]
                if (
                    ULTIMATE_ACHIEVEMENT_ID not in persisted
                    and len(_ULTIMATE_PREREQUISITES.intersection(persisted | set(missing)))
                    == len(_ULTIMATE_PREREQUISITES)
                ):
                    missing.append(ULTIMATE_ACHIEVEMENT_ID)
                changed = after_tuple != before_tuple
            else:
                snapshot, changed, newly = sync_user_activity_and_achievements(user, db, now)
                after_tuple = (
                    user.study_streak or 0,
                    user.total_study_days or 0,
                    user.last_study_date,
                )
                missing = [ach.id for ach in newly]
                if changed or missing:
                    db.commit()
                else:
                    db.rollback()

            if changed:
                fields_updated += 1
            if missing:
                users_unlocked += 1
                unlocked_counter.update(missing)
            if changed or missing:
                print(
                    f"  USER {_mask_suffix(openid)} "
                    f"stored={before_tuple[0]}/{before_tuple[1]}/{before_tuple[2]} -> "
                    f"{after_tuple[0]}/{after_tuple[1]}/{after_tuple[2]} "
                    f"(active_days={len(snapshot.active_dates)}, longest={snapshot.longest_streak}) "
                    f"new_ach={missing}"
                )

        print(
            "SUMMARY "
            f"mode={'apply' if apply_changes else 'dry-run'} "
            f"scanned={users_scanned} "
            f"fields_updated={fields_updated} "
            f"users_unlocked={users_unlocked} "
            f"total_new_achievements={sum(unlocked_counter.values())} "
            f"by_achievement={dict(sorted(unlocked_counter.items()))}"
        )
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
