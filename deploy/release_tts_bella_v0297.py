"""v0.29.7 release: ElevenLabs Bella v4/v4_turbo TTS, period preservation & OSS 3-tier cache."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback


PATCH_FILES = (
    "app/config.py",
    "app/routers/admin.py",
    "app/routers/tts.py",
    "app/utils/oss.py",
    "app/utils/publication.py",
    "app/utils/speaking_audio.py",
    "app/utils/tts_prewarm.py",
    "scripts/prewarm_tts.py",
)


class TtsBellaV0297Release(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "tts_bella_v0297_release_smoke.py"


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
        remote = TtsBellaV0297Release(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
