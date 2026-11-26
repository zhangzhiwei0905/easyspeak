"""Offline scope contracts for the config-only web progress release."""

from pathlib import Path
from unittest.mock import patch

import unittest

import release_feedback as feedback
import release_web_progress as release


class WebProgressReleaseTests(unittest.TestCase):
    def test_exact_scope_and_inherited_guards(self):
        self.assertEqual(release.PATCH_FILES, ("app/config.py",))
        self.assertEqual(release.WebProgressRelease.patch_files, release.PATCH_FILES)
        self.assertEqual(release.WebProgressRelease.smoke_script, "checkin_release_smoke.py")
        self.assertIs(release.WebProgressRelease.require_idle, feedback.ultimate.UltimateRelease.require_idle)
        self.assertIs(release.WebProgressRelease.rollback, feedback.ultimate.UltimateRelease.rollback)

    def test_pack_delegates_config_scope_and_restores_shared_scope(self):
        previous = feedback.PATCH_FILES

        def check_scope(repository, identifier, folder):
            self.assertEqual(feedback.PATCH_FILES, release.PATCH_FILES)
            self.assertEqual(repository, Path("/repository"))
            self.assertEqual(identifier, "20261126-163500")
            self.assertEqual(folder, Path("/upload"))

        with patch.object(feedback, "pack", side_effect=check_scope):
            release.pack(Path("/repository"), "20261126-163500", Path("/upload"))
        self.assertEqual(feedback.PATCH_FILES, previous)

    def test_pack_restores_shared_scope_on_failure(self):
        previous = feedback.PATCH_FILES
        with patch.object(feedback, "pack", side_effect=RuntimeError("pack failed")):
            with self.assertRaisesRegex(RuntimeError, "pack failed"):
                release.pack(Path("/repository"), "20261126-163500", Path("/upload"))
        self.assertEqual(feedback.PATCH_FILES, previous)


if __name__ == "__main__":
    unittest.main()
