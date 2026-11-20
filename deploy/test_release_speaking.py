"""Scope and inheritance guards for the category speaking-bank release wrapper."""

from pathlib import Path
import unittest
from unittest.mock import patch

import release_feedback as feedback
import release_speaking as release


class SpeakingReleaseTests(unittest.TestCase):
    def test_only_the_speaking_runtime_patch_and_version_can_ship(self):
        self.assertEqual(set(release.PATCH_FILES), {
            "app/categories.py",
            "app/config.py",
            "app/main.py",
            "app/models/__init__.py",
            "app/models/speaking.py",
            "app/routers/admin_speaking.py",
            "app/routers/daily.py",
            "app/routers/quiz.py",
            "app/routers/speaking.py",
            "app/schemas/admin_speaking.py",
            "app/schemas/speaking.py",
            "app/utils/speaking_evaluator.py",
            "app/utils/speaking_gen_jobs.py",
            "app/utils/speaking_question_bank.py",
            "app/utils/speaking_seed.py",
            "app/utils/speaking_text.py",
        })
        release_class = release.SpeakingRelease
        self.assertEqual(release_class.patch_files, release.PATCH_FILES)
        self.assertEqual(release_class.smoke_script, "speaking_release_smoke.py")
        self.assertTrue(Path(__file__).with_name(release_class.smoke_script).is_file())
        self.assertIs(release_class.require_idle, feedback.ultimate.UltimateRelease.require_idle)
        self.assertIs(release_class.rollback, feedback.ultimate.UltimateRelease.rollback)
        self.assertIs(release_class.prepare, feedback.FeedbackRelease.prepare)

    def test_pack_limits_scope_and_restores_previous_scope_on_error(self):
        previous = feedback.PATCH_FILES

        def test_pack(repository, identifier, folder):
            self.assertEqual(feedback.PATCH_FILES, release.PATCH_FILES)
            self.assertEqual((repository, identifier, folder), (
                Path("/repository"), "20261120-103703", Path("/upload"),
            ))
            raise RuntimeError("pack failed")

        with patch.object(feedback, "pack", side_effect=test_pack):
            with self.assertRaisesRegex(RuntimeError, "pack failed"):
                release.pack(Path("/repository"), "20261120-103703", Path("/upload"))
        self.assertEqual(feedback.PATCH_FILES, previous)


if __name__ == "__main__":
    unittest.main()
