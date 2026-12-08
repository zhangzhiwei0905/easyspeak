"""Versioned static-only releases; never changes containers, config, or data."""

import argparse
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import shutil
import tarfile
import urllib.request


CONTROL_FILES = {"index.html", "sw.js", "manifest.webmanifest", "registerSW.js"}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save(path, value):
    temporary = path.with_suffix(".next.json")
    temporary.write_text(json.dumps(value, indent=2) + "\n")
    os.replace(temporary, path)


def health():
    with urllib.request.urlopen("http://127.0.0.1:8000/api/v1/health", timeout=10) as response:
        if json.load(response).get("status") != "ok":
            raise RuntimeError("Existing API health check failed")


def merge_missing(source, destination):
    copied = 0
    for item in sorted(source.rglob("*")):
        relative = item.relative_to(source)
        if relative.as_posix() == "downloads" and item.is_symlink():
            continue
        if item.is_symlink():
            raise ValueError(f"Unexpected symlink in static tree: {item}")
        if relative.as_posix() in CONTROL_FILES or item.name.startswith("._"):
            continue
        target = destination / relative
        if item.is_file() and not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, target)
            copied += 1
    return copied


class EntryAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = []

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        value = attrs.get("src") if tag == "script" else attrs.get("href") if tag == "link" else None
        if value and value.startswith("/"):
            self.paths.append(value.lstrip("/"))


def verify(folder, manifest):
    for relative, checksum in manifest["files"].items():
        path = folder / relative
        if not path.is_file() or digest(path) != checksum:
            raise RuntimeError(f"Static checksum mismatch: {relative}")
    parser = EntryAssets()
    parser.feed((folder / "index.html").read_text())
    if not any(path.startswith("assets/") and path.endswith(".js") for path in parser.paths):
        raise RuntimeError("Expected a built application script")
    for relative in parser.paths:
        if not (folder / relative).is_file():
            raise RuntimeError(f"Missing entry resource: {relative}")
    return parser.paths


def pack(dist, folder, release):
    if not (dist / "index.html").is_file() or not (dist / "sw.js").is_file():
        raise RuntimeError("Expected a complete Web/PWA build, not a demo/mobile build")
    folder.mkdir(parents=True, exist_ok=True)
    archive = folder / "web.tar.gz"
    if archive.exists() or (folder / "manifest.json").exists():
        raise RuntimeError("Upload artifacts already exist; use a new release")
    files = {}
    with tarfile.open(archive, "w:gz") as bundle:
        for path in sorted(dist.rglob("*")):
            if path.is_symlink():
                raise ValueError(f"Unexpected build symlink: {path}")
            if not path.is_file() or path.name.startswith("._"):
                continue
            relative = path.relative_to(dist).as_posix()
            if path.name.startswith(".env"):
                raise ValueError("Environment files cannot be published")
            files[relative] = digest(path)
            bundle.add(path, arcname=relative, recursive=False)
    manifest = {
        "release": release, "scope": "frontend-only",
        "archive_sha256": digest(archive), "index_sha256": files["index.html"],
        "files": files,
    }
    manifest["entry_resources"] = verify(dist, manifest)
    save(folder / "manifest.json", manifest)
    print(json.dumps({key: value for key, value in manifest.items() if key != "files"}, indent=2))


