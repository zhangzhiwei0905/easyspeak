"""v0.29.6 release: Ark thinking-off, Gemini audit proxy fix, evaluator normalization & audit thinking override."""

import argparse
from pathlib import Path
import re

import release_feedback as feedback


PATCH_FILES = (
    "app/config.py",
    "app/routers/admin.py",
    "app/schemas/admin.py",
    "app/utils/content_audit.py",
    "app/utils/gen_jobs.py",
    "app/utils/provider.py",
    "app/utils/speaking_evaluator.py",
    "app/utils/speaking_gen_jobs.py",
)


class AiRoutingAuditV0296Release(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "ai_routing_audit_v0296_release_smoke.py"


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
        remote = AiRoutingAuditV0296Release(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
