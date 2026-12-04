"""Feedback dialogue, performance, navigation & mobile audio release (v0.27.3)."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback


PATCH_FILES = (
    "app/config.py",
    "app/main.py",
    "app/models/__init__.py",
    "app/models/feedback.py",
    "app/routers/admin.py",
    "app/routers/admin_speaking.py",
    "app/routers/auth.py",
    "app/routers/checkin.py",
    "app/routers/daily.py",
    "app/routers/dictionary.py",
    "app/routers/favorites.py",
    "app/routers/feedback.py",
    "app/routers/quiz.py",
    "app/routers/review.py",
    "app/routers/speaking.py",
    "app/routers/user.py",
    "app/schemas/feedback.py",
    "app/utils/achievements.py",
    "app/utils/oss.py",
    "app/utils/publication.py",
)


class ExperienceAudioV0273Release(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "experience_audio_v0273_release_smoke.py"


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
        remote = ExperienceAudioV0273Release(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
