"""Stage, verify and release the approved achievement update without wiping live files."""

import argparse
import compileall
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import time
import urllib.request


PATCH_FILES = (
    "app/routers/user.py", "app/routers/learn.py", "app/routers/review.py",
    "app/routers/quiz.py", "app/schemas/achievement.py", "app/schemas/learn.py",
    "app/schemas/quiz.py", "app/schemas/user.py",
    "app/utils/activity.py", "app/utils/achievements.py",
)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(command, **kwargs):
    return subprocess.run(command, check=True, **kwargs)


def output(command):
    return subprocess.check_output(command, text=True).strip()


def extract(archive, destination):
    with tarfile.open(archive) as bundle:
        for item in bundle.getmembers():
            if not (item.isfile() or item.isdir()):
                raise ValueError(f"Non-file archive entry: {item.name}")
            if not (destination / item.name).resolve().is_relative_to(destination.resolve()):
                raise ValueError(f"Unsafe archive entry: {item.name}")
        bundle.extractall(destination)


def atomic_link(destination, link, release):
    temporary = link.with_name(f"{link.name}.next-{release}")
    if temporary.exists() or temporary.is_symlink():
        raise RuntimeError(f"Unexpected existing staging link: {temporary}")
    os.symlink(os.path.relpath(destination, link.parent), temporary)
    os.replace(temporary, link)


def wait_health():
    error = None
    for _ in range(30):
        try:
            with urllib.request.urlopen("http://127.0.0.1:8000/api/v1/health", timeout=3) as response:
                if json.load(response).get("status") == "ok":
                    return
        except Exception as exc:
            error = exc
        time.sleep(1)
    raise RuntimeError(f"API did not become healthy: {error}")


def pack(repository, release, folder):
    folder.mkdir(parents=True, exist_ok=True)
    hashes = {}
    with tarfile.open(folder / "backend-patch.tar.gz", "w:gz") as bundle:
        for relative in PATCH_FILES:
            source = repository / "backend" / relative
            if not source.exists():
                raise FileNotFoundError(source)
            bundle.add(source, arcname=relative, recursive=False)
            hashes[relative] = digest(source)
    with tarfile.open(folder / "web.tar.gz", "w:gz") as bundle:
        for source in sorted((repository / "web/dist").rglob("*")):
            if source.is_file() and not source.name.startswith("._"):
                bundle.add(source, arcname=str(source.relative_to(repository / "web/dist")), recursive=False)
    manifest = {
        "release": release, "backend_patch": hashes,
        "requirements": digest(repository / "backend/requirements.txt"),
        "Dockerfile": digest(repository / "backend/Dockerfile"),
        "web_index": digest(repository / "web/dist/index.html"),
    }
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps(manifest, indent=2))


