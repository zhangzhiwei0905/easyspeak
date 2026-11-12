"""Offline feedback wrapper contracts; all Docker, health and lease I/O is mocked."""

from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import release_feedback as release


class FeedbackReleaseTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name).resolve()
        self.repository = self.base / "repository"
        self.root = self.base / "server"
        self.folder = self.base / "upload"
        self.identifier = "20261110-234040"
        for relative in release.PATCH_FILES:
            self.put(self.repository / "backend" / relative,
                     'APP_VERSION: str = "0.12.0"\n' if relative.endswith("config.py") else "# new feedback\n")
            self.put(self.root / "backend" / relative,
                     'APP_VERSION: str = "0.11.1"\n' if relative.endswith("config.py") else "# live quiz\n")
        for name in ("Dockerfile", "requirements.txt"):
            for parent in (self.repository, self.root):
                self.put(parent / "backend" / name, "unchanged\n")
        self.original_environment = "SECRET=fixture-only\nAPP_VERSION=0.11.1\nOTHER=unchanged\n"
        self.put(self.root / "backend/.env", self.original_environment)
        self.put(self.root / "backend/app/models/keep.py", "# live-only implementation\n")
        self.put(self.root / "backend/runtime-note.txt", "preserve all other runtime files\n")
        self.previous_web = self.root / "releases/web-previous"
        self.put(self.previous_web / "index.html", '<script src="/assets/old.js"></script>')
        self.put(self.previous_web / "assets/old.js", "old cached client")
        self.put(self.previous_web / "sw.js", "old service worker")
        (self.root / "web").symlink_to(self.previous_web)
        self.dist = self.repository / "web/dist"
        self.put(self.dist / "index.html", '<script src="/assets/new.js"></script>')
        self.put(self.dist / "assets/new.js", "new client")
        self.put(self.dist / "sw.js", "new service worker")
        self.put(self.dist / "sfx/completion.mp3", "fixture asset bytes")
        with redirect_stdout(StringIO()):
            release.pack(self.repository, self.identifier, self.folder)
        self.manifest = json.loads((self.folder / "manifest.json").read_text())
        self.remote = release.FeedbackRelease(self.root, self.identifier, self.folder)

    @staticmethod
    def put(path, content):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)

    def save_manifest(self):
        (self.folder / "manifest.json").write_text(json.dumps(self.manifest))

    @staticmethod
    def docker(command, **kwargs):
        if "pg_dump" in command:
            kwargs["stdout"].write(b"isolated backup fixture")

    def prepare(self):
        with patch.object(release.shared, "output", side_effect=["api", "db", "old-image"]), \
                patch.object(release.shared, "run", side_effect=self.docker), redirect_stdout(StringIO()):
            self.remote.prepare()
        return self.remote.read()

    def smoke_passed(self):
        state = self.prepare()
        state["phase"] = "smoke_passed"
        self.remote.save(state)
        return state

    def test_pack_exact_scope_version_static_and_archive_hashes(self):
        self.assertEqual(release.PATCH_FILES, ("app/config.py", "app/routers/quiz.py", "app/schemas/quiz.py"))
        self.assertEqual(set(self.manifest["backend_patch"]), set(release.PATCH_FILES))
        self.assertEqual(self.manifest["version"], "0.12.0")
        self.assertEqual(set(self.manifest["files"]), {"index.html", "assets/new.js", "sw.js", "sfx/completion.mp3"})
        for name in release.ARCHIVES:
            self.assertEqual(self.manifest["archives"][name], release.shared.digest(self.folder / name))
        release.validate_archive(self.folder / "backend-patch.tar.gz", self.manifest["backend_patch"])
        release.validate_archive(self.folder / "web.tar.gz", self.manifest["files"])
        with self.assertRaisesRegex(RuntimeError, "already exist"):
            release.pack(self.repository, self.identifier, self.folder)

    def test_pack_restores_shared_patch_scope_on_failure(self):
        previous = release.shared.PATCH_FILES
        with patch.object(release.shared, "pack", side_effect=RuntimeError("pack failed")):
            with self.assertRaisesRegex(RuntimeError, "pack failed"):
                release.pack(self.repository, self.identifier, self.base / "failed-upload")
        self.assertEqual(release.shared.PATCH_FILES, previous)

    def test_pack_rejects_environment_or_symlink_static_files(self):
        for name in (".env", "linked.js"):
            with self.subTest(name=name):
                path = self.dist / name
                if name == ".env":
                    path.write_text("fake fixture, never publish")
                else:
                    path.symlink_to(self.dist / "assets/new.js")
                with self.assertRaisesRegex(RuntimeError, "Unsafe static"):
                    release.pack(self.repository, self.identifier, self.base / name)
                path.unlink()

    def test_prepare_preserves_live_runtime_and_environment_except_version(self):
        before = release.runtime_hashes(self.root / "backend")
        state = self.prepare()
        staged = Path(state["staged_backend"])
        self.assertEqual(release.runtime_hashes(self.root / "backend"), before)
        self.assertEqual((staged / ".env").read_text(), self.original_environment.replace("0.11.1", "0.12.0"))
        self.assertEqual((staged / ".env").stat().st_mode & 0o777, 0o600)
        for name in ("app/models/keep.py", "runtime-note.txt", "Dockerfile", "requirements.txt"):
            self.assertEqual((staged / name).read_bytes(), (self.root / "backend" / name).read_bytes())
        self.assertEqual(state["expected_version"], "0.12.0")
        self.assertEqual(set(state["runtime_changed_files"]), set(release.PATCH_FILES))
        self.assertEqual(state["prepared_backend"], str(self.root / "backend"))
        self.assertNotIn("fixture-only", self.remote.state_file.read_text())
        self.assertTrue((Path(state["staged_web"]) / "assets/old.js").is_file())
        release.verify(Path(state["staged_web"]), self.manifest)

    def test_prepare_rejects_scope_version_identity_and_missing_archive_digests(self):
        changes = [
            ("backend_patch", {**self.manifest["backend_patch"], "app/unrelated.py": "bad"}, "patch scope"),
            ("version", "invalid", "Missing release version"),
            ("version", "0.12.1", "config version mismatch"),
            ("release", "other", "manifest mismatch"),
            ("archives", {}, "archive digests"),
        ]
        original = self.manifest.copy()
        for key, value, error in changes:
            with self.subTest(key=key, value=value):
                self.manifest = {**original, key: value}
                self.save_manifest()
                with patch.object(release.shared.RemoteRelease, "prepare") as prepare:
                    with self.assertRaisesRegex(RuntimeError, error):
                        self.remote.prepare()
                    prepare.assert_not_called()

    def test_prepare_uses_release_specific_patch_scope(self):
        self.remote.patch_files = ("app/config.py", "app/routers/other.py")
        with patch.object(release.shared.RemoteRelease, "prepare") as prepare:
            with self.assertRaisesRegex(RuntimeError, "Unexpected backend patch scope"):
                self.remote.prepare()
            prepare.assert_not_called()

    def test_prepare_rejects_corrupt_archive_before_staging(self):
        with (self.folder / "web.tar.gz").open("ab") as handle:
            handle.write(b"corrupt upload")
        with self.assertRaisesRegex(RuntimeError, "Upload archive checksum mismatch"):
            self.remote.prepare()
        self.assertFalse(self.remote.record.exists())

    def test_prepare_rejects_unlisted_and_duplicate_archive_entries(self):
        for names in (("app/config.py", "app/routers/quiz.py", "app/schemas/quiz.py", "app/extra.py"),
                      ("app/config.py", "app/routers/quiz.py", "app/schemas/quiz.py", "app/config.py")):
            with self.subTest(names=names):
                archive = self.folder / "backend-patch.tar.gz"
                with tarfile.open(archive, "w:gz") as bundle:
                    for name in names:
                        source = self.repository / "backend" / (name if name in release.PATCH_FILES else "app/config.py")
                        bundle.add(source, arcname=name, recursive=False)
                self.manifest["archives"][archive.name] = release.shared.digest(archive)
                self.save_manifest()
                with self.assertRaisesRegex(RuntimeError, "Unexpected archive scope"):
                    self.remote.prepare()
                self.assertFalse(self.remote.record.exists())

    def test_archive_rejects_symlinks_and_traversal(self):
        source = self.base / "file.py"
        source.write_text("fixture")
        for name, symlink in (("../file.py", False), ("file.py", True)):
            with self.subTest(name=name):
                archive = self.base / "unsafe.tar.gz"
                with tarfile.open(archive, "w:gz") as bundle:
                    if symlink:
                        item = tarfile.TarInfo(name)
                        item.type = tarfile.SYMTYPE
                        item.linkname = "elsewhere"
                        bundle.addfile(item)
                    else:
                        bundle.add(source, arcname=name)
                with self.assertRaisesRegex(RuntimeError, "Unsafe archive entry"):
                    release.validate_archive(archive, {name: release.shared.digest(source)})

    def test_prepare_rejects_static_hash_mismatch(self):
        self.manifest["files"]["sfx/completion.mp3"] = "wrong digest"
        self.save_manifest()
        with self.assertRaisesRegex(RuntimeError, "Archive file checksum mismatch: sfx/completion.mp3"):
            self.remote.prepare()
        self.assertFalse(self.remote.record.exists())

    def test_prepare_verifies_static_entry_resources(self):
        self.put(self.dist / "index.html", '<script src="/assets/missing.js"></script>')
        for name in (*release.ARCHIVES, "manifest.json"):
            (self.folder / name).unlink()
        # Shared pack permits the bad fixture; our full manifest verifier rejects it.
        with redirect_stdout(StringIO()), self.assertRaisesRegex(RuntimeError, "Missing entry resource"):
            release.pack(self.repository, self.identifier, self.folder)

    def test_runtime_audit_rejects_unapproved_changes(self):
        original_extract = release.shared.extract

        def extract(archive, destination):
            original_extract(archive, destination)
            if archive.name == "backend-patch.tar.gz":
                (destination / "runtime-note.txt").write_text("unexpected change")

        with patch.object(release.shared, "extract", side_effect=extract):
            with self.assertRaisesRegex(RuntimeError, "Unexpected staged runtime differences"):
                self.prepare()
        self.assertNotIn("expected_version", self.remote.read())

    def test_runtime_audit_allows_only_declared_additive_backend_files(self):
        (self.root / "backend/app/schemas/quiz.py").unlink()
        state = self.prepare()
        self.assertIn("app/schemas/quiz.py", state["runtime_changed_files"])
        self.assertTrue((Path(state["staged_backend"]) / "app/schemas/quiz.py").is_file())

    def test_environment_tampering_before_version_update_is_rejected(self):
        original_extract = release.shared.extract

        def extract(archive, destination):
            original_extract(archive, destination)
            if archive.name == "backend-patch.tar.gz":
                (destination / ".env").write_text("SECRET=changed\n")

        with patch.object(release.shared, "extract", side_effect=extract):
            with self.assertRaisesRegex(RuntimeError, "environment changed"):
                self.prepare()

    def test_environment_byte_normalization_is_rejected(self):
        original = b"SECRET=fixture-only\r\nAPP_VERSION=0.11.1\r\nOTHER=unchanged\r\n"
        (self.root / "backend/.env").write_bytes(original)
        with self.assertRaisesRegex(RuntimeError, "changed beyond APP_VERSION"):
            self.prepare()
        self.assertEqual((self.root / "backend/.env").read_bytes(), original)
        self.assertNotIn("expected_version", self.remote.read())

    def test_environment_without_version_keeps_other_bytes(self):
        original = b"SECRET=fixture-only\nOTHER=unchanged"
        (self.root / "backend/.env").write_bytes(original)
        state = self.prepare()
        self.assertEqual((Path(state["staged_backend"]) / ".env").read_bytes(), original + b"\nAPP_VERSION=0.12.0\n")

    def test_isolated_smoke_command_and_failure_phase(self):
        state = self.prepare()
        state["phase"] = "built"
        self.remote.save(state)
        self.put(self.folder / "feedback_release_smoke.py", "# isolated smoke fixture")
        with patch.object(release.shared, "run", side_effect=RuntimeError("smoke failed")):
            with self.assertRaisesRegex(RuntimeError, "smoke failed"):
                self.remote.smoke()
        self.assertEqual(self.remote.read()["phase"], "built")
        with patch.object(release.shared, "run") as run:
            self.remote.smoke()
        self.assertEqual(run.call_args.args[0], [
            "docker", "run", "--rm", "-i", "--network", "none", "-e", "DATABASE_URL=sqlite://",
            "-e", "DEBUG=false", "--entrypoint", "python", state["new_image"], "-",
        ])
        self.assertIn("stdin", run.call_args.kwargs)
        self.assertEqual(self.remote.read()["phase"], "smoke_passed")
        with self.assertRaisesRegex(RuntimeError, "must be built"):
            self.remote.smoke()

    def test_isolated_smoke_uses_release_specific_script(self):
        state = self.prepare()
        state["phase"] = "built"
        self.remote.save(state)
        self.remote.smoke_script = "custom_release_smoke.py"
        self.put(self.folder / self.remote.smoke_script, "# custom isolated smoke fixture")
        with patch.object(release.shared, "run") as run:
            self.remote.smoke()
        self.assertEqual(run.call_args.kwargs["stdin"].name, str(self.folder / self.remote.smoke_script))

    def test_activation_rejects_phase_version_and_current_or_staged_paths(self):
        state = self.smoke_passed()
        changes = [("phase", "built", "Expected release phase"),
                   ("expected_version", "0.11.1", "identity/version"),
                   ("staged_backend", str(self.root / "wrong"), "staged release path"),
                   ("prepared_backend", str(self.root / "other"), "Backend changed")]
        for key, value, error in changes:
            with self.subTest(key=key):
                self.remote.save({**state, key: value})
                with patch.object(release.ultimate.UltimateRelease, "activate_backend") as activate:
                    with self.assertRaisesRegex(RuntimeError, error):
                        self.remote.activate_backend()
                    activate.assert_not_called()

    def test_inherited_idle_guard_prevents_restart(self):
        self.smoke_passed()
        self.assertIs(release.FeedbackRelease.require_idle, release.ultimate.UltimateRelease.require_idle)
        with patch.object(release.shared, "output", side_effect=["db", "0|1"]), \
                patch.object(release.shared, "run") as run:
            with self.assertRaisesRegex(RuntimeError, "Active conversation"):
                self.remote.activate_backend()
            run.assert_not_called()

    def test_inherited_wrong_version_restores_previous_backend(self):
        state = self.smoke_passed()
        with patch.object(self.remote, "require_idle"), \
                patch.object(release.shared, "output", side_effect=["api", "old-image"]), \
                patch.object(release.shared, "run"), patch.object(release.shared, "wait_health"), \
                patch.object(release.ultimate.urllib.request, "urlopen") as urlopen, redirect_stdout(StringIO()):
            urlopen.return_value.__enter__.return_value.read.return_value = b'{"version":"0.11.1"}'
            with self.assertRaisesRegex(RuntimeError, "version mismatch"):
                self.remote.activate_backend()
        self.assertEqual(self.remote.read()["phase"], "activation_failed")
        self.assertEqual((self.root / "backend").resolve(), Path(state["previous_backend"]))
        self.assertEqual((self.root / "backend/.env").read_text(), self.original_environment)
        self.assertEqual((self.root / "web").resolve(), self.previous_web)

    def test_web_activation_requires_current_backend_and_full_static_hashes(self):
        state = self.smoke_passed()
        state["phase"] = "backend_live"
        self.remote.save(state)
        with self.assertRaisesRegex(RuntimeError, "Backend changed"):
            self.remote.activate_web()
        (self.root / "backend").rename(state["previous_backend"])
        (self.root / "backend").symlink_to(state["staged_backend"])
        (Path(state["staged_web"]) / "sfx/completion.mp3").write_text("corrupt")
        with self.assertRaisesRegex(RuntimeError, "Static checksum mismatch"):
            self.remote.activate_web()
        self.assertEqual((self.root / "web").resolve(), self.previous_web)

    def test_successful_activation_and_inherited_rollback_retain_both_asset_sets(self):
        state = self.smoke_passed()
        with patch.object(self.remote, "require_idle"), \
                patch.object(release.shared, "output", side_effect=["api", "old-image"]), \
                patch.object(release.shared, "run"), patch.object(release.shared, "wait_health"), \
                patch.object(release.ultimate.urllib.request, "urlopen") as urlopen, redirect_stdout(StringIO()):
            urlopen.return_value.__enter__.return_value.read.return_value = b'{"version":"0.12.0"}'
            self.remote.activate_backend()
            self.assertEqual(self.remote.read()["phase"], "backend_live")
            self.remote.activate_web()
            self.assertEqual(self.remote.read()["phase"], "live")
            self.assertEqual((self.root / "web").resolve(), Path(state["staged_web"]))
            self.remote.rollback()
        restored = self.remote.read()
        self.assertEqual(restored["phase"], "rolled_back")
        self.assertEqual((self.root / "backend/.env").read_text(), self.original_environment)
        self.assertEqual((self.root / "web/index.html").read_text(), (self.previous_web / "index.html").read_text())
        for asset in ("assets/old.js", "assets/new.js", "sfx/completion.mp3"):
            self.assertTrue((self.root / "web" / asset).is_file())

    def test_inherited_stale_rollback_rejected(self):
        state = self.smoke_passed()
        state["phase"] = "live"
        self.remote.save(state)
        self.assertIs(release.FeedbackRelease.rollback, release.ultimate.UltimateRelease.rollback)
        with patch.object(release.shared.RemoteRelease, "rollback") as rollback:
            with self.assertRaisesRegex(RuntimeError, "Backend changed after this release"):
                self.remote.rollback()
            rollback.assert_not_called()


if __name__ == "__main__":
    unittest.main()
