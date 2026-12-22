"""v0.29.5 release: full admin voice prompt manager and tightened Gemini duplex/live brevity defaults."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback


PATCH_FILES = (
    "app/config.py",
    "app/routers/admin.py",
    "app/routers/conversation.py",
    "app/utils/conversation_policy.py",
    "app/utils/conversation_prompts.py",
    "app/utils/conversation_provider.py",
    "app/utils/conversation_scenario.py",
    "app/utils/gemini_duplex_relay.py",
    "app/utils/gemini_relay.py",
)


class VoicePromptsV0295Release(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "voice_prompts_v0295_release_smoke.py"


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
        remote = VoicePromptsV0295Release(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
