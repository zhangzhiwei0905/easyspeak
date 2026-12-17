#!/usr/bin/env python3
"""Guarded v0.28.25 release for pre-09:00 home simplification, single-type review rotation, and full review result board."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback

PATCH_FILES = (
    "app/config.py",
    "app/main.py",
    "app/models/review_log.py",
    "app/routers/daily.py",
    "app/routers/review.py",
    "app/schemas/daily.py",
    "app/schemas/user.py",
)


class ReleaseV02825(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "release_v02825_smoke.py"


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
        remote = ReleaseV02825(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
