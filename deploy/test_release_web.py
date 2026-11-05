"""Isolated static-release safety checks; never connects to a real server."""

import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from release_web import Release, digest, pack


class StaticReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.folder = Path(self.temporary.name).resolve()
        self.root = self.folder / "server"
        self.previous = self.root / "releases/web-previous"
        self.previous.mkdir(parents=True)
        (self.previous / "assets").mkdir()
        (self.previous / "index.html").write_text('<script src="/assets/old.js"></script>')
        (self.previous / "assets/old.js").write_text("old")
        (self.previous / "sw.js").write_text("old-sw")
        (self.root / "web").symlink_to("releases/web-previous")
        self.dist = self.folder / "dist"
        (self.dist / "assets").mkdir(parents=True)
        (self.dist / "index.html").write_text('<script src="/assets/new.js"></script>')
        (self.dist / "assets/new.js").write_text("new")
        (self.dist / "sw.js").write_text("new-sw")
        self.upload = self.folder / "upload"
        self.release = Release(self.root, self.upload, "20261105-120000")
        with contextlib.redirect_stdout(io.StringIO()):
            pack(self.dist, self.upload, self.release.release)

    def prepare(self):
        with contextlib.redirect_stdout(io.StringIO()):
            self.release.prepare()

    def test_prepare_keeps_old_assets_and_does_not_activate(self):
        self.prepare()
        self.assertEqual((self.root / "web").resolve(), self.previous)
        self.assertEqual((self.release.staged / "assets/old.js").read_text(), "old")
        self.assertEqual((self.release.staged / "sw.js").read_text(), "new-sw")
        self.assertEqual((self.release.rollback_web / "sw.js").read_text(), "old-sw")
        self.assertTrue((self.release.rollback_web / "assets/new.js").exists())

    def test_atomic_activation_and_rollback_preserve_both_resource_generations(self):
        self.prepare()
        with patch("release_web.health"), contextlib.redirect_stdout(io.StringIO()):
            self.release.activate()
            self.assertEqual((self.root / "web").resolve(), self.release.staged)
            self.release.rollback()
        self.assertEqual((self.root / "web").resolve(), self.release.rollback_web)
        self.assertEqual(digest(self.root / "web/index.html"), digest(self.previous / "index.html"))
        self.assertTrue((self.root / "web/assets/new.js").is_file())
        self.assertTrue((self.root / "web/assets/old.js").is_file())

    def test_refuses_changed_live_files(self):
        self.prepare()
        (self.previous / "index.html").write_text("other release")
        with self.assertRaisesRegex(RuntimeError, "Live files changed"):
            self.release.activate()

    def test_refuses_corrupted_upload(self):
        (self.upload / "web.tar.gz").write_bytes(b"corrupted")
        with self.assertRaisesRegex(RuntimeError, "archive checksum"):
            self.release.prepare()

    def test_refuses_modified_staging_and_duplicate_release(self):
        self.prepare()
        with self.assertRaisesRegex(RuntimeError, "already exist"):
            self.release.prepare()
        (self.release.staged / "assets/new.js").write_text("tampered")
        with self.assertRaisesRegex(RuntimeError, "checksum mismatch"):
            self.release.activate()
        self.assertEqual(json.loads(self.release.state_path.read_text())["phase"], "prepared")


if __name__ == "__main__":
    unittest.main()
