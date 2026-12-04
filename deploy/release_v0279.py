"""iOS conversation audio fix & publish-gated release logs release (v0.27.9)."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback


PATCH_FILES = (
    "app/config.py",
    "app/routers/app_release.py",
    "app/schemas/app_release.py",
    "app/utils/qwen_relay.py",
)


class ReleaseV0279(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "release_v0279_smoke.py"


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
        remote = ReleaseV0279(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