class RemoteRelease:
    def __init__(self, root, release, folder):
        self.root = root.resolve()
        self.release = release
        self.folder = folder.resolve()
        self.record = self.root / "releases" / f"achievement-{release}"
        self.state_file = self.record / "state.json"
        self.compose = [
            "docker", "compose", "--project-directory", str(self.root / "deploy"),
            "-f", str(self.root / "deploy/docker-compose.yml"),
        ]

    def read(self):
        return json.loads(self.state_file.read_text())

    def save(self, state):
        temporary = self.record / "state.next.json"
        temporary.write_text(json.dumps(state, indent=2) + "\n")
        os.replace(temporary, self.state_file)

    def prepare(self):
        if self.record.exists():
            raise RuntimeError("Release already prepared; inspect its state before retrying")
        web = self.root / "web"
        backend = self.root / "backend"
        if not web.is_symlink():
            raise RuntimeError("Live web must already be a versioned symlink")
        manifest = json.loads((self.folder / "manifest.json").read_text())
        if manifest["release"] != self.release:
            raise RuntimeError("Release manifest mismatch")
        for name in ("requirements.txt", "Dockerfile"):
            if digest(backend / name) != manifest["requirements" if name == "requirements.txt" else name]:
                raise RuntimeError(f"Live {name} differs; do not alter dependencies in this release")
        self.record.mkdir(mode=0o700)
        staged_web = self.root / "releases" / f"web-{self.release}"
        staged_backend = self.root / "releases" / f"backend-{self.release}"
        if staged_web.exists() or staged_backend.exists():
            raise RuntimeError("Staging path already exists")
        staged_web.mkdir()
        extract(self.folder / "web.tar.gz", staged_web)
        if digest(staged_web / "index.html") != manifest["web_index"]:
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
        shutil.copytree(
            backend.resolve(), staged_backend,
            ignore=shutil.ignore_patterns(".venv", "__pycache__", ".git", "._*", "tests", ".pytest_cache"),
        )
        extract(self.folder / "backend-patch.tar.gz", staged_backend)
        if (staged_backend / ".env").exists():
            (staged_backend / ".env").chmod(0o600)
        for relative, checksum in manifest["backend_patch"].items():
            if digest(staged_backend / relative) != checksum:
                raise RuntimeError(f"Backend upload checksum mismatch: {relative}")
        if not compileall.compile_dir(str(staged_backend / "app"), quiet=1):
            raise RuntimeError("Backend compile check failed")
        api = output(self.compose + ["ps", "-q", "api"])
        database = output(self.compose + ["ps", "-q", "db"])
        image = output(["docker", "inspect", api, "--format", "{{.Image}}"])
        rollback_image = f"easyspeak-api:rollback-{self.release}"
        run(["docker", "tag", image, rollback_image])
        dump = self.record / "database.dump"
        with dump.open("xb") as handle:
            dump.chmod(0o600)
            run(["docker", "exec", database, "pg_dump", "-U", "easyspeak", "-d", "easyspeak", "-Fc"], stdout=handle)
        with dump.open("rb") as handle:
            run(["docker", "exec", "-i", database, "pg_restore", "--list"], stdin=handle, stdout=subprocess.DEVNULL)
        state = {
            "release": self.release, "phase": "prepared",
            "previous_web": str(previous_web),
            "previous_backend": str(backend.resolve()) if backend.is_symlink()
                else str(self.root / "releases" / f"backend-original-{self.release}"),
            "backend_was_symlink": backend.is_symlink(),
            "staged_web": str(staged_web), "staged_backend": str(staged_backend),
            "previous_image_id": image, "rollback_image": rollback_image,
            "new_image": f"easyspeak-api:achievements-{self.release}",
            "database_backup_bytes": dump.stat().st_size,
            "database_backup_sha256": digest(dump),
            "manifest": manifest,
        }
        self.save(state)
        print(json.dumps({key: value for key, value in state.items() if key != "manifest"}, indent=2))

    def build(self):
        state = self.read()
        if state["phase"] != "prepared":
            raise RuntimeError("Only a freshly prepared release can be built")
        run(["docker", "build", "-t", state["new_image"], state["staged_backend"]])
        state["phase"] = "built"
        self.save(state)

    def smoke(self):
        state = self.read()
        if state["phase"] != "built":
            raise RuntimeError("Release image must be built before its smoke test")
        with (self.folder / "achievement_release_smoke.py").open("rb") as source:
            run([
                "docker", "run", "--rm", "-i", "--network", "none",
                "-e", "DATABASE_URL=sqlite://", "-e", "DEBUG=false",
                "--entrypoint", "python", state["new_image"], "-",
            ], stdin=source)
        state["phase"] = "smoke_passed"
        self.save(state)

    def restore_backend(self, state):
        previous = Path(state["previous_backend"])
        if previous.exists():
            atomic_link(previous, self.root / "backend", self.release)
        run(["docker", "tag", state["rollback_image"], "easyspeak-api:latest"])
        run(self.compose + ["up", "-d", "--no-deps", "--no-build", "--force-recreate", "api"])
        wait_health()

    def activate_backend(self):
        state = self.read()
        if state["phase"] != "smoke_passed":
            raise RuntimeError("Build and isolated smoke test are required before activation")
        api = output(self.compose + ["ps", "-q", "api"])
        if output(["docker", "inspect", api, "--format", "{{.Image}}"]) != state["previous_image_id"]:
            raise RuntimeError("Live API changed during staging; do not overwrite another release")
        if str((self.root / "web").resolve()) != state["previous_web"]:
            raise RuntimeError("Live frontend changed during staging; prepare against the new release")
        backend = self.root / "backend"
        try:
            if not state["backend_was_symlink"]:
                backend.rename(state["previous_backend"])
            atomic_link(Path(state["staged_backend"]), backend, self.release)
            run(["docker", "tag", state["new_image"], "easyspeak-api:latest"])
            run(self.compose + ["up", "-d", "--no-deps", "--no-build", "--force-recreate", "api"])
            wait_health()
        except Exception:
            self.restore_backend(state)
            raise
        state["phase"] = "backend_live"
        self.save(state)
        print(json.dumps({"phase": state["phase"], "image": state["new_image"]}))

    def activate_web(self):
        state = self.read()
        if state["phase"] != "backend_live":
            raise RuntimeError("Backend must be healthy before frontend activation")
        if str((self.root / "web").resolve()) != state["previous_web"]:
            raise RuntimeError("Frontend changed during staging; do not replace another release")
        staged_web = Path(state["staged_web"])
        downloads = self.root / "downloads"
        staged_downloads = staged_web / "downloads"
        if downloads.is_dir() and not staged_downloads.exists() and not staged_downloads.is_symlink():
            staged_downloads.symlink_to(downloads)
        atomic_link(staged_web, self.root / "web", self.release)
        state["phase"] = "live"
        self.save(state)
        print(json.dumps({"phase": state["phase"], "web": state["staged_web"]}))

    def rollback(self):
        state = self.read()
        previous = Path(state["previous_web"])
        restored = self.root / "releases" / f"web-rollback-{self.release}"
        if not restored.exists():
            temporary = Path(tempfile.mkdtemp(prefix=f"web-rollback-{self.release}-", dir=self.root / "releases"))
            shutil.copytree(previous, temporary, symlinks=True, dirs_exist_ok=True)
            # A new index may have reached a browser just before rollback.
            for source in Path(state["staged_web"]).rglob("*"):
                relative = source.relative_to(state["staged_web"])
                if "downloads" in relative.parts or source.is_symlink():
                    continue
                destination = temporary / relative
                if source.is_file() and relative.as_posix() not in ("index.html", "sw.js", "manifest.webmanifest") and not destination.exists():
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(source, destination)
            os.replace(temporary, restored)
        atomic_link(restored, self.root / "web", self.release)
        self.restore_backend(state)
        state["phase"] = "rolled_back"
        state["rollback_web"] = str(restored)
        self.save(state)
        print(json.dumps({"phase": state["phase"]}))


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
        return
    if args.root is None:
        parser.error("--root is required on the server")
    remote = RemoteRelease(args.root, args.release, args.folder)
    getattr(remote, args.action.replace("-", "_"))()


if __name__ == "__main__":
    main()
