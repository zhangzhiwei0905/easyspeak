# v0.11.1 release design

User approved deployment, the three ordered work commits, and task-only archive/journal on 2026-11-10. No Git push or unrelated task changes.

- PATCH release from publicly verified 0.11.0 to 0.11.1, with current-version notes dated from the Shanghai versioned Web release identifier. Preserve all historical notes.
- Reuse the already-tested deploy/release_ultimate.py narrow wrapper rather than introduce new production tooling. Its fixed backend patch is app/config.py + app/utils/achievements.py; prove the latter byte-identical to live before prepare. Only runtime config/version changes, no business logic change.
- Stage from live backend and environment, preserve non-APP_VERSION settings/permissions and old Web resources, verify all manifest hashes, save rollback image and readable database backup. No schema migration or database restore.
- Build then network-isolated SQLite smoke before activation. Require full Web regression and deployment-helper tests; existing backend full suite can also verify the version-only patch.
- Check active admission/transport leases immediately before API restart; defer if nonzero. Activate backend, verify exact health version, then atomic Web symlink swap. Reuse guarded rollback only while this release remains current.
- Verify every public static SHA, new/legacy audio and SW precache, public health and 390/1440 Settings/admin notes. Run real MP3 + deterministic local narration tests against published bundle with service workers blocked and business APIs mocked; no paid TTS or production business writes.
- Commit feature, release preparation, then deployment evidence before Trellis archive/journal. Leave Qwen task untouched. Archive/journal tools auto-commit only after current-task work tree is clean.
