"""Narrow ultimate release contract; no server, credentials or production writes."""

from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import release_ultimate as release


class UltimateReleaseTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.folder = self.root / "upload"
        self.staged = self.root / "staged"
        self.staged.mkdir()
        self.environment = self.staged / ".env"
        self.environment.write_text("SECRET=preserved\nAPP_VERSION=0.10.1\nOTHER=unchanged\n")
        self.manifest = {"backend_patch": dict.fromkeys(release.PATCH_FILES, "digest"), "version": "0.11.0"}
        self.folder.mkdir()
        (self.folder / "manifest.json").write_text(json.dumps(self.manifest))
        self.remote = release.UltimateRelease(self.root, "20261110-190000", self.folder)
        self.state = {"staged_backend": str(self.staged), "staged_web": str(self.root / "web"), "phase": "prepared"}

    def prepare(self):
        with patch.object(release.shared.RemoteRelease, "prepare"), \
                patch.object(self.remote, "read", return_value=self.state), \
                patch.object(self.remote, "save") as save, patch.object(release, "verify"):
            self.remote.prepare()
        return save

    def test_prepare_preserves_environment_except_version(self):
        save = self.prepare()
        self.assertEqual(self.environment.read_text(), "SECRET=preserved\nAPP_VERSION=0.11.0\nOTHER=unchanged\n")
        self.assertEqual(self.environment.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.state["expected_version"], "0.11.0")
        save.assert_called_once()

    def test_version_addition_and_validation(self):
        self.environment.write_text("SECRET=preserved")
        release.set_version(self.environment, "0.11.0")
        self.assertEqual(self.environment.read_text(), "SECRET=preserved\nAPP_VERSION=0.11.0\n")
        with self.assertRaises(ValueError):
            release.set_version(self.environment, "0.11.0\nOTHER=bad")

    def test_prepare_rejects_unrelated_patch_before_staging(self):
        self.manifest["backend_patch"]["app/routers/quiz.py"] = "bad"
        (self.folder / "manifest.json").write_text(json.dumps(self.manifest))
        with patch.object(release.shared.RemoteRelease, "prepare") as prepare:
            with self.assertRaisesRegex(RuntimeError, "Unexpected backend patch scope"):
                self.remote.prepare()
            prepare.assert_not_called()

    def test_pack_contains_only_two_backend_files_and_complete_static_hashes(self):
        repository = self.root / "repository"
        for relative in release.PATCH_FILES:
            path = repository / "backend" / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('APP_VERSION: str = "0.11.0"' if relative.endswith("config.py") else "# awards")
        for name in ("Dockerfile", "requirements.txt"):
            (repository / "backend" / name).write_text("unchanged")
        web = repository / "web/dist"
        web.mkdir(parents=True)
        (web / "index.html").write_text("index")
        (web / "badge.svg").write_text("art")
        previous = release.shared.PATCH_FILES
        with redirect_stdout(StringIO()):
            release.pack(repository, "20261110-190000", self.folder)
        manifest = json.loads((self.folder / "manifest.json").read_text())
        self.assertEqual(set(manifest["backend_patch"]), set(release.PATCH_FILES))
        self.assertEqual(set(manifest["files"]), {"index.html", "badge.svg"})
        self.assertEqual(manifest["version"], "0.11.0")
        self.assertEqual(release.shared.PATCH_FILES, previous)

    def test_active_admission_or_transport_blocks_restart(self):
        for counts in ("1|0", "0|1", "malformed"):
            with self.subTest(counts=counts), patch.object(release.shared, "output", side_effect=["db", counts]):
                with self.assertRaisesRegex(RuntimeError, "Active conversation"):
                    self.remote.require_idle()
        with patch.object(release.shared, "output", side_effect=["db", "0|0"]):
            self.remote.require_idle()

    def test_activation_checks_idle_before_restart(self):
        with patch.object(self.remote, "require_idle", side_effect=RuntimeError("busy")), \
                patch.object(release.shared.RemoteRelease, "activate_backend") as activate:
            with self.assertRaisesRegex(RuntimeError, "busy"):
                self.remote.activate_backend()
            activate.assert_not_called()

    def test_wrong_health_version_restores_previous_backend(self):
        self.state["expected_version"] = "0.11.0"
        with patch.object(self.remote, "require_idle"), \
                patch.object(release.shared.RemoteRelease, "activate_backend"), \
                patch.object(self.remote, "read", return_value=self.state), \
                patch.object(self.remote, "save"), \
                patch.object(self.remote, "restore_backend") as restore, \
                patch.object(release.urllib.request, "urlopen") as urlopen:
            urlopen.return_value.__enter__.return_value.read.return_value = b'{"version":"0.10.1"}'
            with self.assertRaisesRegex(RuntimeError, "version mismatch"):
                self.remote.activate_backend()
            restore.assert_called_once_with(self.state)
            self.assertEqual(self.state["phase"], "activation_failed")

    def test_stale_rollback_is_rejected(self):
        self.state["phase"] = "live"
        with patch.object(self.remote, "read", return_value=self.state), \
                patch.object(release.shared.RemoteRelease, "rollback") as rollback:
            with self.assertRaisesRegex(RuntimeError, "Backend changed"):
                self.remote.rollback()
            rollback.assert_not_called()


if __name__ == "__main__":
    unittest.main()
