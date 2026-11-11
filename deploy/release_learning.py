"""Reviewed learning release with PostgreSQL-clone checks and guarded rollback."""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import time

import release_achievements as shared
from release_web import merge_missing

PATCH_FILES = (
    "app/config.py", "app/main.py", "app/models/__init__.py",
    "app/models/content_revision.py", "app/routers/admin.py", "app/routers/daily.py",
    "app/routers/dictionary.py", "app/routers/favorites.py", "app/routers/learn.py",
    "app/routers/quiz.py", "app/routers/review.py", "app/schemas/daily.py",
    "app/utils/activity.py", "app/utils/autofill.py", "app/utils/distractors.py",
    "app/utils/gen_jobs.py", "app/utils/publication.py",
)


def pack(repository, release, folder):
    previous = shared.PATCH_FILES
    try:
        shared.PATCH_FILES = PATCH_FILES
        shared.pack(repository, release, folder)
    finally:
        shared.PATCH_FILES = previous
    manifest = json.loads((folder / "manifest.json").read_text())
    manifest["files"] = {
        item.relative_to(repository / "web/dist").as_posix(): shared.digest(item)
        for item in (repository / "web/dist").rglob("*") if item.is_file()
    }
    manifest["archives"] = {
        name: shared.digest(folder / name) for name in ("backend-patch.tar.gz", "web.tar.gz")
    }
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