class Release:
    def __init__(self, root, folder, release):
        self.root = root.resolve()
        self.folder = folder.resolve()
        self.release = release
        self.releases = self.root / "releases"
        self.live = self.root / "web"
        self.state_path = self.releases / f"web-deployment-{release}.json"
        self.staged = self.releases / f"web-{release}"
        self.rollback_web = self.releases / f"web-rollback-{release}"

    def read(self):
        return json.loads(self.state_path.read_text())

    def inspect(self):
        print(json.dumps(self.read(), indent=2))

    def atomic_link(self, destination):
        temporary = self.root / f"web.next-{self.release}"
        if temporary.exists() or temporary.is_symlink():
            raise RuntimeError("Temporary link already exists; inspect before retrying")
        os.symlink(os.path.relpath(destination, self.root), temporary)
        os.replace(temporary, self.live)

    def prepare(self):
        if not self.live.is_symlink():
            raise RuntimeError("Live web must already be a versioned symlink")
        previous = self.live.resolve()
        if not previous.is_relative_to(self.releases.resolve()):
            raise RuntimeError("Unexpected live target outside releases")
        if any(path.exists() for path in (self.state_path, self.staged, self.rollback_web)):
            raise RuntimeError("Release paths already exist; inspect before retrying")
        manifest = json.loads((self.folder / "manifest.json").read_text())
        if manifest["release"] != self.release or manifest["scope"] != "frontend-only":
            raise RuntimeError("Release identity/scope mismatch")
        if digest(self.folder / "web.tar.gz") != manifest["archive_sha256"]:
            raise RuntimeError("Upload archive checksum mismatch")
        previous_index = digest(previous / "index.html")
        self.staged.mkdir()
        with tarfile.open(self.folder / "web.tar.gz") as bundle:
            for item in bundle.getmembers():
                target = (self.staged / item.name).resolve()
                if not item.isfile() or not target.is_relative_to(self.staged.resolve()):
                    raise ValueError(f"Unsafe archive entry: {item.name}")
                if item.name not in manifest["files"]:
                    raise ValueError(f"Unlisted archive entry: {item.name}")
            bundle.extractall(self.staged)
        verify(self.staged, manifest)
        retained = merge_missing(previous, self.staged)
        # Rollback keeps the previous entry/SW while serving new hashed assets too.
        shutil.copytree(
            previous,
            self.rollback_web,
            symlinks=False,
            ignore=lambda directory, names: ["downloads"] if Path(directory) == previous else [],
        )
        merge_missing(self.staged, self.rollback_web)
        downloads = self.root / "downloads"
        rollback_downloads = self.rollback_web / "downloads"
        if downloads.is_dir() and not rollback_downloads.exists() and not rollback_downloads.is_symlink():
            rollback_downloads.symlink_to(downloads)
        if digest(self.rollback_web / "index.html") != previous_index:
            raise RuntimeError("Rollback entry was modified")
        state = {
            "release": self.release, "phase": "prepared",
            "previous_web": str(previous), "previous_index_sha256": previous_index,
            "staged_web": str(self.staged), "rollback_web": str(self.rollback_web),
            "retained_files": retained, "manifest": manifest,
        }
        save(self.state_path, state)
        print(json.dumps({key: value for key, value in state.items() if key != "manifest"}, indent=2))

    def activate(self):
        state = self.read()
        if state["phase"] != "prepared":
            raise RuntimeError("Only a prepared release may be activated")
        if str(self.live.resolve()) != state["previous_web"]:
            raise RuntimeError("Another release changed the live target")
        if digest(self.live / "index.html") != state["previous_index_sha256"]:
            raise RuntimeError("Live files changed after preparation")
        verify(self.staged, state["manifest"])
        health()
        downloads = self.root / "downloads"
        staged_downloads = self.staged / "downloads"
        if downloads.is_dir() and not staged_downloads.exists() and not staged_downloads.is_symlink():
            staged_downloads.symlink_to(downloads)
        self.atomic_link(self.staged)
        state["phase"] = "live"
        save(self.state_path, state)
        print(json.dumps({"release": self.release, "phase": state["phase"], "web": str(self.staged)}, indent=2))

    def rollback(self):
        state = self.read()
        if state["phase"] != "live" or self.live.resolve() != self.staged:
            raise RuntimeError("Only this currently live release may be rolled back")
        if digest(self.rollback_web / "index.html") != state["previous_index_sha256"]:
            raise RuntimeError("Rollback entry failed integrity check")
        self.atomic_link(self.rollback_web)
        state["phase"] = "rolled_back"
        save(self.state_path, state)
        print(json.dumps({"release": self.release, "phase": state["phase"], "web": str(self.rollback_web)}, indent=2))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("pack", "prepare", "activate", "rollback", "inspect"))
    parser.add_argument("--release", required=True)
    parser.add_argument("--folder", type=Path, required=True)
    parser.add_argument("--root", type=Path)
    parser.add_argument("--dist", type=Path, default=Path(__file__).resolve().parents[1] / "web/dist")
    args = parser.parse_args()
    if not re.fullmatch(r"\d{8}-\d{6}", args.release):
        parser.error("Release must be YYYYMMDD-HHMMSS")
    if args.action == "pack":
        pack(args.dist.resolve(), args.folder, args.release)
    elif args.root:
        getattr(Release(args.root, args.folder, args.release), args.action)()
    else:
        parser.error("--root is required for server operations")


if __name__ == "__main__":
    main()
