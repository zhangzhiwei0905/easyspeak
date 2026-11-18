"""Scope and versioned guards for the provider-choice release wrapper."""

from pathlib import Path
import unittest
from unittest.mock import patch

import release_feedback as feedback
import release_conversation_provider_choice as release


class ConversationProviderChoiceReleaseTests(unittest.TestCase):
    def test_only_the_conversation_patch_and_version_can_ship(self):
        self.assertEqual(set(release.PATCH_FILES), {
            "app/config.py", "app/main.py", "app/models/quota.py", "app/routers/admin.py",
            "app/routers/conversation.py", "app/utils/conversation_provider.py",
            "app/utils/conversation_schema.py", "app/utils/conversation_sessions.py",
            "app/utils/conversation_transcripts.py", "app/utils/quota.py", "app/utils/qwen_relay.py",
        })
        release_class = release.ConversationProviderChoiceRelease
        self.assertEqual(release_class.patch_files, release.PATCH_FILES)
        self.assertTrue(Path(__file__).with_name(release_class.smoke_script).is_file())
        self.assertIs(release_class.require_idle, feedback.ultimate.UltimateRelease.require_idle)
        self.assertIs(release_class.rollback, feedback.ultimate.UltimateRelease.rollback)
        self.assertIs(release_class.prepare, feedback.FeedbackRelease.prepare)

    def test_pack_limits_scope_and_restores_previous_scope_on_error(self):
        previous = feedback.PATCH_FILES

        def test_pack(repository, identifier, folder):
            self.assertEqual(feedback.PATCH_FILES, release.PATCH_FILES)
            self.assertEqual((repository, identifier, folder), (
                Path("/repository"), "20261118-142252", Path("/upload"),
            ))
            raise RuntimeError("pack failed")

        with patch.object(feedback, "pack", side_effect=test_pack):
            with self.assertRaisesRegex(RuntimeError, "pack failed"):
                release.pack(Path("/repository"), "20261118-142252", Path("/upload"))
        self.assertEqual(feedback.PATCH_FILES, previous)


if __name__ == "__main__":
    unittest.main()
