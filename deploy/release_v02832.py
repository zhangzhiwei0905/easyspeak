#!/usr/bin/env python3
"""Guarded v0.28.32 release for camp check-in AI eval, 7-day window and AI call logs."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback

PATCH_FILES = (
    "app/config.py",
    "app/camp/travel_content.py",
    "app/main.py",
    "app/models/__init__.py",
    "app/models/ai_call_log.py",
    "app/routers/admin.py",
    "app/routers/admin_ai_logs.py",
    "app/routers/camp.py",
    "app/utils/ai_call_log.py",
    "app/utils/ai_client.py",
    "app/utils/camp.py",
    "app/utils/camp_ai.py",
    "app/utils/content_audit.py",
    "app/utils/content_gen.py",
    "app/utils/conversation_hints.py",
    "app/utils/conversation_recap.py",
    "app/utils/conversation_translations.py",
    "app/utils/image_gen.py",
    "app/utils/provider.py",
    "app/utils/speaking_evaluator.py",
    "app/utils/speaking_gen_jobs.py",
)


class ReleaseV02832(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "release_v02832_smoke.py"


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
        remote = ReleaseV02832(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
