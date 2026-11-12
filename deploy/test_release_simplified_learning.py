"""Offline scope contracts for the simplified-learning release wrapper."""

from pathlib import Path
import unittest
from unittest.mock import patch

import release_feedback as feedback
import release_simplified_learning as release


class SimplifiedLearningReleaseTests(unittest.TestCase):
    def test_exact_scope_smoke_and_inherited_guards(self):
        self.assertEqual(release.PATCH_FILES, (
            "app/config.py", "app/routers/review.py", "app/schemas/user.py",
        ))
        self.assertNotIn("app/routers/learn.py", release.PATCH_FILES)
        self.assertEqual(release.SimplifiedLearningRelease.patch_files, release.PATCH_FILES)
        self.assertEqual(
            release.SimplifiedLearningRelease.smoke_script,
            "simplified_learning_release_smoke.py",
        )
        self.assertIs(
            release.SimplifiedLearningRelease.require_idle,
            feedback.ultimate.UltimateRelease.require_idle,
        )
        self.assertIs(
            release.SimplifiedLearningRelease.rollback,
            feedback.ultimate.UltimateRelease.rollback,
        )

    def test_pack_delegates_exact_scope_and_restores_shared_scope(self):
        previous = feedback.PATCH_FILES

        def check_scope(repository, identifier, folder):
            self.assertEqual(feedback.PATCH_FILES, release.PATCH_FILES)
            self.assertEqual(repository, Path("/repository"))
            self.assertEqual(identifier, "20261112-110500")
            self.assertEqual(folder, Path("/upload"))

        with patch.object(feedback, "pack", side_effect=check_scope):
            release.pack(Path("/repository"), "20261112-110500", Path("/upload"))
        self.assertEqual(feedback.PATCH_FILES, previous)

    def test_pack_restores_shared_scope_on_failure(self):
        previous = feedback.PATCH_FILES
        with patch.object(feedback, "pack", side_effect=RuntimeError("pack failed")):
            with self.assertRaisesRegex(RuntimeError, "pack failed"):
                release.pack(Path("/repository"), "20261112-110500", Path("/upload"))
        self.assertEqual(feedback.PATCH_FILES, previous)


if __name__ == "__main__":
    unittest.main()
