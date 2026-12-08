"""Learn continuation, known mastery skip, web app download, late-night 04:00 cutoff, and navigation release (v0.28.4)."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback


PATCH_FILES = (
    "app/config.py",
    "app/main.py",
    "app/models/memory.py",
    "app/models/user.py",
    "app/routers/app_release.py",
    "app/routers/daily.py",
    "app/routers/learn.py",
    "app/routers/review.py",
    "app/schemas/app_release.py",
    "app/schemas/daily.py",
    "app/schemas/learn.py",
    "app/schemas/memory_activity.py",
    "app/schemas/user.py",
    "app/utils/checkin.py",
    "app/utils/learning_progress.py",
    "app/utils/memory.py",
    "app/utils/memory_activity.py",
    "app/utils/memory_projection.py",
    "app/utils/memory_schema.py",
    "app/utils/publication.py",
)


class ReleaseV0284(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "release_v0284_smoke.py"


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
        remote = ReleaseV0284(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
