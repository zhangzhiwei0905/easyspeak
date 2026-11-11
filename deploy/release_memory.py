"""Versioned 0.13.0 release with explicit, fail-closed memory migration.

Run only on the server by the authorized parent after independent review.
No inherited backend activation/restore/rollback is used after any seeding.
"""
import argparse
from datetime import datetime
from zoneinfo import ZoneInfo
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request

import release_achievements as shared
from release_feedback import application_version, runtime_hashes, validate_archive
from release_ultimate import UltimateRelease
from release_web import merge_missing, verify

VERSION = "0.13.0"
RELEASE = "20261111-184800"
PATCH_FILES = (
    "app/config.py", "app/main.py", "app/models/__init__.py",
    "app/routers/admin.py", "app/routers/learn.py", "app/routers/quiz.py",
    "app/routers/review.py", "app/schemas/learn.py", "app/schemas/quiz.py",
    "app/schemas/user.py", "app/utils/achievements.py", "app/utils/publication.py",
    "app/models/memory.py", "app/models/memory_activity.py",
    "app/routers/memory_activity.py", "app/schemas/memory_activity.py",
    "app/utils/memory.py", "app/utils/memory_activity.py",
    "app/utils/memory_migration.py", "app/utils/memory_projection.py",
    "app/utils/memory_schema.py",
)
SCRIPTS = (
    "release_memory.py", "release_achievements.py", "release_ultimate.py",
    "release_feedback.py", "release_web.py", "memory_production_operator.py",
    "memory_release_smoke.py", "feedback_release_smoke.py",
)
ARCHIVES = ("backend-patch.tar.gz", "web.tar.gz")


def safe_run(command, **kwargs):
    """Never surface captured Docker/SQL/config diagnostics containing credentials."""
    result = subprocess.run(command, stdout=kwargs.pop("stdout", subprocess.PIPE), stderr=subprocess.PIPE, **kwargs)
    if result.returncode:
        raise RuntimeError(f"Private release command failed (exit {result.returncode}); release remains fenced") from None
    return result.stdout.decode().strip() if isinstance(result.stdout, bytes) else ""


def version_environment(contents):
    pattern = rb"(?m)^APP_VERSION=[^\r\n]*"
    line = f"APP_VERSION={VERSION}".encode()
    if len(re.findall(pattern, contents)) > 1:
        raise RuntimeError("Ambiguous APP_VERSION in private environment")
    return re.sub(pattern, line, contents) if re.search(pattern, contents) else (
        contents + (b"" if contents.endswith(b"\n") else b"\n") + line + b"\n"
    )


def pack(repository, release, folder):
    if release != RELEASE:
        raise RuntimeError("Unexpected memory release identity")
    if application_version((repository / "backend/app/config.py").read_text()) != VERSION:
        raise RuntimeError("Expected version 0.13.0")
    if folder.exists() and any(folder.iterdir()):
        raise RuntimeError("Artifact folder must be empty")
    dist = repository / "web/dist"
    for source in [*(repository / "backend" / name for name in PATCH_FILES), *dist.rglob("*")]:
        if source.is_symlink() or source.name.startswith(".env"):
            raise RuntimeError("Unsafe release source")
    if not all((dist / name).is_file() for name in ("index.html", "sw.js")):
        raise RuntimeError("Complete Web/PWA build required")
    previous = shared.PATCH_FILES
    try:
        shared.PATCH_FILES = PATCH_FILES
        shared.pack(repository, release, folder)
    finally:
        shared.PATCH_FILES = previous
    for name in SCRIPTS:
        shutil.copy2(repository / "deploy" / name, folder / name)
    manifest_path = folder / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    manifest.update(version=VERSION, scope="unified-memory", files={
        path.relative_to(dist).as_posix(): shared.digest(path)
        for path in sorted(dist.rglob("*")) if path.is_file() and not path.name.startswith("._")
    }, scripts={name: shared.digest(folder / name) for name in SCRIPTS},
        archives={name: shared.digest(folder / name) for name in ARCHIVES})
    verify(dist, manifest)
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")


