"""Dual-mode scenario conversation, difficulty prompts, native check-in reminders & LA fallback release (v0.28.0)."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback


PATCH_FILES = (
    "app/config.py",
    "app/main.py",
    "app/models/quota.py",
    "app/models/user.py",
    "app/routers/checkin.py",
    "app/routers/conversation.py",
    "app/routers/user.py",
    "app/schemas/checkin.py",
    "app/schemas/user.py",
    "app/utils/conversation_scenario.py",
    "app/utils/conversation_schema.py",
    "app/utils/conversation_sessions.py",
    "app/utils/fish_audio.py",
    "app/utils/gemini_relay.py",
    "app/utils/qwen_relay.py",
    "app/utils/reminder_plan.py",
    "app/utils/speaking_audio.py",
)


class ReleaseV0280(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "release_v0280_smoke.py"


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
        remote = ReleaseV0280(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
