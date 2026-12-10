"""Guarded release script for v0.28.13 (iOS direct APNs push + admin feedback reply push + h2==4.1.0)."""

import argparse
import compileall
import json
from pathlib import Path
import re
import shutil

import release_achievements as shared
import release_feedback as feedback
import release_ultimate as ultimate
from release_web import verify


PATCH_FILES = (
    "requirements.txt",
    "app/config.py",
    "app/main.py",
    "app/models/__init__.py",
    "app/models/user.py",
    "app/routers/admin.py",
    "app/routers/feedback.py",
    "app/routers/user.py",
    "app/schemas/checkin.py",
    "app/schemas/user.py",
    "app/utils/apns.py",
    "app/utils/push_notifications.py",
    "app/utils/reminder_plan.py",
)


class ReleaseV02813(feedback.FeedbackRelease):
    patch_files = PATCH_FILES
    smoke_script = "release_v02813_smoke.py"

    def prepare(self):
        manifest = json.loads((self.folder / "manifest.json").read_text())
        if set(manifest["backend_patch"]) != set(self.patch_files):
            raise RuntimeError("Unexpected backend patch scope")
        if manifest["release"] != self.release:
            raise RuntimeError("Release manifest mismatch")
        if not re.fullmatch(r"\d+\.\d+\.\d+", manifest.get("version", "")):
            raise RuntimeError("Missing release version")
        if set(manifest.get("archives", {})) != set(feedback.ARCHIVES):
            raise RuntimeError("Missing archive digests")
        for name in feedback.ARCHIVES:
            if shared.digest(self.folder / name) != manifest["archives"][name]:
                raise RuntimeError(f"Upload archive checksum mismatch: {name}")
        feedback.validate_archive(self.folder / feedback.ARCHIVES[0], manifest["backend_patch"])
        feedback.validate_archive(self.folder / feedback.ARCHIVES[1], manifest["files"])
        if manifest["files"].get("index.html") != manifest["web_index"]:
            raise RuntimeError("Static index manifest mismatch")
        if manifest["backend_patch"].get("requirements.txt") != manifest.get("requirements"):
            raise RuntimeError("Manifest requirements digest mismatch")
        with feedback.tarfile.open(self.folder / feedback.ARCHIVES[0]) as bundle:
            version = feedback.application_version(bundle.extractfile("app/config.py").read().decode())
        if version != manifest["version"]:
            raise RuntimeError("Backend config version mismatch")

        if self.record.exists():
            raise RuntimeError("Release already prepared; inspect its state before retrying")
        web = self.root / "web"
        backend = self.root / "backend"
        if not web.is_symlink():
            raise RuntimeError("Live web must already be a versioned symlink")
        if shared.digest(backend / "Dockerfile") != manifest["Dockerfile"]:
            raise RuntimeError("Live Dockerfile differs; do not alter Dockerfile in this release")

        resolved_backend = backend.resolve()
        before = feedback.runtime_hashes(resolved_backend)
        # Never persist or print environment contents, including in release state.
        environment = (resolved_backend / ".env").read_bytes()
        version_line = f"APP_VERSION={manifest['version']}".encode()
        pattern = rb"(?m)^APP_VERSION=[^\r\n]*"
        expected_environment = re.sub(pattern, version_line, environment) if re.search(pattern, environment) else (
            environment + (b"" if environment.endswith(b"\n") else b"\n") + version_line + b"\n"
        )

        self.record.mkdir(mode=0o700)
        staged_web = self.root / "releases" / f"web-{self.release}"
        staged_backend = self.root / "releases" / f"backend-{self.release}"
        if staged_web.exists() or staged_backend.exists():
            raise RuntimeError("Staging path already exists")
        staged_web.mkdir()
        shared.extract(self.folder / "web.tar.gz", staged_web)
        if shared.digest(staged_web / "index.html") != manifest["web_index"]:
            raise RuntimeError("Uploaded frontend checksum mismatch")
        previous_web = web.resolve()
        # Existing sessions may still request old content-hashed chunks.
        for source in (previous_web / "assets").rglob("*"):
            destination = staged_web / "assets" / source.relative_to(previous_web / "assets")
            if source.is_file() and not source.name.startswith("._") and not destination.exists():
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, destination)
        for source in previous_web.glob("workbox-*.js"):
            if not (staged_web / source.name).exists():
                shutil.copy2(source, staged_web / source.name)
        verify(staged_web, manifest)

        shutil.copytree(
            resolved_backend, staged_backend,
            ignore=shutil.ignore_patterns(".venv", "__pycache__", ".git", "._*", "tests", ".pytest_cache"),
        )
        shared.extract(self.folder / "backend-patch.tar.gz", staged_backend)
        if (staged_backend / ".env").exists():
            (staged_backend / ".env").chmod(0o600)
        for relative, checksum in manifest["backend_patch"].items():
            if shared.digest(staged_backend / relative) != checksum:
                raise RuntimeError(f"Backend upload checksum mismatch: {relative}")
        if not compileall.compile_dir(str(staged_backend / "app"), quiet=1):
            raise RuntimeError("Backend compile check failed")

        if (staged_backend / ".env").read_bytes() != environment:
            raise RuntimeError("Staged runtime environment changed before version update")
        ultimate.set_version(staged_backend / ".env", manifest["version"])
        if (staged_backend / ".env").read_bytes() != expected_environment:
            raise RuntimeError("Staged environment changed beyond APP_VERSION")
        after = feedback.runtime_hashes(staged_backend)
        changed = {name for name in before.keys() | after.keys() if before.get(name) != after.get(name)}
        added = after.keys() - before.keys()
        removed = before.keys() - after.keys()
        if removed or added - set(self.patch_files) or changed - set(self.patch_files) - {".env"}:
            raise RuntimeError(
                f"Unexpected staged runtime differences: removed={sorted(removed)} "
                f"added={sorted(added - set(self.patch_files))} "
                f"changed={sorted(changed - set(self.patch_files) - {'.env'})}"
            )
        if feedback.runtime_hashes(resolved_backend) != before:
            raise RuntimeError("Live backend changed during preparation")

        api = shared.output(self.compose + ["ps", "-q", "api"])
        database = shared.output(self.compose + ["ps", "-q", "db"])
        image = shared.output(["docker", "inspect", api, "--format", "{{.Image}}"])
        rollback_image = f"easyspeak-api:rollback-{self.release}"
        shared.run(["docker", "tag", image, rollback_image])
        dump = self.record / "database.dump"
        with dump.open("xb") as handle:
            dump.chmod(0o600)
            shared.run(["docker", "exec", database, "pg_dump", "-U", "easyspeak", "-d", "easyspeak", "-Fc"], stdout=handle)
        with dump.open("rb") as handle:
            shared.run(["docker", "exec", "-i", database, "pg_restore", "--list"], stdin=handle, stdout=shared.subprocess.DEVNULL)

        state = {
            "release": self.release,
            "phase": "prepared",
            "expected_version": manifest["version"],
            "previous_web": str(previous_web),
            "previous_backend": str(resolved_backend) if backend.is_symlink()
                else str(self.root / "releases" / f"backend-original-{self.release}"),
            "prepared_backend": str(resolved_backend),
            "backend_was_symlink": backend.is_symlink(),
            "staged_web": str(staged_web),
            "staged_backend": str(staged_backend),
            "previous_image_id": image,
            "rollback_image": rollback_image,
            "new_image": f"easyspeak-api:achievements-{self.release}",
            "database_backup_bytes": dump.stat().st_size,
            "database_backup_sha256": shared.digest(dump),
            "runtime_changed_files": sorted(changed - {".env"}),
            "manifest": manifest,
        }
        self.save(state)
        print(json.dumps({key: value for key, value in state.items() if key != "manifest"}, indent=2))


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
        remote = ReleaseV02813(args.root, args.release, args.folder)
        getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
