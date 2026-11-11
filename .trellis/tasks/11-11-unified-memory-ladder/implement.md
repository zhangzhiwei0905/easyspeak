# Unified memory ladder — implementation plan

## Current gate

Local implementation and validation approved on 2026-11-11 after final artifact review. Universal reset and historical-mastered preservation are fixed. Start only the first owning child, then advance after each independent review; the parent does not start merely to activate the tree. Disposable local database tests are allowed. No Git commits, provider calls, production access/migration, deployment or archival. Unchecked items remain future work, not results.

## 1. Finish planning

- [x] Record the approved fixed ladder, same-day failure priority and universal reset to tomorrow.
- [x] Inspect model constraints, all three writer paths, publication/achievement contracts, draft persistence and migration infrastructure.
- [x] Write PRD with R1–R12 and AC1–AC9, repository evidence and this design draft.
- [x] Obtain historical-mastered retention decision and update PRD immediately: preserve mastery/original due date; next accepted check adopts new rules.
- [x] Finalize migration matrix for duplicate/conflicting rows, null dates, active legacy wrong candidates, hidden/invalid references and restart/newer-state safety.
- [x] Create three deliverable children, each in planning with scoped PRD/design/implement and core → adapters → experience dependencies.
- [x] Curate real implement/check JSONL for parent and children; no example-only manifests.
- [x] Complete lossless PRD convergence and document/link/scope validation.
- [x] Present final artifacts for user review and obtain explicit local implementation approval (2026-11-11).
- [x] Start the approved first deliverable child (2026-11-11): `.trellis/tasks/11-11-memory-state-migration` is in_progress; parent remains planning until direct integration.

## 2. Child 1 — memory service and migration

- [x] Test pure step/date transitions first: acquire→1→3→7→15→30, no early mastery, 30-day maintenance, all-step failure reset, early practice, delayed check, day limits and failure priority in both orders.
- [x] Add isolated typed state/receipt tables with unique keys and invariant checks. No destructive cleanup of legacy progress.
- [x] Implement one transactional service, per-user serialization, immutable evidence/fingerprint and duplicate/conflict behavior. Reuse AchievementEvent's write-lock order; domain helper never commits.
- [x] Implement additive schema initialization for SQLite/PostgreSQL and versioned, resumable dry-run/apply migration. Seed cannot overwrite newer policy writes.
- [x] Test historical-mapping cases on disposable fixtures, including conflicting duplicates, invalid IDs, hidden/future content, null dates, quiz-only wrongs, legacy mastery and interrupted/resumed migration.
- [x] Run PostgreSQL unique-key/parallel-writer/rollback tests in an isolated database. Do not substitute SQLite results for locks.
- [x] Independent check before moving to child 2. Initial freeze P1 corrected; recheck PASS 2026-11-11 (`/tmp/easyspeak-memory-state-review.a08ffde5.md`), source/supplied-log inspection only. Actual results and disclosed unrelated SQLite suite instability remain in child verification; no activation or completion/archive implied.

## 3. Child 2 — three activity adapters

- [x] Define shared versioned request/response types and stable activity IDs; document server-side evaluation versus client-provided learning/self-recall evidence.
- [x] Learning retains stage first-failure and retry evidence, reduces recall to two choices, versions local drafts/results and preserves progress/report acknowledgement semantics.
- [x] Quiz validates public typed items, grades answers and aggregates per item before applying memory. Retain per-question results/accuracy/history.
- [x] Review replaces percentage→mastery with all-required-first-responses pass/fail and consumes the shared schedule.
- [x] Implement the specified per-item save lifecycle: first decisive failure may save early; incomplete positives never promote; finalization references immutable earlier outcomes. Retry/refresh/exit preserve pending envelopes and no unacknowledged result is shown as synced.
- [x] Integrate receipt + history + awards in a single transaction for each accepted item/batch. Test both endpoint retries and lost responses, not only duplicate award persistence.
- [x] Implement conservative legacy-evidence handling and refresh guidance. Old saved reports are not silently thrown away or treated as perfect first-pass outcomes.
- [x] Replace the intentionally obsolete quiz-never-mutates-review contract in specs/tests while retaining invalid/private/unpublished no-write behavior.
- [x] Independent check before moving to child 3: recovery PASS on2026-11-11 (`/tmp/easyspeak-memory-activity-review.1073b0c2.md`), F1/F2/F3 fixed, actual399backend pass/34PGskip +201browser pass/lint/build. Original SIGBUS retained, not claimed fixed; no new adapter PG concurrency proof. Experience may start, policy remains disabled.

## 4. Child 3 — projections, pages and full verification