class MemoryRelease(UltimateRelease):
    def __init__(self, root, release, folder):
        if release != RELEASE:
            raise RuntimeError("Unexpected memory release identity")
        super().__init__(root, release, folder)
        self.record = self.root / "releases" / f"memory-{release}"
        self.state_file = self.record / "state.json"

    def read(self):
        state = super().read()
        manifest = state.get("manifest", {})
        if (state.get("release") != self.release or manifest.get("release") != self.release
                or manifest.get("version") != VERSION or manifest.get("scope") != "unified-memory"):
            raise RuntimeError("Release state identity mismatch")
        for kind in ("backend", "web"):
            if state.get(f"staged_{kind}") != str(self.root / "releases" / f"{kind}-{self.release}"):
                raise RuntimeError("Unexpected staged path")
        return state

    def phase(self, *phases):
        state = self.read()
        if state["phase"] not in phases:
            raise RuntimeError("Invalid release phase; inspect state before recovery")
        return state

    def transition(self, state, phase):
        state["phase"] = phase
        self.save(state)  # Persist intent BEFORE the next hazardous action.

    def validate_manifest(self):
        manifest = json.loads((self.folder / "manifest.json").read_text())
        if (manifest.get("release") != self.release or manifest.get("version") != VERSION
                or manifest.get("scope") != "unified-memory"
                or set(manifest.get("backend_patch", {})) != set(PATCH_FILES)
                or set(manifest.get("scripts", {})) != set(SCRIPTS)
                or set(manifest.get("archives", {})) != set(ARCHIVES)
                or not all(name in manifest.get("files", {}) for name in ("index.html", "sw.js"))):
            raise RuntimeError("Invalid memory manifest scope/identity")
        for name, checksum in {**manifest["archives"], **manifest["scripts"]}.items():
            if (self.folder / name).is_symlink() or shared.digest(self.folder / name) != checksum:
                raise RuntimeError("Uploaded artifact checksum mismatch")
        validate_archive(self.folder / ARCHIVES[0], manifest["backend_patch"])
        validate_archive(self.folder / ARCHIVES[1], manifest["files"])
        if manifest["files"]["index.html"] != manifest["web_index"]:
            raise RuntimeError("Static index mismatch")
        with tarfile.open(self.folder / ARCHIVES[0]) as bundle:
            if application_version(bundle.extractfile("app/config.py").read().decode()) != VERSION:
                raise RuntimeError("Config/manifest version mismatch")
        return manifest

    def prepare(self):
        self.validate_manifest()
        backend = (self.root / "backend").resolve()
        web = (self.root / "web").resolve()
        if not all((self.root / kind).is_symlink() for kind in ("backend", "web")):
            raise RuntimeError("Versioned backend/Web symlinks required")
        if not all(path.is_relative_to(self.root / "releases") for path in (backend, web)):
            raise RuntimeError("Live targets outside releases")
        before = runtime_hashes(backend)
        environment = (backend / ".env").read_bytes()
        # Shared prepare preserves runtime, copies old chunks, verifies pg_restore --list.
        # Its restore/activation methods are deliberately NOT used.
        previous_run, previous_output = shared.run, shared.output
        try:
            shared.run, shared.output = safe_run, safe_run
            shared.RemoteRelease.prepare(self)
        finally:
            shared.run, shared.output = previous_run, previous_output
        state = self.read()
        staged = Path(state["staged_backend"])
        if (staged / ".env").read_bytes() != environment:
            raise RuntimeError("Staged environment differs before version update")
        (staged / ".env").write_bytes(version_environment(environment))
        (staged / ".env").chmod(0o600)
        after = runtime_hashes(staged)
        changed = {name for name in before.keys() | after.keys() if before.get(name) != after.get(name)}
        if (set(before) - set(after) or set(after) - set(before) - set(PATCH_FILES)
                or changed - set(PATCH_FILES) - {".env"} or runtime_hashes(backend) != before):
            raise RuntimeError("Unexpected runtime changes/deletions")
        merge_missing(web, Path(state["staged_web"]))
        verify(Path(state["staged_web"]), state["manifest"])
        api = self.api_id()
        database = safe_run(self.compose + ["ps", "-q", "db"])
        private = self.inspect(api)
        db_info = self.inspect(database)
        networks = set(private["NetworkSettings"]["Networks"]) & set(db_info["NetworkSettings"]["Networks"])
        if len(networks) != 1:
            raise RuntimeError("Expected one verified shared database network")
        state.update(prepared_backend=str(backend), runtime_before=before,
                     runtime_staged=after, api_id=api, database_id=database,
                     database_network=networks.pop(), new_image=f"easyspeak-api:memory-{self.release}",
                     clone_name=f"easyspeak-memory-clone-{self.release}",
                     clone_network=f"easyspeak-memory-clone-{self.release}",
                     checkpoint_date=datetime.now(ZoneInfo("Asia/Shanghai")).date().isoformat())
        self.save(state)

    def inspect(self, identifier):
        return json.loads(safe_run(["docker", "inspect", identifier]))[0]

    def api_id(self):
        value = safe_run(self.compose + ["ps", "-a", "-q", "api"])
        if not re.fullmatch(r"[a-f0-9]{12,64}", value):
            raise RuntimeError("Expected sole API container")
        return value

    def guard(self, state, *, candidate=False, stopped=False):
        if str((self.root / "web").resolve()) not in (
            state["previous_web"], state["staged_web"] if candidate else state["previous_web"],
        ):
            raise RuntimeError("Stale Web target")
        expected = state["staged_backend"] if candidate else state["prepared_backend"]
        if str((self.root / "backend").resolve()) != expected:
            raise RuntimeError("Stale backend target")
        if runtime_hashes(Path(expected)) != (state["runtime_staged"] if candidate else state["runtime_before"]):
            raise RuntimeError("Runtime changed after preparation")
        api = self.api_id()
        info = self.inspect(api)
        image = state.get("candidate_image_id") if candidate else state["previous_image_id"]
        if info["Image"] != image or (not candidate and api != state["api_id"]):
            raise RuntimeError("Stale API image/container")
        if stopped and info["State"]["Running"]:
            raise RuntimeError("API must remain stopped")
        if safe_run(self.compose + ["ps", "-q", "db"]) != state["database_id"]:
            raise RuntimeError("Stale database container")
        return api

    def build(self):
        state = self.phase("prepared")
        self.guard(state)
        safe_run(["docker", "build", "-t", state["new_image"], state["staged_backend"]])
        state["candidate_image_id"] = safe_run(["docker", "image", "inspect", state["new_image"], "--format", "{{.Id}}"])
        self.transition(state, "built")

    def script(self, state, name):
        source = self.folder / name
        if source.is_symlink() or shared.digest(source) != state["manifest"]["scripts"][name]:
            raise RuntimeError("Operator/smoke script changed")
        return source.read_bytes()

    def require_idle(self):
        previous = shared.output
        try:
            shared.output = safe_run
            super().require_idle()
        finally:
            shared.output = previous

    def smoke(self):
        state = self.phase("built")
        self.guard(state)
        for name in ("feedback_release_smoke.py", "memory_release_smoke.py"):
            safe_run(["docker", "run", "--rm", "-i", "--network", "none",
                      "-e", "DATABASE_URL=sqlite://", "-e", "DEBUG=false", "--entrypoint", "python",
                      state["candidate_image_id"], "-"], input=self.script(state, name))
        self.transition(state, "smoke_passed")

    def operator(self, state, action, *, clone=False):
        source = self.script(state, "memory_production_operator.py")
        network = state["clone_network"] if clone else state["database_network"]
        if clone:
            url = f"postgresql+psycopg2://easyspeak@{state['clone_name']}:5432/easyspeak"
        else:
            # Never dump inspect output, environment values or exceptions to artifacts.
            api = self.api_id()
            info = self.inspect(api)
            candidate = str((self.root / "backend").resolve()) == state["staged_backend"]
            valid_image = info["Image"] == state["candidate_image_id"] if candidate else (
                info["Id"] == state["api_id"] and info["Image"] == state["previous_image_id"]
            )
            # During the persisted activation intent the old, stopped API may still exist.
            valid_image = valid_image or (state["phase"] in ("activation_pending", "freeze_pending")
                and info["Id"] == state["api_id"] and info["Image"] == state["previous_image_id"]
                and not info["State"]["Running"])
            if not valid_image:
                raise RuntimeError("Private configuration source changed")
            if network not in info["NetworkSettings"]["Networks"] or network not in self.inspect(state["database_id"])["NetworkSettings"]["Networks"]:
                raise RuntimeError("Private database network changed")
            values = [value.partition("=")[2] for value in info["Config"]["Env"] if value.startswith("DATABASE_URL=")]
            if len(values) != 1:
                raise RuntimeError("Expected sole private database configuration")
            url = values[0]
            # stdlib parsing only: avoid a local dependency on SQLAlchemy.
            from urllib.parse import urlsplit
            try:
                parsed = urlsplit(url)
                valid = (parsed.scheme in ("postgresql", "postgresql+psycopg2")
                         and parsed.path == "/easyspeak" and parsed.hostname == "db"
                         and parsed.port in (None, 5432) and parsed.username == "easyspeak"
                         and not parsed.query and not parsed.fragment and "\n" not in url and "\r" not in url)
            except Exception:
                valid = False
            if not valid:
                raise RuntimeError("Invalid private database configuration") from None
        private = None
        try:
            descriptor, private = tempfile.mkstemp(prefix="operator-", suffix=".env", dir=self.record)
            with os.fdopen(descriptor, "w") as handle:
                handle.write("DATABASE_URL=" + url + "\n")
            result = safe_run([
                "docker", "run", "--rm", "-i", "--network", network, "--env-file", private,
                "-e", "DEBUG=false", "--entrypoint", "python", state["candidate_image_id"], "-", action,
                "--checkpoint-date", state["checkpoint_date"],
            ], input=source)
            return json.loads(result)
        finally:
            if private is not None:
                Path(private).unlink(missing_ok=True)

    def writer_inventory(self, state, evidence=None):
        keys = ("sole_legacy_writer", "no_restart_automation", "host_jobs_audited",
                "all_app_containers_audited", "no_public_database_access")
        if evidence is not None:
            data = json.loads(evidence.read_text())
            if (set(data) != {"release", "api_id", "database_id", *keys}
                    or data["release"] != self.release or data["api_id"] != state["api_id"]
                    or data["database_id"] != state["database_id"]
                    or not all(data[key] is True for key in keys)):
                raise RuntimeError("Explicit parent writer inventory missing/mismatched")
            state["writer_inventory"] = {**data, "sha256": shared.digest(evidence)}
            self.save(state)
        inventory = state.get("writer_inventory", {})
        if (inventory.get("release") != self.release or inventory.get("api_id") != state["api_id"]
                or inventory.get("database_id") != state["database_id"]
                or not all(inventory.get(key) is True for key in keys)):
            raise RuntimeError("Parent writer inventory is required")
        database = self.inspect(state["database_id"])
        if set(database["NetworkSettings"]["Networks"]) != {state["database_network"]}:
            raise RuntimeError("Unrecognized database network attachment")
        if (any(database["HostConfig"].get("PortBindings", {}).values())
                or any(database["NetworkSettings"].get("Ports", {}).values())):
            raise RuntimeError("Database has a published port")
        network = json.loads(safe_run(["docker", "network", "inspect", state["database_network"]]))[0]
        if set(network["Containers"]) - {state["database_id"], self.api_id()}:
            raise RuntimeError("Unknown database network participant")
        # A manually stopped unless-stopped API cannot restart on daemon restart.
        info = self.inspect(self.api_id())
        if info["HostConfig"]["RestartPolicy"]["Name"] not in ("no", "unless-stopped"):
            raise RuntimeError("Unsafe API restart policy")

    def stopped_boundary(self, state):
        self.writer_inventory(state)
        info = self.inspect(self.api_id())
        if info["State"]["Running"]:
            raise RuntimeError("API must remain stopped at migration/enable boundary")
        clients = safe_run(["docker", "exec", state["database_id"], "psql", "-U", "easyspeak", "-d", "easyspeak", "-At", "-c",
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend';"])
        if clients != "0":
            raise RuntimeError("Other database clients remain; API left stopped")

    def backup(self, state, name):
        dump = self.record / name
        # stdout is binary private data, never logged. Errors are captured and sanitized.
        with dump.open("xb") as handle:
            dump.chmod(0o600)
            result = subprocess.run(["docker", "exec", state["database_id"], "pg_dump", "-U", "easyspeak", "-d", "easyspeak", "-Fc"], stdout=handle, stderr=subprocess.PIPE)
        if result.returncode or not dump.stat().st_size:
            raise RuntimeError("Private database backup failed; keep release fenced")
        with dump.open("rb") as handle:
            safe_run(["docker", "exec", "-i", state["database_id"], "pg_restore", "--list"], stdin=handle)
        state[name] = {"bytes": dump.stat().st_size, "sha256": shared.digest(dump)}
        self.save(state)
        return dump

    def verify_backup(self, state, name):
        dump = self.record / name
        if not dump.is_file() or shared.digest(dump) != state[name]["sha256"] or dump.stat().st_size != state[name]["bytes"]:
            raise RuntimeError("Private backup changed")
        return dump

    def clone_check(self):
        state = self.phase("smoke_passed", "quiesced", "clone_pending")
        origin = state.get("clone_origin") if state["phase"] == "clone_pending" else state["phase"]
        if origin not in ("smoke_passed", "quiesced") or state.get("clone_id") or state.get("clone_network_id"):
            raise RuntimeError("Cleanup owned clone resources before explicit retry")
        self.guard(state, stopped=origin == "quiesced")
        if origin == "quiesced":
            self.stopped_boundary(state)
            dump = self.verify_backup(state, "quiescent.dump")
        else:
            dump = self.record / "database.dump"
            if shared.digest(dump) != state["database_backup_sha256"] or dump.stat().st_size != state["database_backup_bytes"]:
                raise RuntimeError("Preparation backup changed")
        state["clone_origin"] = origin
        self.transition(state, "clone_pending")
        label = f"easyspeak.memory-release={self.release}"
        safe_run(["docker", "network", "create", "--internal", "--label", label, state["clone_network"]])
        state["clone_network_id"] = safe_run(["docker", "network", "inspect", state["clone_network"], "--format", "{{.Id}}"])
        self.save(state)
        state["clone_id"] = safe_run([
            "docker", "run", "-d", "--name", state["clone_name"], "--label", label,
            "--network", state["clone_network"], "--tmpfs", "/var/lib/postgresql/data",
            "-e", "POSTGRES_USER=easyspeak", "-e", "POSTGRES_DB=easyspeak",
            "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:16-alpine",
        ])
        self.save(state)
        # PostgreSQL startup is an operational readiness gate, not a retry of failing tests.
        safe_run(["docker", "exec", state["clone_id"], "sh", "-c",
                  "for i in 1 2 3 4 5 6 7 8 9 10; do pg_isready -U easyspeak && exit 0; sleep 1; done; exit 1"])
        with dump.open("rb") as handle:
            safe_run(["docker", "exec", "-i", state["clone_id"], "pg_restore", "--exit-on-error", "--no-owner", "-U", "easyspeak", "-d", "easyspeak"], stdin=handle)
        state["clone_before"] = self.operator(state, "report", clone=True)
        first = self.operator(state, "apply", clone=True)
        second = self.operator(state, "apply", clone=True)
        state["clone_audit"] = self.operator(state, "audit", clone=True)
        if first != second or not state["clone_audit"].get("completed"):
            raise RuntimeError("Clone migration/repeat mismatch; activation blocked")
        self.transition(state, "quiescent_verified" if origin == "quiesced" else "clone_verified")
        self.cleanup_clone()

    def cleanup_clone(self):
        state = self.phase("clone_pending", "clone_verified", "quiescent_verified")
        label = self.release
        if state.get("clone_id"):
            info = self.inspect(state["clone_id"])
            if info["Id"] != state["clone_id"] or info["Config"]["Labels"].get("easyspeak.memory-release") != label:
                raise RuntimeError("Clone ownership mismatch; refuse cleanup")
            safe_run(["docker", "rm", "-f", state["clone_id"]])
            del state["clone_id"]
            self.save(state)
        if state.get("clone_network_id"):
            info = json.loads(safe_run(["docker", "network", "inspect", state["clone_network_id"]]))[0]
            if info["Id"] != state["clone_network_id"] or info["Labels"].get("easyspeak.memory-release") != label or not info["Internal"] or info["Containers"]:
                raise RuntimeError("Clone network ownership/membership mismatch")
            safe_run(["docker", "network", "rm", state["clone_network_id"]])
            del state["clone_network_id"]
            self.save(state)

    def quiesce(self, evidence=None):
        state = self.phase("clone_verified", "quiesce_pending")
        self.guard(state)
        self.require_idle()
        self.writer_inventory(state, evidence)
        self.transition(state, "quiesce_pending")
        safe_run(["docker", "stop", state["api_id"]])
        self.guard(state, stopped=True)
        # report is read-only on legacy-only production DB; apply later checks DB sessions too.
        state["quiescent_before"] = self.operator(state, "report")
        self.stopped_boundary(state)
        if "quiescent.dump" not in state:
            self.backup(state, "quiescent.dump")
        self.transition(state, "quiesced")

    def migrate(self):
        state = self.phase("quiescent_verified", "migration_pending")
        self.guard(state, stopped=True)
        self.verify_backup(state, "quiescent.dump")
        self.stopped_boundary(state)
        self.transition(state, "migration_pending")
        state["migration"] = self.operator(state, "apply")
        state["audit"] = self.operator(state, "audit")
        if not state["audit"].get("completed") or state["audit"].get("policy") != "disabled":
            raise RuntimeError("Migration audit incomplete; API left stopped")
        self.transition(state, "migrated")

    def activation_guard(self, state):
        candidate = str((self.root / "backend").resolve()) == state["staged_backend"]
        if candidate:
            if runtime_hashes(Path(state["staged_backend"])) != state["runtime_staged"]:
                raise RuntimeError("Candidate runtime changed")
            if str((self.root / "web").resolve()) not in (state["previous_web"], state["staged_web"]):
                raise RuntimeError("Stale frontend during activation")
            info = self.inspect(self.api_id())
            if (info["Image"] not in (state["candidate_image_id"], state["previous_image_id"])
                    or (info["Image"] == state["previous_image_id"] and (info["State"]["Running"] or info["Id"] != state["api_id"]))):
                raise RuntimeError("Stale activation image")
        else:
            self.guard(state, stopped=True)
        if safe_run(self.compose + ["ps", "-q", "db"]) != state["database_id"]:
            raise RuntimeError("Stale database container")
        return candidate

    def activate_backend(self):
        state = self.phase("migrated", "activation_pending")
        # A retry after link/tag/recreate must never fall back to an old scheduler.
        candidate = self.activation_guard(state)
        self.transition(state, "activation_pending")
        # Enable BEFORE starting compatibility API: disabled code would admit legacy writes.
        # On a retry with the candidate already running, do not demand quiescent enable again.
        if not state.get("policy_enabled"):
            self.stopped_boundary(state)
            state["enabled"] = self.operator(state, "enable")
            state["policy_enabled"] = True
            self.save(state)
        if not candidate:
            shared.atomic_link(Path(state["staged_backend"]), self.root / "backend", self.release)
        safe_run(["docker", "tag", state["candidate_image_id"], "easyspeak-api:latest"])
        safe_run(self.compose + ["up", "-d", "--no-deps", "--no-build", "--force-recreate", "api"])
        shared.wait_health()
        self.health()
        self.guard(state, candidate=True)
        state["audit"] = self.operator(state, "audit")
        if state["audit"].get("policy") != "active":
            raise RuntimeError("New API policy not active")
        self.transition(state, "backend_live")

    def health(self):
        with urllib.request.urlopen("http://127.0.0.1:8000/api/v1/health", timeout=10) as response:
            health = json.load(response)
        if health.get("status") != "ok" or health.get("version") != VERSION:
            raise RuntimeError("New API version/health mismatch; never restore old scheduler")

    def activate_web(self):
        state = self.phase("backend_live", "web_pending")
        self.guard(state, candidate=True)
        self.health()
        audit = self.operator(state, "audit")
        if audit.get("policy") != "active" or not audit.get("completed"):
            raise RuntimeError("Policy/migration activation prerequisite missing")
        verify(Path(state["staged_web"]), state["manifest"])
        self.transition(state, "web_pending")
        if (self.root / "web").resolve() != Path(state["staged_web"]):
            shared.atomic_link(Path(state["staged_web"]), self.root / "web", self.release)
        self.transition(state, "live")

    def rollback(self):
        raise RuntimeError("Old-image/database rollback forbidden; use freeze and retain compatible code")

    def restore_backend(self, state):
        raise RuntimeError("Old scheduler restoration forbidden for memory releases")

    def freeze(self):
        state = self.phase("quiesce_pending", "quiesced", "quiescent_verified", "migration_pending", "migrated", "activation_pending", "backend_live", "web_pending", "live", "freeze_pending", "frozen")
        self.activation_guard(state)
        self.transition(state, "freeze_pending")
        state["freeze"] = self.operator(state, "freeze")
        if not state["freeze"].get("freeze_committed"):
            raise RuntimeError("Freeze not committed; release remains fenced")
        # Current candidate readers stay live; pre-enable abort keeps legacy API stopped.
        state["operational_status"] = "Frozen; retain compatible readers and all receipts/history. No old writer restart or dump restore."
        self.transition(state, "frozen")


ACTIONS = ("prepare", "build", "smoke", "clone-check", "cleanup-clone", "quiesce", "migrate", "activate-backend", "activate-web", "freeze")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("pack", *ACTIONS))
    parser.add_argument("--release", required=True, choices=(RELEASE,))
    parser.add_argument("--folder", required=True, type=Path)
    parser.add_argument("--root", type=Path)
    parser.add_argument("--writer-evidence", type=Path, help="Parent audited aggregate JSON, quiesce only")
    args = parser.parse_args()
    if args.writer_evidence is not None and args.action != "quiesce":
        parser.error("--writer-evidence is only valid for quiesce")
    if args.action == "pack":
        pack(Path(__file__).resolve().parents[1], args.release, args.folder)
    elif args.root is None:
        parser.error("--root is required for server-only operations")
    else:
        try:
            remote = MemoryRelease(args.root, args.release, args.folder)
            if args.action == "quiesce":
                remote.quiesce(args.writer_evidence)
            else:
                getattr(remote, args.action.replace("-", "_"))()
        except Exception:
            # Guard failures are intentionally generic too: no implicit SQL/config error chains.
            raise SystemExit("Memory release failed; inspect phase/aggregate reports privately. Never restart legacy writers after seed.") from None


if __name__ == "__main__":
    main()
