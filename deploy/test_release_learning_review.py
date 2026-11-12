"""Offline scope contracts for the learning/review release wrapper."""

from pathlib import Path
import unittest
from unittest.mock import patch

import release_feedback as feedback
import release_learning_review as release


class LearningReviewReleaseTests(unittest.TestCase):
    def test_exact_scope_smoke_and_inherited_guards(self):
        self.assertEqual(release.PATCH_FILES, (
            "app/config.py", "app/routers/daily.py", "app/routers/learn.py",
            "app/routers/quiz.py", "app/routers/review.py", "app/schemas/learn.py",
            "app/utils/learning_progress.py", "app/utils/memory.py",
            "app/utils/memory_activity.py", "app/utils/memory_projection.py",
        ))
        self.assertEqual(release.LearningReviewRelease.patch_files, release.PATCH_FILES)
        self.assertEqual(release.LearningReviewRelease.smoke_script, "learning_review_release_smoke.py")
        self.assertIs(release.LearningReviewRelease.require_idle, feedback.ultimate.UltimateRelease.require_idle)
        self.assertIs(release.LearningReviewRelease.rollback, feedback.ultimate.UltimateRelease.rollback)

    def test_pack_delegates_exact_scope_and_restores_shared_scope(self):
        previous = feedback.PATCH_FILES

        def check_scope(repository, identifier, folder):
            self.assertEqual(feedback.PATCH_FILES, release.PATCH_FILES)
            self.assertEqual(repository, Path("/repository"))
            self.assertEqual(identifier, "20261112-161229")
            self.assertEqual(folder, Path("/upload"))

        with patch.object(feedback, "pack", side_effect=check_scope):
            release.pack(Path("/repository"), "20261112-161229", Path("/upload"))
        self.assertEqual(feedback.PATCH_FILES, previous)

    def test_pack_restores_shared_scope_on_failure(self):
        previous = feedback.PATCH_FILES
        with patch.object(feedback, "pack", side_effect=RuntimeError("pack failed")):
            with self.assertRaisesRegex(RuntimeError, "pack failed"):
                release.pack(Path("/repository"), "20261112-161229", Path("/upload"))
        self.assertEqual(feedback.PATCH_FILES, previous)


if __name__ == "__main__":
    unittest.main()
