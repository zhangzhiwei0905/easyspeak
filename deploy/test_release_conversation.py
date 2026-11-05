"""Voice release scope and isolated smoke tests; never contacts a server."""
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

import release_conversation as voice


class VoiceReleaseTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.previous = self.root / "releases/previous"
        self.staged = self.root / "releases/staged"
        for folder in (self.previous, self.staged):
            (folder / "app/routers").mkdir(parents=True)
            (folder / "app/config.py").write_text("old")
            (folder / "app/main.py").write_text("old")
        for relative in voice.shared.PATCH_FILES:
            (self.staged / relative).write_text("new")
        self.state = {
            "previous_backend": str(self.previous),
            "staged_backend": str(self.staged),
            "phase": "built",
            "new_image": "test-image",
        }
        self.release = voice.VoiceRelease(self.root, "20261105-120000", self.root)

    def prepare(self):
        with patch.object(voice.shared.RemoteRelease, "prepare"), \
                patch.object(self.release, "read", return_value=self.state), \
                patch.object(self.release, "save") as save:
            self.release.prepare()
        return save

    def test_prepare_records_exact_three_file_scope(self):
        save = self.prepare()
        self.assertEqual(set(self.state["changed_backend_files"]), set(voice.shared.PATCH_FILES))
        self.assertEqual(self.state["new_image"], "easyspeak-api:conversation-20261105-120000")
        save.assert_called_once()

    def test_prepare_rejects_unrelated_change(self):
        (self.staged / "app/routers/quiz.py").write_text("unrelated")
        with self.assertRaisesRegex(RuntimeError, "Unexpected backend patch scope"):
            self.prepare()

    def test_prepare_rejects_incomplete_patch(self):
        (self.staged / "app/main.py").write_text("old")
        with self.assertRaisesRegex(RuntimeError, "Unexpected backend patch scope"):
            self.prepare()

    def test_smoke_has_no_network_or_production_database(self):
        (self.root / "test_conversation.py").write_text("test body")
        with patch.object(self.release, "read", return_value=self.state), \
                patch.object(self.release, "save") as save, \
                patch.object(voice.subprocess, "run") as run:
            self.release.smoke()
        command = run.call_args.args[0]
        self.assertEqual(command[command.index("--network") + 1], "none")
        self.assertIn("DATABASE_URL=sqlite://", command)
        self.assertNotIn("--env-file", command)
        self.assertEqual(self.state["phase"], "smoke_passed")
        save.assert_called_once()

    def test_smoke_requires_built_image(self):
        self.state["phase"] = "prepared"
        with patch.object(self.release, "read", return_value=self.state):
            with self.assertRaisesRegex(RuntimeError, "must be built"):
                self.release.smoke()


if __name__ == "__main__":
    unittest.main()