class LearningRelease(shared.RemoteRelease):
    def __init__(self, root, release, folder):
        super().__init__(root, release, folder)
        self.record = self.root / "releases" / f"learning-{release}"
        self.state_file = self.record / "state.json"

    def prepare(self):
        manifest = json.loads((self.folder / "manifest.json").read_text())
        if set(manifest["backend_patch"]) != set(PATCH_FILES):
            raise RuntimeError("Unexpected backend patch manifest")
        for name, checksum in manifest["archives"].items():
            if shared.digest(self.folder / name) != checksum:
                raise RuntimeError(f"Archive checksum mismatch: {name}")
        original = shared.PATCH_FILES
        try:
            shared.PATCH_FILES = PATCH_FILES
            super().prepare()
        finally:
            shared.PATCH_FILES = original
        state = self.read()
        previous = Path(state["previous_backend"])
        staged = Path(state["staged_backend"])
        changed = {
            path.relative_to(staged).as_posix()
            for path in (staged / "app").rglob("*.py")
            if not (previous / path.relative_to(staged)).exists()
            or shared.digest(previous / path.relative_to(staged)) != shared.digest(path)
        }
        if not changed.issubset(set(PATCH_FILES)) or not changed:
            raise RuntimeError(f"Unexpected backend changes: {sorted(changed)}")
        merge_missing(Path(state["previous_web"]), Path(state["staged_web"]))
        for relative, checksum in manifest["files"].items():
            if shared.digest(Path(state["staged_web"]) / relative) != checksum:
                raise RuntimeError(f"Static upload mismatch: {relative}")
        compatibility = self.root / "releases" / f"backend-rollback-{self.release}"
        shutil.copytree(previous, compatibility, ignore=shutil.ignore_patterns(
            ".venv", "__pycache__", ".git", "tests", ".pytest_cache", "._*",
        ))
        shutil.copy2(self.folder / "publication_rollback_guard.py",
                     compatibility / "app/publication_rollback_guard.py")
        main = compatibility / "app/main.py"
        main.write_text(main.read_text() + "\nfrom app.publication_rollback_guard import install\ninstall(app)\n")
        if (compatibility / ".env").exists():
            (compatibility / ".env").chmod(0o600)
        state.update(
            new_image=f"easyspeak-api:learning-{self.release}",
            compatibility_backend=str(compatibility),
            compatibility_image=f"easyspeak-api:learning-compat-{self.release}",
            changed_backend_files=sorted(changed),
        )
        self.save(state)

    def build(self):
        super().build()
        state = self.read()
        shared.run(["docker", "build", "-t", state["compatibility_image"], state["compatibility_backend"]])
        state["compatibility_built"] = True
        self.save(state)

    def refresh(self):
        state = self.read()
        if state["phase"] not in ("prepared", "built", "smoke_passed"):
            raise RuntimeError("Cannot replace artifacts after activation")
        if (self.root / "backend").resolve() != Path(state["previous_backend"]).resolve():
            raise RuntimeError("Live backend changed during staging")
        manifest = json.loads((self.folder / "manifest.json").read_text())
        if manifest["release"] != self.release or set(manifest["backend_patch"]) != set(PATCH_FILES):
            raise RuntimeError("Refresh manifest scope mismatch")
        for name, checksum in manifest["archives"].items():
            if shared.digest(self.folder / name) != checksum:
                raise RuntimeError(f"Refresh archive mismatch: {name}")
        shared.extract(self.folder / "backend-patch.tar.gz", Path(state["staged_backend"]))
        shared.extract(self.folder / "web.tar.gz", Path(state["staged_web"]))
        for relative, checksum in manifest["backend_patch"].items():
            if shared.digest(Path(state["staged_backend"]) / relative) != checksum:
                raise RuntimeError(f"Refresh backend mismatch: {relative}")
        for relative, checksum in manifest["files"].items():
            if shared.digest(Path(state["staged_web"]) / relative) != checksum:
                raise RuntimeError(f"Refresh static mismatch: {relative}")
        shutil.copy2(self.folder / "publication_rollback_guard.py",
                     Path(state["compatibility_backend"]) / "app/publication_rollback_guard.py")
        state.update(phase="prepared", manifest=manifest, compatibility_built=False,
                     postgres_clone_verified=False, compatibility_verified=False)
        self.save(state)

    def smoke(self):
        state = self.read()
        if state["phase"] != "built" or not state.get("compatibility_built"):
            raise RuntimeError("Both images must be built before PostgreSQL smoke")
        network = f"easyspeak-learning-check-{self.release}"
        database = f"easyspeak-learning-db-{self.release}"
        password = secrets.token_urlsafe(32)
        environment = dict(os.environ, POSTGRES_PASSWORD=password)
        environment["DATABASE_URL"] = f"postgresql+psycopg2://easyspeak:{password}@db/easyspeak"
        try:
            shared.run(["docker", "network", "create", "--internal", network], stdout=subprocess.DEVNULL)
            shared.run([
                "docker", "run", "-d", "--name", database, "--network", network,
                "--network-alias", "db", "-e", "POSTGRES_USER=easyspeak",
                "-e", "POSTGRES_DB=easyspeak", "-e", "POSTGRES_PASSWORD",
                "postgres:16-alpine",
            ], env=environment, stdout=subprocess.DEVNULL)
            for _ in range(60):
                if subprocess.run(
                    ["docker", "exec", database, "psql", "-U", "easyspeak", "-d", "easyspeak",
                     "-At", "-c", "SELECT 1"],
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                ).returncode == 0:
                    break
                time.sleep(1)
            else:
                raise RuntimeError("Isolated target database did not become ready")
            with (self.record / "database.dump").open("rb") as backup:
                shared.run([
                    "docker", "exec", "-i", database, "pg_restore", "-U", "easyspeak",
                    "-d", "easyspeak", "--no-owner", "--no-acl",
                ], stdin=backup)
            for mode, image in (("new", state["new_image"]), ("compat", state["compatibility_image"])):
                with (self.folder / "learning_release_smoke.py").open("rb") as source:
                    report = subprocess.check_output([
                        "docker", "run", "--rm", "-i", "--network", network,
                        "-e", "DATABASE_URL", "-e", "DEBUG=false",
                        "-e", "ADMIN_API_KEY=isolated-release-admin",
                        "-e", "JWT_SECRET_KEY=isolated-release-signing-key",
                        "-e", f"RELEASE_SMOKE_MODE={mode}", "--entrypoint", "python", image, "-",
                    ], stdin=source, env=environment, text=False)
                (self.record / f"postgres-{mode}-smoke.log").write_bytes(report)
                print(report.decode(), end="")
            state.update(phase="smoke_passed", postgres_clone_verified=True, compatibility_verified=True)
            self.save(state)
        finally:
            subprocess.run(["docker", "rm", "-f", database], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            subprocess.run(["docker", "network", "rm", network], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def restore_backend(self, state):
        # Never restore the unguarded old image after the schema/status adoption.
        if not state.get("compatibility_verified"):
            raise RuntimeError("Guarded rollback has not passed smoke")
        shared.atomic_link(Path(state["compatibility_backend"]), self.root / "backend", self.release)
        shared.run(["docker", "tag", state["compatibility_image"], "easyspeak-api:latest"])
        shared.run(self.compose + ["up", "-d", "--no-deps", "--no-build", "--force-recreate", "api"])
        shared.wait_health()

    def activate_backend(self):
        state = self.read()
        if not state.get("postgres_clone_verified") or not state.get("compatibility_verified"):
            raise RuntimeError("PostgreSQL and guarded rollback verification are required")
        api = shared.output(self.compose + ["ps", "-q", "api"])
        live = json.loads(shared.output(["docker", "inspect", api]))[0]
        resolved = json.loads(shared.output(self.compose + ["config", "--format", "json"]))
        expected = resolved["services"]["api"]["environment"]
        running = dict(value.split("=", 1) for value in live["Config"]["Env"] if "=" in value)
        for key in ("DATABASE_URL", "JWT_SECRET_KEY", "ADMIN_API_KEY"):
            if expected.get(key) != running.get(key):
                raise RuntimeError(f"Container environment drift: {key}")
        super().activate_backend()

    def rollback(self):
        state = self.read()
        if state["phase"] not in ("backend_live", "live"):
            raise RuntimeError("Only the active release may be rolled back")
        if (self.root / "backend").resolve() != Path(state["staged_backend"]).resolve():
            raise RuntimeError("Backend is no longer this release")
        if (self.root / "web").resolve() not in (
            Path(state["previous_web"]).resolve(), Path(state["staged_web"]).resolve(),
        ):
            raise RuntimeError("Frontend changed after this release")
        super().rollback()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("pack", "prepare", "refresh", "build", "smoke", "activate-backend", "activate-web", "rollback"))
    parser.add_argument("--release", required=True)
    parser.add_argument("--folder", type=Path, required=True)
    parser.add_argument("--root", type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r"\d{8}-\d{6}", args.release):
        parser.error("Release must be YYYYMMDD-HHMMSS")
    if args.action == "pack":
        pack(Path(__file__).resolve().parents[1], args.release, args.folder)
    elif args.root:
        getattr(LearningRelease(args.root, args.release, args.folder), args.action.replace("-", "_"))()
    else:
        parser.error("--root is required on the server")


if __name__ == "__main__":
    main()
