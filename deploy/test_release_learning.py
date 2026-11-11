"""Local release safety checks; no Docker/server access."""
import ast
import inspect
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import release_learning as learning


class LearningReleaseTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.release = learning.LearningRelease(self.root, "20261106-103303", self.root)

    def test_manifest_is_narrow_and_contains_publication_models_and_version(self):
        self.assertEqual(len(learning.PATCH_FILES), len(set(learning.PATCH_FILES)))
        for path in ("app/config.py", "app/utils/publication.py", "app/models/content_revision.py"):
            self.assertIn(path, learning.PATCH_FILES)
        self.assertNotIn(".env", learning.PATCH_FILES)
        self.assertNotIn("requirements.txt", learning.PATCH_FILES)

    def test_activation_requires_postgres_and_rollback_smoke(self):
        with patch.object(self.release, "read", return_value={"phase": "built"}):
            with self.assertRaisesRegex(RuntimeError, "PostgreSQL"):
                self.release.activate_backend()

    def test_cannot_refresh_artifacts_after_activation(self):
        with patch.object(self.release, "read", return_value={"phase": "live"}):
            with self.assertRaisesRegex(RuntimeError, "after activation"):
                self.release.refresh()

    def test_restore_uses_guarded_image_and_does_not_restore_database(self):
        state = {
            "compatibility_verified": True,
            "compatibility_backend": str(self.root / "safe-backend"),
            "compatibility_image": "safe-image",
            "rollback_image": "unguarded-old-image",
        }
        with patch.object(learning.shared, "atomic_link") as link, \
                patch.object(learning.shared, "run") as run, \
                patch.object(learning.shared, "wait_health"):
            self.release.restore_backend(state)
        link.assert_called_once()
        self.assertEqual(run.call_args_list[0].args[0], ["docker", "tag", "safe-image", "easyspeak-api:latest"])
        self.assertFalse(any("pg_restore" in call.args[0] for call in run.call_args_list))

    def test_restore_refuses_unverified_guard(self):
        with self.assertRaisesRegex(RuntimeError, "rollback"):
            self.release.restore_backend({"compatibility_verified": False})

    def test_smoke_waits_for_the_actual_target_database(self):
        source = inspect.getsource(learning.LearningRelease.smoke)
        self.assertIn('"psql", "-U", "easyspeak", "-d", "easyspeak"', source)
        self.assertIn('"-At", "-c", "SELECT 1"', source)
        self.assertNotIn('"pg_isready"', source)

    def test_smoke_allows_public_pool_distractors_without_leaking_forbidden_words(self):
        source = Path(__file__).with_name("learning_release_smoke.py").read_text()
        forbidden = next(
            ast.literal_eval(node.value)
            for node in ast.walk(ast.parse(source))
            if isinstance(node, ast.Assign)
            and any(isinstance(target, ast.Name) and target.id == "forbidden_words" for target in node.targets)
        )
        self.assertEqual(forbidden, {"unreleasedword", "futureword", "release-secret-word"})
        self.assertIn('question["tts_text"] in allowed_words', source)
        self.assertIn('option["text"] == question["tts_text"]', source)
        self.assertIn('option["text"] not in forbidden_words', source)
        self.assertNotIn('option["text"] in allowed_words for question', source)
        self.assertIn('return_value=["unreleasedword", "futureword", "outsideword"]', source)

    def test_rollback_rejects_another_live_release(self):
        other = self.root / "other"
        other.mkdir()
        (self.root / "backend").symlink_to(other)
        with patch.object(self.release, "read", return_value={
            "phase": "live", "staged_backend": str(self.root / "new"),
        }):
            with self.assertRaisesRegex(RuntimeError, "no longer"):
                self.release.rollback()


if __name__ == "__main__":
    unittest.main()
