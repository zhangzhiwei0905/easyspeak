"""Audio volume/mute, SMTP email OTP auth, and 3-tier difficulty content release."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback


PATCH_FILES = (
    "app/config.py",
    "app/main.py",
    "app/models/__init__.py",
    "app/models/content_revision.py",
    "app/models/daily.py",
    "app/models/email_otp.py",
    "app/models/user.py",
    "app/routers/admin.py",
    "app/routers/auth.py",
    "app/routers/daily.py",
    "app/routers/email_auth.py",
    "app/routers/review.py",
    "app/routers/sms_auth.py",
    "app/routers/user.py",
    "app/schemas/admin.py",
    "app/schemas/daily.py",
    "app/schemas/user.py",
    "app/utils/autofill.py",
    "app/utils/content_gen.py",
    "app/utils/content_store.py",
    "app/utils/difficulty.py",
    "app/utils/email_otp.py",
    "app/utils/gen_jobs.py",
    "app/utils/image_gen.py",
    "app/utils/learning_progress.py",
    "app/utils/provider.py",
    "app/utils/publication.py",
    "app/utils/user_identity.py",
)


class AudioEmailDifficultyRelease(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "audio_email_difficulty_release_smoke.py"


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
        remote = AudioEmailDifficultyRelease(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
