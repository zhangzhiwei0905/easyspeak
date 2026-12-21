"""v0.29.3 release: review/quiz lookup, 30d skip mastery, double-click submit, paced review & offline ECDICT."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback


PATCH_FILES = (
    "app/config.py",
    "app/routers/dictionary.py",
    "app/routers/review.py",
    "app/schemas/memory_activity.py",
    "app/schemas/user.py",
    "app/utils/ecdict.py",
    "app/utils/memory.py",
    "app/utils/memory_activity.py",
)


class ReviewEcdictV0293Release(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "review_ecdict_v0293_release_smoke.py"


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
        remote = ReviewEcdictV0293Release(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
