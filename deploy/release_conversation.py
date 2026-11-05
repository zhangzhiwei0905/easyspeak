"""Narrow voice release using the existing versioned backend release flow."""
import argparse
import json
from pathlib import Path
import re
import subprocess

import release_achievements as shared


shared.PATCH_FILES = (
    "app/config.py", "app/main.py", "app/routers/conversation.py",
)


class VoiceRelease(shared.RemoteRelease):
    def __init__(self, root, release, folder):
        super().__init__(root, release, folder)
        self.record = self.root / "releases" / f"conversation-{release}"
        self.state_file = self.record / "state.json"

    def prepare(self):
        super().prepare()
        state = self.read()
        previous = Path(state["previous_backend"])
        staged = Path(state["staged_backend"])
        changed = []
        for path in sorted((staged / "app").rglob("*.py")):
            relative = path.relative_to(staged).as_posix()
            old = previous / relative
            if not old.exists() or shared.digest(old) != shared.digest(path):
                changed.append(relative)
        if set(changed) != set(shared.PATCH_FILES):
            raise RuntimeError(f"Unexpected backend patch scope: {changed}")
        state["new_image"] = f"easyspeak-api:conversation-{self.release}"
        state["changed_backend_files"] = changed
        self.save(state)

    def smoke(self):
        state = self.read()
        if state["phase"] != "built":
            raise RuntimeError("Release image must be built before smoke")
        with (self.folder / "test_conversation.py").open("rb") as source:
            subprocess.run([
                "docker", "run", "--rm", "-i", "--network", "none",
                "-e", "DATABASE_URL=sqlite://", "-e", "DEBUG=false",
                "--entrypoint", "python", state["new_image"], "-",
            ], stdin=source, check=True)
        state["phase"] = "smoke_passed"
        self.save(state)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=(
        "pack", "prepare", "build", "smoke", "activate-backend",
        "activate-web", "rollback",
    ))
    parser.add_argument("--release", required=True)
    parser.add_argument("--folder", type=Path, required=True)
    parser.add_argument("--root", type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r"\d{8}-\d{6}", args.release):
        parser.error("Release must be YYYYMMDD-HHMMSS")
    if args.action == "pack":
        shared.pack(Path(__file__).resolve().parents[1], args.release, args.folder)
    elif args.root:
        remote = VoiceRelease(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()
    else:
        parser.error("--root is required on the server")


if __name__ == "__main__":
    main()
