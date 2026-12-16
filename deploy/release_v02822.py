#!/usr/bin/env python3
"""Guarded v0.28.22 release for conversation experience upgrade, audio stability, hints, translation, wrap-up, and recap cards."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback

PATCH_FILES = (
    "app/config.py",
    "app/main.py",
    "app/models/__init__.py",
    "app/models/conversation_experience.py",
    "app/models/quota.py",
    "app/routers/conversation.py",
    "app/routers/quota.py",
    "app/utils/conversation_hints.py",
    "app/utils/conversation_policy.py",
    "app/utils/conversation_provider.py",
    "app/utils/conversation_recap.py",
    "app/utils/conversation_scenario.py",
    "app/utils/conversation_schema.py",
    "app/utils/conversation_sessions.py",
    "app/utils/conversation_transcripts.py",
    "app/utils/conversation_translations.py",
    "app/utils/conversation_wrap.py",
    "app/utils/fish_audio.py",
    "app/utils/gemini_relay.py",
    "app/utils/qwen_relay.py",
)


class ReleaseV02822(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "release_v02822_smoke.py"


def pack(repository, release, folder):
    previous = feedback.PATCH_FILES
    try:
        feedback.PATCH_FILES = PATCH_FILES
        feedback.pack(repository, release, folder)
    finally:
        feedback.PATCH_FILES = previous


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "action",
        choices=("pack", "prepare", "build", "smoke", "activate-backend", "activate-web", "rollback"),
    )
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
        remote = ReleaseV02822(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
