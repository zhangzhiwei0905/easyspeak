"""Offline memory release guards. Every remote command is mocked; no Docker/SSH."""
import ast
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import release_memory as release

API, DB, IMAGE, NEW = "a" * 64, "b" * 64, "sha256:old", "sha256:new"


class MemoryReleaseTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name).resolve()
        self.repo, self.root, self.folder = (self.base / name for name in ("repo", "server", "upload"))
        self.backend = self.root / "releases/backend-old"
        self.web = self.root / "releases/web-old"
        for name in release.PATCH_FILES:
            self.put(self.repo / "backend" / name, 'APP_VERSION: str = "0.13.0"\n' if name == "app/config.py" else "# new\n")
            if name not in ("app/models/memory.py", "app/utils/memory.py"):
                self.put(self.backend / name, 'APP_VERSION: str = "0.12.0"\n' if name == "app/config.py" else "# old\n")
        for name in ("requirements.txt", "Dockerfile"):
            self.put(self.repo / "backend" / name, "unchanged\n")
            self.put(self.backend / name, "unchanged\n")
        self.environment = b"SECRET=fixture-not-a-credential\r\nAPP_VERSION=0.12.0\r\nOTHER=keep\r\n"
        (self.backend / ".env").write_bytes(self.environment)
        self.put(self.backend / "arbitrary/live-only.txt", "preserve runtime")
        self.put(self.web / "index.html", '<script src="/assets/old.js"></script>')
        self.put(self.web / "assets/old.js", "old chunk")
        self.put(self.web / "workbox-old.js", "old PWA chunk")
        (self.root / "backend").symlink_to(self.backend)
        (self.root / "web").symlink_to(self.web)
        self.dist = self.repo / "web/dist"
        for name, text in {"index.html": '<script src="/assets/new.js"></script>', "assets/new.js": "new", "sw.js": "SW", "sfx/done.mp3": "sound"}.items():
            self.put(self.dist / name, text)
        for name in release.SCRIPTS:
            self.put(self.repo / "deploy" / name, "# isolated script fixture\n")
        with redirect_stdout(io.StringIO()):
            release.pack(self.repo, release.RELEASE, self.folder)
        self.remote = release.MemoryRelease(self.root, release.RELEASE, self.folder)
        self.commands = []
        self.running = True
        self.candidate = False
        self.clients, self.leases = "0", "0|0"

    @staticmethod
    def put(path, content):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)

    def info(self, identifier):
        is_db = identifier == DB
        return {"Id": identifier, "Image": "postgres:16" if is_db else (NEW if self.candidate else IMAGE),
                "State": {"Running": True if is_db else self.running},
                "Config": {"Env": ["DATABASE_URL=postgresql+psycopg2://easyspeak:private-fixture@db:5432/easyspeak", "PROVIDER_KEY=must-not-copy"], "Labels": {}},
                "HostConfig": {"PortBindings": {}, "RestartPolicy": {"Name": "unless-stopped"}},
                "NetworkSettings": {"Networks": {"verified-network": {}}, "Ports": {"5432/tcp": None}}}

    def command(self, command, **kwargs):
        self.commands.append(command)
        if "pg_dump" in command:
            kwargs["stdout"].write(b"private fixture dump")
        if "inspect" in command:
            if "network" in command:
                return json.dumps([{"Containers": {API: {}, DB: {}}}])
            if "--format" in command:
                return NEW if "image" in command else IMAGE
            return json.dumps([self.info(command[-1])])
        if "ps" in command:
            return DB if command[-1] == "db" else API
        if "psql" in command:
            return self.leases if "user_quota" in command[-1] else self.clients
        if "stop" in command:
            self.running = False
        if "up" in command:
            self.candidate, self.running = True, True
        return ""

    def prepare(self):
        with patch.object(release, "safe_run", side_effect=self.command), redirect_stdout(io.StringIO()):
            self.remote.prepare()
        return self.remote.read()

    def state(self, phase):
        state = self.prepare()
        state.update(phase=phase, candidate_image_id=NEW)
        self.remote.save(state)
        return state

    def evidence(self, state):
        path = self.base / "writer-evidence.json"
        path.write_text(json.dumps({"release": release.RELEASE, "api_id": API, "database_id": DB,
            "sole_legacy_writer": True, "no_restart_automation": True, "host_jobs_audited": True,
            "all_app_containers_audited": True, "no_public_database_access": True}))
        return path

    def quiesce(self):
        state = self.state("clone_verified")
        with patch.object(release, "safe_run", side_effect=self.command), patch.object(self.remote, "operator", return_value={"read_only": True}), patch.object(self.remote, "backup") as backup:
            def record(s, name):
                path = self.remote.record / name
                path.write_bytes(b"quiescent dump fixture")
                s[name] = {"bytes": path.stat().st_size, "sha256": release.shared.digest(path)}
                self.remote.save(s)
            backup.side_effect = record
            self.remote.quiesce(self.evidence(state))
        return self.remote.read()

    def test_pack_exact_twenty_one_files_and_explicit_dependencies(self):
        self.assertEqual(len(release.PATCH_FILES), 21)
        manifest = self.remote.validate_manifest()
        self.assertEqual(set(manifest["backend_patch"]), set(release.PATCH_FILES))
        self.assertEqual(set(manifest["scripts"]), set(release.SCRIPTS))
        self.assertEqual(set(manifest["files"]), {"index.html", "sw.js", "assets/new.js", "sfx/done.mp3"})

    def test_memory_smoke_daily_content_has_required_columns(self):
        source = Path(__file__).with_name("memory_release_smoke.py").read_text()
        calls = [
            node for node in ast.walk(ast.parse(source))
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
            and node.func.id == "DailyContent"
        ]
        self.assertTrue(calls)
        required = {"date", "theme_zh", "theme_en", "category", "category_zh"}
        for call in calls:
            self.assertFalse(required - {keyword.arg for keyword in call.keywords})

    def test_prepare_preserves_arbitrary_runtime_env_and_old_chunks(self):
        state = self.prepare()
        staged = Path(state["staged_backend"])
        self.assertEqual((self.backend / ".env").read_bytes(), self.environment)
        self.assertEqual((staged / ".env").read_bytes(), self.environment.replace(b"0.12.0", b"0.13.0"))
        self.assertEqual((staged / ".env").stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.remote.record.stat().st_mode & 0o777, 0o700)
        self.assertEqual((staged / "arbitrary/live-only.txt").read_text(), "preserve runtime")
        self.assertTrue((Path(state["staged_web"]) / "assets/old.js").exists())
        self.assertTrue((Path(state["staged_web"]) / "workbox-old.js").exists())
        self.assertNotIn("fixture-not-a-credential", self.remote.state_file.read_text())

    def test_pack_refuses_reuse_wrong_identity_and_symlinks(self):
        with self.assertRaises(RuntimeError):
            release.pack(self.repo, release.RELEASE, self.folder)
        with self.assertRaises(RuntimeError):
            release.MemoryRelease(self.root, "20261111-000000", self.folder)
        (self.dist / "unsafe").symlink_to(self.dist / "sw.js")
        with self.assertRaises(RuntimeError):
            release.pack(self.repo, release.RELEASE, self.base / "unsafe")

    def test_archive_rejects_duplicate_traversal_symlink_missing_and_tampering(self):
        for mode in ("duplicate", "traversal", "symlink", "missing", "tamper"):
            with self.subTest(mode=mode):
                path = self.base / f"{mode}.tar.gz"
                with tarfile.open(path, "w:gz") as bundle:
                    entry = tarfile.TarInfo("../file" if mode == "traversal" else "file")
                    entry.size = 1
                    if mode == "symlink":
                        entry.type, entry.linkname = tarfile.SYMTYPE, "target"
                    if mode != "missing":
                        bundle.addfile(entry, io.BytesIO(b"x"))
                    if mode == "duplicate":
                        bundle.addfile(entry, io.BytesIO(b"x"))
                expected = {"file": "incorrect" if mode == "tamper" else __import__("hashlib").sha256(b"x").hexdigest()}
                if mode == "traversal":
                    expected = {"../file": next(iter(expected.values()))}
                with self.assertRaises(RuntimeError):
                    release.validate_archive(path, expected)

    def test_manifest_script_archive_and_static_membership_guards(self):
        original = (self.folder / "manifest.json").read_text()
        for change in ("script", "archive", "files", "scope", "patch"):
            with self.subTest(change=change):
                manifest = json.loads(original)
                if change == "script":
                    manifest["scripts"][release.SCRIPTS[0]] = "changed"
                elif change == "archive":
                    manifest["archives"][release.ARCHIVES[0]] = "changed"
                elif change == "files":
                    del manifest["files"]["sw.js"]
                elif change == "scope":
                    manifest["scope"] = "feedback"
                else:
                    manifest["backend_patch"]["extra.py"] = "changed"
                (self.folder / "manifest.json").write_text(json.dumps(manifest))
                with self.assertRaises(RuntimeError):
                    self.remote.validate_manifest()
        (self.folder / "manifest.json").write_text(original)

    def test_environment_duplicate_rejected_and_missing_version_preserves_bytes(self):
        with self.assertRaises(RuntimeError):
            release.version_environment(b"APP_VERSION=x\nAPP_VERSION=y\n")
        self.assertEqual(release.version_environment(b"KEEP=raw"), b"KEEP=raw\nAPP_VERSION=0.13.0\n")

    def test_invalid_phases_never_run_remote_commands(self):
        state = self.state("prepared")
        for action in ("smoke", "clone_check", "quiesce", "migrate", "activate_backend", "activate_web", "freeze"):
            with self.subTest(action=action), patch.object(release, "safe_run") as remote:
                with self.assertRaises(RuntimeError):
                    getattr(self.remote, action)()
                remote.assert_not_called()
        state["release"] = "stale"
        self.remote.save(state)
        with self.assertRaises(RuntimeError):
            self.remote.read()

    def test_build_and_isolated_smoke_before_any_downtime(self):
        self.prepare()
        with patch.object(release, "safe_run", side_effect=self.command):
            self.remote.build()
            self.remote.smoke()
        self.assertEqual(self.remote.read()["phase"], "smoke_passed")
        smoke = [cmd for cmd in self.commands if "run" in cmd]
        self.assertEqual(len(smoke), 2)
        self.assertTrue(all("none" in cmd and "DATABASE_URL=sqlite://" in cmd for cmd in smoke))
        self.assertFalse(any("stop" in cmd for cmd in self.commands))

    def test_stale_paths_image_runtime_and_database_refuse_build(self):
        state = self.state("prepared")
        for key, value in (("previous_image_id", "wrong"), ("database_id", "c" * 64), ("runtime_before", {}), ("previous_web", "/stale")):
            altered = dict(state, **{key: value})
            self.remote.save(altered)
            with self.subTest(key=key), patch.object(release, "safe_run", side_effect=self.command):
                with self.assertRaises(RuntimeError):
                    self.remote.build()
        self.remote.save(state)

    def test_quiesce_requires_parent_inventory_not_auto_attestation(self):
        self.state("clone_verified")
        with patch.object(release, "safe_run", side_effect=self.command):
            with self.assertRaisesRegex(RuntimeError, "inventory"):
                self.remote.quiesce()
        self.assertFalse(any("stop" in command for command in self.commands))

    def test_active_lease_blocks_stop(self):
        state = self.state("clone_verified")
        self.leases = "0|1"
        with patch.object(release, "safe_run", side_effect=self.command):
            with self.assertRaisesRegex(RuntimeError, "leases"):
                self.remote.quiesce(self.evidence(state))
        self.assertFalse(any("stop" in command for command in self.commands))

    def test_inventory_unknown_participant_published_port_and_restart_rejected(self):
        state = self.state("clone_verified")
        evidence = self.evidence(state)
        for mode in ("unknown", "port", "restart", "network"):
            def command(cmd, **kwargs):
                result = self.command(cmd, **kwargs)
                if "network" in cmd and "inspect" in cmd and mode == "unknown":
                    return json.dumps([{"Containers": {API: {}, DB: {}, "unknown": {}}}])
                return result
            def info(identifier):
                result = self.info(identifier)
                if identifier == DB and mode == "port":
                    result["HostConfig"]["PortBindings"] = {"5432/tcp": [{"HostPort": "5432"}]}
                if identifier == API and mode == "restart":
                    result["HostConfig"]["RestartPolicy"]["Name"] = "always"
                if identifier == DB and mode == "network":
                    result["NetworkSettings"]["Networks"]["unknown"] = {}
                return result
            with self.subTest(mode=mode), patch.object(release, "safe_run", side_effect=command), patch.object(self.remote, "inspect", side_effect=info):
                with self.assertRaises(RuntimeError):
                    self.remote.writer_inventory(state, evidence)

    def test_quiesce_persists_intent_stops_before_report_and_backup(self):
        state = self.quiesce()
        self.assertEqual(state["phase"], "quiesced")
        self.assertFalse(self.running)
        self.assertIn("quiescent.dump", state)
        with patch.object(release, "safe_run", side_effect=self.command):
            with self.assertRaises(RuntimeError):
                self.remote.migrate()  # fresh backup still needs actual restored clone validation

    def test_quiesce_other_db_client_fails_closed(self):
        state = self.state("clone_verified")
        self.clients = "1"
        with patch.object(release, "safe_run", side_effect=self.command), patch.object(self.remote, "operator", return_value={}):
            with self.assertRaisesRegex(RuntimeError, "clients"):
                self.remote.quiesce(self.evidence(state))
        self.assertEqual(self.remote.read()["phase"], "quiesce_pending")
        self.assertFalse(self.running)

    def test_migration_backup_hash_and_stopped_boundary_guards(self):
        state = self.quiesce()
        state["phase"] = "quiescent_verified"
        self.remote.save(state)
        (self.remote.record / "quiescent.dump").write_bytes(b"tampered")
        with patch.object(release, "safe_run", side_effect=self.command), patch.object(self.remote, "operator") as operator:
            with self.assertRaisesRegex(RuntimeError, "backup"):
                self.remote.migrate()
            operator.assert_not_called()

    def test_migration_failure_intent_resumable_without_old_restart(self):
        state = self.quiesce()
        state["phase"] = "quiescent_verified"
        self.remote.save(state)
        def failed(s, action):
            self.assertEqual(self.remote.read()["phase"], "migration_pending")
            raise RuntimeError("original apply failure")
        with patch.object(release, "safe_run", side_effect=self.command), patch.object(self.remote, "operator", side_effect=failed):
            with self.assertRaisesRegex(RuntimeError, "original apply failure"):
                self.remote.migrate()
        self.assertFalse(self.running)
        with patch.object(release, "safe_run", side_effect=self.command), patch.object(self.remote, "operator", return_value={"completed": True, "policy": "disabled"}):
            self.remote.migrate()
        self.assertEqual(self.remote.read()["phase"], "migrated")

    def test_activation_enables_while_old_stopped_before_candidate_start(self):
        state = self.quiesce()
        state["phase"] = "migrated"
        self.remote.save(state)
        def operator(s, action):
            if action == "enable":
                self.assertFalse(self.running)
                self.assertEqual(self.remote.read()["phase"], "activation_pending")
                self.assertFalse(self.candidate)
            return {"completed": True, "policy": "active", "enabled_at": "fixture-only"}
        with patch.object(release, "safe_run", side_effect=self.command), patch.object(self.remote, "operator", side_effect=operator), patch.object(release.shared, "wait_health"), patch.object(self.remote, "health"):
            self.remote.activate_backend()
            self.remote.activate_web()
        self.assertEqual(self.remote.read()["phase"], "live")
        self.assertTrue(self.running and self.candidate)

    def test_activation_failure_never_restores_old_image(self):
        state = self.quiesce()
        state["phase"] = "migrated"
        self.remote.save(state)
        with patch.object(release, "safe_run", side_effect=self.command), patch.object(self.remote, "operator", return_value={"completed": True, "policy": "active"}), patch.object(release.shared, "wait_health", side_effect=RuntimeError("original health failure")):
            with self.assertRaisesRegex(RuntimeError, "original health failure"):
                self.remote.activate_backend()
        self.assertEqual(self.remote.read()["phase"], "activation_pending")
        self.assertTrue(self.candidate)
        self.assertFalse(any("docker" == command[0] and "tag" in command
                             and command[command.index("tag") + 1].startswith("easyspeak-api:rollback")
                             for command in self.commands))

    def test_freeze_commits_without_switching_code_or_restoring_dump(self):
        state = self.quiesce()
        state["phase"] = "migration_pending"
        self.remote.save(state)
        def operator(s, action):
            self.assertEqual(action, "freeze")
            self.assertEqual(self.remote.read()["phase"], "freeze_pending")
            return {"freeze_committed": True, "policy": "frozen"}
        with patch.object(release, "safe_run", side_effect=self.command), patch.object(self.remote, "operator", side_effect=operator):
            self.remote.freeze()
        self.assertEqual(self.remote.read()["phase"], "frozen")
        self.assertFalse(self.running)
        self.assertEqual((self.root / "backend").resolve(), self.backend)
        with self.assertRaisesRegex(RuntimeError, "forbidden"):
            self.remote.rollback()
        with self.assertRaisesRegex(RuntimeError, "forbidden"):
            self.remote.restore_backend(state)

    def test_freeze_failure_not_reported_as_committed(self):
        state = self.quiesce()
        state["phase"] = "migrated"
        self.remote.save(state)
        with patch.object(release, "safe_run", side_effect=self.command), patch.object(self.remote, "operator", side_effect=RuntimeError("freeze failed")):
            with self.assertRaisesRegex(RuntimeError, "freeze failed"):
                self.remote.freeze()
        self.assertEqual(self.remote.read()["phase"], "freeze_pending")

    def test_private_configuration_never_in_argv_state_or_failed_command_errors(self):
        state = self.state("built")
        def run(command, **kwargs):
            if "--env-file" not in command:
                return self.command(command, **kwargs)
            private = Path(command[command.index("--env-file") + 1])
            self.assertEqual(private.stat().st_mode & 0o777, 0o600)
            contents = private.read_text()
            self.assertIn("private-fixture", contents)
            self.assertEqual(len(contents.splitlines()), 1)
            self.assertNotIn("PROVIDER", contents)
            self.assertNotIn("private-fixture", " ".join(command))
            raise RuntimeError("fixed safe fixture error")
        with patch.object(release, "safe_run", side_effect=run):
            with self.assertRaisesRegex(RuntimeError, "fixed safe fixture"):
                self.remote.operator(state, "report")
        self.assertEqual(list(self.remote.record.glob("operator-*.env")), [])
        self.assertNotIn("private-fixture", self.remote.state_file.read_text())
        with patch.object(release.subprocess, "run", return_value=subprocess.CompletedProcess([], 7, b"secret URL", b"secret SQL")):
            with self.assertRaisesRegex(RuntimeError, r"exit 7") as error:
                release.safe_run(["private"])
            self.assertNotIn("secret", str(error.exception))

    def test_private_configuration_success_cleanup_and_no_provider_env(self):
        state = self.state("built")
        def run(command, **kwargs):
            if "--env-file" not in command:
                return self.command(command, **kwargs)
            return '{"read_only":true}'
        with patch.object(release, "safe_run", side_effect=run):
            self.assertTrue(self.remote.operator(state, "report")["read_only"])
        self.assertEqual(list(self.remote.record.glob("operator-*.env")), [])

    def test_operator_rejects_url_newline_host_database_query_and_username(self):
        state = self.state("built")
        for url in ("postgresql://easyspeak@remote/easyspeak", "postgresql://easyspeak@db/production", "postgresql://easyspeak@db/easyspeak?x=y", "postgresql://easyspeak@db/easyspeak\nPROVIDER=bad", "postgresql://other@db/easyspeak"):
            info = self.info(API)
            info["Config"]["Env"] = ["DATABASE_URL=" + url]
            with self.subTest(url=url), patch.object(release, "safe_run", side_effect=self.command), patch.object(self.remote, "inspect", return_value=info):
                with self.assertRaises(RuntimeError):
                    self.remote.operator(state, "report")
        self.assertEqual(list(self.remote.record.glob("operator-*.env")), [])


if __name__ == "__main__":
    unittest.main()
