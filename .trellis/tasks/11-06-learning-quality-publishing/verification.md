# Local Verification

Date: 2026-11-06. Implementation is complete. Production deployment was
subsequently authorized and completed as v0.3.0 / release 20261106-103303;
see `docs/deployments/2026-11-06-learning-publication.md`. No Git commit
was performed. Existing screenshot edits were preserved. Test screenshots were
redirected to `/private/tmp/easyspeak-quality-screenshots` or Playwright outputs.

## Checks

- Frontend lint and `git diff --check`: passed.
- Web production build and `npm run build:mobile`: passed. Existing large-chunk
  warnings remain non-fatal; no native bundle sync/install was performed.
- Full Playwright suite: 163 passed.
- Final focused Playwright rerun after adding self-rated recall pronunciation:
  24 passed (`learning-quality`, `publishing-ui`, `admin`).
- Backend full suite: 188 passed, using isolated SQLite databases.
- Development server: `http://127.0.0.1:5174/`. Chrome smoke check found content,
  no Vite overlay and no page errors.
- Agent-browser CLI was unavailable; the installed Playwright/Chrome toolchain
  was used for browser verification.
- Wrong-answer SFX measured with FFmpeg: leading silence reduced from
  605.465 ms to 20.454 ms, trailing silence retained at approximately 24.830 ms,
  and decoded duration approximately 340.658 ms. Original asset remains available.

## Acceptance Mapping

| Requirement | Verified Result |
| --- | --- |
| R1 | Trimmed/versioned wrong SFX; decoded onset/tail measured without clipping the audible segments. |
| R2 | Feedback fixed icon/body layout, left alignment and 10px gap at 360/390/768/1024/1440/1920 px. |
| R3 | All four mastery levels keep scoring semantics and use current controls; light/dark screenshots at 390/1440 px. |
| R4 | Phonetic meaning is hidden before submission and shown once inside feedback afterward. |
| R5 | Dictionary/course word stars synchronize by normalized spelling; add/remove/reload/backend persistence tested. |
| R6 | Spelling pronunciation hint plays without filling tiles, submitting, or changing scoring. |
| R7 | Sequential SFX/target playback, early/repeated Continue, playback rejection, exit cancellation, all nine target metadata types, and self-rated recall tested. |
| R8 | Explicit UTC serialization, Shanghai display to seconds, business dates/calendar groups, and UTC/Shanghai/Los_Angeles browser contexts tested. |
| R9 | Persistent jobs/revisions, complete admin review, approve/reject/withdraw, future release boundary, stale/duplicate review, legacy adoption and public access gates tested. |
| R10 | Quiz header uses an explicit correct-answer count rather than an ambiguous checkmark counter. |
| R11 | Quiz results/achievements persist without creating/modifying review progress; wrong-question practice stays independent. |

## Pronunciation Matrix

| Path | Playback / Advancement |
| --- | --- |
| Exposure | Existing automatic pronunciation and reading minimum retained. |
| Learning stages 2/3, correct or wrong | Matching SFX -> target English once -> requested Continue. |
| Spelling correct/wrong/skip | Matching SFX -> correct target once -> requested Continue. |
| Spelling hint | Manual target pronunciation; tiles and scoring unchanged. |
| Self-rated recall | Reveal -> target once, no fabricated binary SFX -> requested mastery selection. |
| Review choice/reorder | Matching SFX -> current item once -> requested Continue/save. |
| All nine quiz types | Matching SFX -> explicit backend target once -> requested next/result. |
| Exit/unmount/lightning expiry | Invalidate pending sequence; no stale narration. |

No fixed pause is inserted between SFX and pronunciation or after pronunciation.
Normal completion follows media ended events, not fetch/prefetch timestamps.

## Remaining Rollout Work

- Commit/archive authorized by the user on 2026-11-06; execution follows the
  confirmed three-batch commit plan.
- PostgreSQL clone migration/concurrency and guarded rollback tests passed
  before deployment; production database was backed up and the backup validated.
- Rollback must use `deploy/release_learning.py` and its verified compatibility
  image, not the unguarded old backend image.
- Real iOS/Android audio policies, hardware output and network conditions remain
  untested. Mobile viewport checks and mobile compilation are not physical-device
  testing. Legacy WeChat mini-program UI was not redesigned.
- Historical review rows were deliberately not purged: their original source
  cannot be safely distinguished from genuine learning with current provenance.
- No paid generation/voice calls or production user-activity writes were made.
  The authorized rollout added publication tables and migrated future lesson
  visibility without deleting or approving content.

## Manual Test Environment

Subsequently started a loopback-only backend on port 8000 at the user's request
for local testing. It uses a separate temporary SQLite database under
`/private/tmp/easyspeak-local-test-2d88lxed/`, not a deployed or shared database.
Access/admin credentials are runtime-only and were supplied in the chat.

Seeded today's Coffee Culture lesson, a historical lesson, two due review items,
a long word for self-rated recall, a cached espresso dictionary entry, and two
pending revisions (today's replacement and tomorrow's lesson). Autofill and paid
AI/TTS/image providers are disabled. Manual pronunciation uses the free
dictionary fallback; AI generation requires separate provider configuration.

Chrome verified real local access-code login, today's theme, the learning route,
two pending drafts, and an espresso MP3 response (HTTP 200, 8301 bytes), with no
page errors. This check exercised the real local API, not Playwright fixtures.

## Bug Analysis: Unstable Phonetic Fallback

### 1. Root Cause Category

E (implicit assumption) and D (test coverage gap): the candidate pool was ranked,
then shuffled before taking distractors. With a small pool this erased the
ranking completely; success depended on random order.

### 2. Why Earlier Runs Passed

The unchanged existing assertion passed by chance in earlier full runs. Retrying
without changing the selection contract would hide the issue rather than fix it.
A separate word-type balance test also assumed random defaults would necessarily
include one of its three named meaning types. Its request now explicitly selects
the types whose balance it asserts; default question-type coverage remains in
the separate existing tests.

### 3. Prevention Mechanisms

| Priority | Mechanism | Status |
| --- | --- | --- |
| P1 | Keep phonetic fallback similarity ordering through validation. | Done |
| P1 | Preserve top phonetic candidates in the quiz builder; shuffle only option positions. | Done |
| P1 | Test under an adversarial reverse-shuffle implementation. | Done |

### 4. Systematic Expansion

Both the shared fallback and direct quiz builder had the same rank-then-shuffle
pattern. Other question types retain their existing randomization policy.

### 5. Knowledge Capture

The phonetic fallback rule and deterministic test obligation are recorded in
the backend publication/learning contract. No framework template tree exists
in this application, and no Git commit was made without authorization.

## Final Commit Gate

The user confirmed the three work-commit groups and all five task archives on
2026-11-06. The final pre-commit rerun passed: 199 backend tests, six tests in
`deploy/test_release_learning.py`, frontend lint, TypeScript/production build,
and `git diff --check`. Existing dependency deprecations and the large-bundle
warning remain non-fatal.

Follow-up releases through v0.3.3 cover generation timestamps, the paginated
admin workspace and unified approval/publication status. Their detailed
verification and rollout evidence are recorded in
`docs/deployments/2026-11-06-review-generation-times.md`,
`docs/deployments/2026-11-06-admin-workspace.md`, and
`docs/deployments/2026-11-06-publication-status.md`.
The final v0.3.3 live-bundle browser/static check remains unconfirmed because
approval infrastructure returned HTTP 503; local frontend checks and live API
verification passed. Physical-device audio testing remains outside the
completed automated acceptance checks. Unrelated design screenshots remain
excluded from every commit.
