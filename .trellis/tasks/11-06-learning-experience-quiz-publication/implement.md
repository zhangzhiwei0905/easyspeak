# 实施清单

## 1. Backend contracts

- [x] Add `availability` and `release_at` to `TodayResponse`.
- [x] Compute today's release state without exposing future content.
- [x] Add publication regression tests for 08:59:59/09:00 boundaries and
      unavailable-after-release.

## 2. Quiz source integrity

- [x] Restrict AI/cache distractors to the public fallback pool.
- [x] Keep theme/category metadata on the public predicate.
- [x] Add tests for future/hidden content IDs and stale wrong-review items.
- [x] Run focused publication/quiz backend tests.

## 3. Theme

- [x] Default missing preference and first frame to light.
- [x] Retune dark tokens and dark-only legacy overrides.
- [x] Preserve explicit light/dark/system switching.
- [x] Add default-light test under a dark system preference.

## 4. Home lock state

- [x] Render a dedicated lock card for `before_release`.
- [x] Show exact Shanghai 09:00 release time and no check-in controls.
- [x] Keep unavailable and historical behavior distinct.
- [x] Add mobile/desktop Playwright coverage.

## 5. Conversation

- [x] Make page viewport bounded and transcript the only scroll container.
- [x] Add auto-scroll after user/AI transcript changes.
- [x] Preserve token, retry, mute, timer and cleanup contracts.
- [x] Add scroll/header stability test and six-width screenshots.

## 6. Vocabulary detail

- [x] Add shared `VocabularyExample` component.
- [x] Use shared detail/example markup in phrase and word views.
- [x] Align labels, spacing, colors and pronunciation controls.
- [x] Add light/dark responsive visual assertions.

## 7. Verification and demo

- [x] `cd web && npm run lint`
- [x] `cd web && npm run build`
- [x] full `npm test`: 201 passing
- [x] full backend tests against isolated SQLite: 206 passing
- [x] inspect generated screenshots at 390 and 1440 in light/dark
- [x] start Vite dev server on port 5175 and open isolated preview

## Review Status

User approved production release and source/task closeout on 2026-11-06.
v0.3.4 is live: combined API release 20261106-152605 and final static release
20261106-154123. Final published-bundle checks passed (17 cases and 64 resource
hashes). Source commit and archival are tracked in task.json and Git history.
See `verification.md` and the deployment record for evidence and limitations.

## 8. Vocabulary Card Review Follow-Up

- [x] Use one bordered `VocabularyCard` shell in production and demo.
- [x] Keep meaning and usage visible, with only examples collapsed.
- [x] Share typography, padding, border and disclosure placement.
- [x] Remove automatic example expansion on ordinary vocab-book selection.
- [x] Verify six widths in both themes, collapsed/expanded states and lookup.
- [x] Re-run lint and build.

## 9. Deployment

- [x] Bump API/Settings changelog to v0.3.4.
- [x] Compare live hashes and preserve server config/dependencies.
- [x] Back up PostgreSQL and verify new/compatibility images on a private clone.
- [x] Activate API and atomic frontend releases.
- [x] Fix and verify delayed-response 09:00 boundary found in live acceptance.
- [x] Verify final public static hashes, visible changelog and 17 browser cases.
- [x] Record deployment/rollback instructions and exclude screenshot diffs.

## Rollback

Revert code changes as one unit. No database migration or content rewrite is
required. Do not restore or overwrite user-modified screenshots while rolling
back.
