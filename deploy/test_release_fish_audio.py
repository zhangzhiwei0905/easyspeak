"""Fish release scope and release-specific smoke contracts."""

from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import release_feedback as feedback
import release_fish_audio as release


class FishAudioReleaseTests(unittest.TestCase):
    def test_exact_runtime_patch_and_release_specific_smoke(self):
        self.assertEqual(release.PATCH_FILES, (
            "app/config.py",
            "app/main.py",
            "app/models/quota.py",
            "app/routers/admin.py",
            "app/routers/conversation.py",
            "app/utils/conversation_provider.py",
            "app/utils/conversation_schema.py",
            "app/utils/conversation_sessions.py",
            "app/utils/fish_audio.py",
            "app/utils/user_exception_events.py",
            "scripts/reconcile_conversation_usage.py",
        ))
        self.assertEqual(release.FishAudioRelease.patch_files, release.PATCH_FILES)
        self.assertEqual(release.FishAudioRelease.smoke_script, "fish_audio_release_smoke.py")
        self.assertTrue(issubclass(release.FishAudioRelease, feedback.FeedbackRelease))

    def test_pack_uses_fish_scope_and_restores_feedback_scope(self):
        original = feedback.PATCH_FILES
        with tempfile.TemporaryDirectory() as temporary:
            repository = Path(temporary) / "repository"
            for relative in release.PATCH_FILES:
                source = repository / "backend" / relative
                source.parent.mkdir(parents=True, exist_ok=True)
                source.write_text(
                    'APP_VERSION: str = "0.15.0"\n'
                    if relative == "app/config.py" else "# Fish release fixture\n"
                )
            for name in ("requirements.txt", "Dockerfile"):
                (repository / "backend" / name).write_text("unchanged\n")
            dist = repository / "web/dist"
            dist.mkdir(parents=True)
            (dist / "index.html").write_text(
                '<html><body><script type="module" src="/assets/index-fixture.js"></script></body></html>'
            )
            (dist / "assets").mkdir()
            (dist / "assets/index-fixture.js").write_text("// Fish fixture entry\n")
            (dist / "sw.js").write_text("// fixture service worker\n")
            folder = Path(temporary) / "upload"
            with redirect_stdout(StringIO()):
                release.pack(repository, "20261113-141500", folder)
            manifest = json.loads((folder / "manifest.json").read_text())
            self.assertEqual(set(manifest["backend_patch"]), set(release.PATCH_FILES))
            self.assertEqual(manifest["version"], "0.15.0")
            self.assertEqual(feedback.PATCH_FILES, original)

    def test_smoke_reads_the_fish_script_and_preserves_failure_phase(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "server"
            folder = Path(temporary) / "upload"
            record = root / "releases/achievement-20261113-141500"
            record.mkdir(parents=True)
            folder.mkdir()
            (folder / "fish_audio_release_smoke.py").write_text("# isolated fixture\n")
            remote = release.FishAudioRelease(root, "20261113-141500", folder)
            remote.save({"phase": "built", "new_image": "fixture-image"})
            with patch.object(release.feedback.shared, "run") as run:
                remote.smoke()
            self.assertEqual(
                run.call_args.kwargs["stdin"].name,
                str((folder / "fish_audio_release_smoke.py").resolve()),
            )
            self.assertEqual(remote.read()["phase"], "smoke_passed")
            remote.save({"phase": "built", "new_image": "fixture-image"})
            with patch.object(release.feedback.shared, "run", side_effect=RuntimeError("smoke failed")):
                with self.assertRaisesRegex(RuntimeError, "smoke failed"):
                    remote.smoke()
            self.assertEqual(remote.read()["phase"], "built")


if __name__ == "__main__":
    unittest.main()
