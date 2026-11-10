"""Narrow ultimate-achievement release using the existing versioned release flow."""

import argparse
import json
from pathlib import Path
import re
import urllib.request

import release_achievements as shared
from release_web import verify

PATCH_FILES = ("app/config.py", "app/utils/achievements.py")


def pack(repository, release, folder):
    previous = shared.PATCH_FILES
    try:
        shared.PATCH_FILES = PATCH_FILES
        shared.pack(repository, release, folder)
    finally:
        shared.PATCH_FILES = previous
    manifest_path = folder / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    match = re.search(r'APP_VERSION: str = "(\d+\.\d+\.\d+)"',
                      (repository / "backend/app/config.py").read_text())
    if not match:
        raise RuntimeError("Missing explicit application version")
    manifest["version"] = match.group(1)
    manifest["files"] = {
        str(path.relative_to(repository / "web/dist")): shared.digest(path)
        for path in sorted((repository / "web/dist").rglob("*"))
        if path.is_file() and not path.name.startswith("._")
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")


def set_version(environment, version):
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Invalid release version")
    contents = environment.read_text()
    pattern = r"(?m)^APP_VERSION=.*$"
    contents = re.sub(pattern, f"APP_VERSION={version}", contents) if re.search(pattern, contents) else contents.rstrip("\n") + f"\nAPP_VERSION={version}\n"
    environment.write_text(contents)
    environment.chmod(0o600)


class UltimateRelease(shared.RemoteRelease):
    def prepare(self):
        manifest = json.loads((self.folder / "manifest.json").read_text())
        if set(manifest["backend_patch"]) != set(PATCH_FILES):
            raise RuntimeError("Unexpected backend patch scope")
        if not re.fullmatch(r"\d+\.\d+\.\d+", manifest.get("version", "")):
            raise RuntimeError("Missing release version")
        super().prepare()
        state = self.read()
        verify(Path(state["staged_web"]), manifest)
        staged = Path(state["staged_backend"])
        set_version(staged / ".env", manifest["version"])
        state["expected_version"] = manifest["version"]
        self.save(state)

    def require_idle(self):
        database = shared.output(self.compose + ["ps", "-q", "db"])
        counts = shared.output([
            "docker", "exec", database, "psql", "-U", "easyspeak", "-d", "easyspeak", "-At", "-c",
            "SELECT (SELECT count(*) FROM user_quota WHERE active_session_id IS NOT NULL "
            "AND active_session_expires_at > now()), "
            "(SELECT count(*) FROM conversation_sessions WHERE transport_closed_at IS NULL "
            "AND transport_expires_at > now());",
        ])
        if counts != "0|0":
            raise RuntimeError("Active conversation leases/transports; defer API restart")

    def activate_backend(self):
        self.require_idle()
        super().activate_backend()
        state = self.read()
        try:
            with urllib.request.urlopen("http://127.0.0.1:8000/api/v1/health", timeout=10) as response:
                if json.load(response).get("version") != state["expected_version"]:
                    raise RuntimeError("Activated API version mismatch")
        except Exception:
            self.restore_backend(state)
            state["phase"] = "activation_failed"
            self.save(state)
            raise

    def rollback(self):
        state = self.read()
        if state["phase"] not in ("backend_live", "live"):
            raise RuntimeError("Only the active release may be rolled back")
        if (self.root / "backend").resolve() != Path(state["staged_backend"]):
            raise RuntimeError("Backend changed after this release")
        if (self.root / "web").resolve() not in (Path(state["staged_web"]), Path(state["previous_web"])):
            raise RuntimeError("Frontend changed after this release")
        self.require_idle()
        super().rollback()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("pack", "prepare", "build", "smoke", "activate-backend", "activate-web", "rollback"))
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
        getattr(UltimateRelease(args.root, args.release, args.folder), args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
