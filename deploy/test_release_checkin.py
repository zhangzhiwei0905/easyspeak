"""Offline scope contracts for the daily-learning-check-in release wrapper."""

from pathlib import Path
from unittest.mock import patch

import unittest

import release_checkin as release
import release_feedback as feedback


class CheckInReleaseTests(unittest.TestCase):
    def test_exact_scope_smoke_and_inherited_guards(self):
        self.assertEqual(release.PATCH_FILES, (
            "app/config.py",
            "app/main.py",
            "app/models/__init__.py",
            "app/models/checkin.py",
            "app/routers/admin.py",
            "app/routers/checkin.py",
            "app/routers/learn.py",
            "app/schemas/checkin.py",
            "app/schemas/learn.py",
            "app/utils/checkin.py",
            "app/utils/learning_progress.py",
            "app/utils/quota.py",
        ))
        self.assertIn("app/models/checkin.py", release.PATCH_FILES)
        self.assertIn("app/routers/checkin.py", release.PATCH_FILES)
        self.assertNotIn("app/routers/quota.py", release.PATCH_FILES)
        self.assertEqual(release.CheckInRelease.patch_files, release.PATCH_FILES)
        self.assertEqual(release.CheckInRelease.smoke_script, "checkin_release_smoke.py")
        self.assertIs(release.CheckInRelease.require_idle, feedback.ultimate.UltimateRelease.require_idle)
        self.assertIs(release.CheckInRelease.rollback, feedback.ultimate.UltimateRelease.rollback)

    def test_pack_delegates_exact_scope_and_restores_shared_scope(self):
        previous = feedback.PATCH_FILES

        def check_scope(repository, identifier, folder):
            self.assertEqual(feedback.PATCH_FILES, release.PATCH_FILES)
            self.assertEqual(repository, Path("/repository"))
            self.assertEqual(identifier, "20261126-120000")
            self.assertEqual(folder, Path("/upload"))

        with patch.object(feedback, "pack", side_effect=check_scope):
            release.pack(Path("/repository"), "20261126-120000", Path("/upload"))
        self.assertEqual(feedback.PATCH_FILES, previous)

    def test_pack_restores_shared_scope_on_failure(self):
        previous = feedback.PATCH_FILES
        with patch.object(feedback, "pack", side_effect=RuntimeError("pack failed")):
            with self.assertRaisesRegex(RuntimeError, "pack failed"):
                release.pack(Path("/repository"), "20261126-120000", Path("/upload"))
        self.assertEqual(feedback.PATCH_FILES, previous)


if __name__ == "__main__":
    unittest.main()