- [x] Shared backend projection owns visible valid encountered-item scope, phase counts, current/legacy pending labels, due/overdue and all-source unique daily checks. Checked includes failed due checks; passed/needs-consolidation are separate outcomes.
- [x] Move Profile/Review and achievement mastery qualification to this projection; preserve existing permanent awards and 18 thresholds. Inspect admin aggregates and daily learning completion for legacy dependencies.
- [x] Update review labels/filters and wrong-practice copy. Show same-day correction as correction, not a valid scheduled promotion. Historical-inclusive mastery uses neutral fourth-step copy, not invented fifteen-day proof.
- [x] Preserve responsive layouts, meaning feedback, guarded Enter, sequential audio, once-only completion sound and post-save achievement details.
- [x] Cover desktop/mobile, light/dark, empty/zero/error/retry, old cache/draft and cross-page consistency in Playwright using mocked business APIs and no providers.
- [x] Parent verifies AC1–AC9 across all three children and records exact commands/results/limitations in `verification.md`: final444backend collected/410passed34opt-inPGskipped,492browser passed,45offline release tests passed, lint/build passed. Three scoped independent gates PASS; inherited actual core PostgreSQL33pass/1skip remains separate. No production migration/count reconciliation or policy activation claimed.
- [x] User accepted the grouped work commits and authorized production release. v0.13.0 completed backup, isolated production-shaped migration checks, controlled production migration/reconciliation, coordinated policy/API/Web activation and read-only public verification on 2026-11-11. See `docs/deployments/2026-11-11-unified-memory.md`.
- [x] Post-release regression: Learn progress now restores the formal `UserProgress` completion projection from CURRENT unified state, so `/daily/today` updates after phrase/word learning. V2 final-claim replay remains exact-once, legacy active-policy saves are covered, Quiz still creates no formal completion, and no old scheduler runs.
- [ ] A patch commit/release needs a new grouped commit-confirmation and deployment decision; the v0.13.0 release authorization is not reused silently.
- [ ] Separate task archival and journal closeout remain unauthorized; all four tasks stay in_progress and Qwen remains untouched.

## Planned validation commands

Existing commands available today:

```bash
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v
npm --prefix web run lint
npm --prefix web run build
npm --prefix web run test
python3 -m unittest discover -s deploy -p 'test_release_*.py' -v
```

Future new tests should be collected by the existing backend/browser suites. Their filenames and any disposable PostgreSQL invocation must be finalized by the owning child after implementation approach approval; do not report nonexistent tests as run.

Regression targets include `backend/tests/test_review_quiz.py`, `backend/tests/test_publication_quality.py`, `backend/tests/test_achievement_feedback.py`, `web/tests/learning-quality.spec.ts`, `web/tests/answer-feedback-consistency.spec.ts`, `web/tests/completion-audio.spec.ts`, `web/tests/profile.spec.ts` and achievement suites. Freeze Shanghai time and the actual publication visibility helper to prevent pre-09:00 fixture failures. Browser runs must preserve or keep generated screenshots out of the business commit.

## Risk and rollback checkpoints

- Before backfill: approved mapping, successful dry-run, database backup, stopped/serialized legacy writers and disabled new-policy reads.
- Before enable: no invalid state, counts reconciled, PostgreSQL concurrency proven, all three adapters and legacy draft behavior checked.
- After any v2 write: rollback cannot reactivate an old independent scheduler or restore an old dump over newer history. Keep receipts/tables and use a compatibility projection until reconciliation.
- A release needs a fresh version/changelog, narrow verified patch, backup/rollback procedure and explicit deployment authorization. No such production operations are authorized by current local implementation consent.

## Planning checks for this turn

- Confirm only the newly created planning task paths changed; no Qwen task or source changes.
- Parse curated JSONL and validate every referenced spec/research path.
- Re-read all four PRD/design/implement sets, retain every source anchor and requirement mapping, remove resolved questions, and present the final plan without starting any task. Final user implementation approval was subsequently received on 2026-11-11; only local implementation and validation are now authorized.

### Planning-only validation recorded 2026-11-11

- Four linked tasks remain `planning`, each with PRD/design/implement and real JSONL; no business task was started.
- R1–R12 and AC1–AC9 remain mapped; every original PRD source anchor was retained during convergence.
- 50 curated context entries resolve to existing spec/research files. Documents and source anchors were checked; final checks also cover whitespace and planning-only Git scope.
- Only 25 files within these four new planning task directories changed. Git HEAD remains `138a999`, index is empty and the unrelated Qwen task is byte-identical to HEAD.
- No implementation, business tests, database/production/provider calls, commits or deployment occurred. Future validation commands above are not results; implementation approval and later release authorization remain separate gates.
