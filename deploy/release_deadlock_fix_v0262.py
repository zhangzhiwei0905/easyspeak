"""Asyncio/PostgreSQL FOR UPDATE deadlock hardening release (v0.26.2)."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback


PATCH_FILES = (
    "app/config.py",
    "app/database.py",
    "app/routers/admin.py",
    "app/routers/feedback.py",
    "app/routers/memory_activity.py",
    "app/routers/quiz.py",
    "app/routers/review.py",
    "app/routers/speaking.py",
    "app/routers/user.py",
    "app/utils/memory_activity.py",
)


class DeadlockFixV0262Release(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "deadlock_fix_v0262_release_smoke.py"


def pack(repository, release, folder):
    previous = feedback.PATCH_FILES
    try:
        feedback.PATCH_FILES = PATCH_FILES
        feedback.pack(repository, release, folder)
    finally:
        feedback.PATCH_FILES = previous


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=(
        "pack", "prepare", "build", "smoke", "activate-backend", "activate-web", "rollback",
    ))
    parser.add_argument("--release", required=True)
    parser.add_argument("--folder", type=Path, required=True)
    parser.add_argument("--root", type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r"\d{8}-\d{6}", args.release):
        parser.error("Release must be YYYYMMDD-HHMMSS")
    if args.action == "pack":
        pack(Path(__file__).resolve().parents[1], args.release, args.folder)
    elif args.root is None:
        parser.error("--root is required on the server")
    else:
        remote = DeadlockFixV0262Release(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
