# Local candidate verification — 2026-11-11

## Scope, provenance and gate

This child's new code is the PUBLIC memory read model, consumer rewiring, scoped UI and tests/specs. Existing core/adapter source in this shared uncommitted tree is prior accepted work. Local-only fixtures and browser business/provider mocks; no paid/provider/production writes. No migration/activation/deployment/native sync, installs, staging/commits/reset/checkout or task completion. **Independent child review and parent final acceptance NOT performed by this worker.** Task remains in_progress. Parent retains fresh final full-suite regression.

## Actual final commands and logs

From repository root unless command begins `cd web`:

```bash
backend/.venv/bin/python -m pytest backend/tests/test_memory_projection.py backend/tests/test_memory_activity.py backend/tests/test_memory_state.py backend/tests/test_review_quiz.py backend/tests/test_user_achievements.py backend/tests/test_achievement_feedback.py backend/tests/test_admin_users.py backend/tests/test_publication_quality.py backend/tests/test_quiz_answer_meaning.py backend/tests/test_learn_stage4.py -q
```

**188 collected:154 passed,34 skipped,2 existing Pydantic config-deprecation warnings,8.72s**, exit0. `/tmp/easyspeak-memory-experience-backend-affected.log`. These are affected tests, NOT full backend. Skips are opt-in PostgreSQL; SQLite runs do not prove PG concurrency. All11 newly added MemoryProjectionTests passed. Earlier same affected selection before admin projection test:153passed34skipped8.24s; earlier 10 new+19 adapter focused run:29passed2.68s. No native crash in this child's runs.

```bash
cd web && npm test -- tests/memory-projection.spec.ts tests/memory-activity.spec.ts tests/profile.spec.ts tests/learning-quality.spec.ts tests/answer-feedback-consistency.spec.ts tests/achievement-feedback.spec.ts tests/achievements.spec.ts tests/completion-audio.spec.ts tests/completion-polish.spec.ts tests/account-session-termination.spec.ts
```

**154 passed,5.0min**, exit0. `/tmp/easyspeak-memory-experience-browser-affected.log`. Covers existing route recovery, formal zero/day stats, answer meaning/Enter/native ownership, explicit binary recall, SFX/TTS/queued Continue/fail-open/cancel, save-gated completion and permanent achievement display. This was an affected selection, NOT all browser tests. Run predates the additional loading/disabled test and strengthened refresh assertion; final focused runs below cover the latest new test source.

```bash
cd web && npm test -- tests/memory-projection.spec.ts tests/admin.spec.ts
# 18passed19.4s, /tmp/easyspeak-memory-experience-browser-final.log
cd web && npm test -- tests/memory-projection.spec.ts
# latest strengthened assertions:14passed16.7s, /tmp/easyspeak-memory-projection-browser-final.log
cd web && npm run lint
# exit0, /tmp/easyspeak-memory-experience-lint.log
cd web && npm run build
# exit0, TypeScript + Vite + PWA build, /tmp/easyspeak-memory-experience-build.log
python3 -m unittest discover -s deploy -p 'test_release_*.py'
# 45passed0.287s, /tmp/easyspeak-memory-experience-release-tools.log
git diff --check
git diff --cached --quiet
# both exit0; no staged files
```

Browser counts overlap; do NOT sum154+18+14 as distinct tests. New tests are11backend +14browser. Frontend lint/build passed after the final business-code change (`Review.tsx` request typing), originally rerun after the strengthened14-case edit; following F1, both were rerun after15 passing cases (fresh logs below). No requirements/package/runtime/global tools were installed or changed.

## New backend coverage

`backend/tests/test_memory_projection.py`, class `MemoryProjectionTests`, uses disposable file SQLite, freezes projection time AND `app.utils.publication.datetime` at2026-11-11T02:00Z (Shanghai10:00). Imported fixture helpers do not subclass the adapter test case, avoiding duplicate inherited tests.

| Test suffix | Assertion |
| --- | --- |
| all_steps_exhaustive_phase_and_independent_tasks | Every0–4step/origin, legacy +5-day gap gone; active overview/Profile/Quiz agree; overdue mastered stays mastered |
| public_typed_scope_legacy_inflation_future_and_dictionary_excluded | Public valid typed scope, word/phrase same ID, hidden/future/deleted/dictionary and legacy-only mastery exclusion |
| full_counts_not_page_size_and_selected_early_practice | 58 unique backend items (`range(10, 68)`), pages50+8 and50 issued checks; paging/typed selection and out-of-scope selection rejection; actual fixed workloads preserved |
| due_failure_counts_once_and_correction_is_not_a_second_due_check | Failed due is checked/notpassed, tomorrow reschedule, optional correction today not due/rechecked |
| later_failure_clears_pass_but_not_checked_or_receipt | Pass→new failure clears today's pass, retains check and immutable prior accepted receipt vs newer current |
| acquisition_and_early_pass_do_not_count_as_due_checks | New acquisition/early practice not due task completion |
| all_source_due_checks_deduplicate_typed_item_and_preserve_formal_days | Learn/Quiz/Review actual v2 contexts/finalizers share typed/day check; Quiz-only not LearnSession/study day |
| legacy_pending_is_not_today_error_wrong_selection_is_one_typed_item | Migrated-origin verification flag separate from actual new pending_error; contextual multiple question types count once |
| achievement_active_public_mastery_and_permanent_awards | Qualification metrics use PUBLIC step4, not legacy inflation. Despite its name, this new test does not seed/assert a persisted award; inherited persistence evidence is cited separately below |
| admin_uses_public_projection_not_legacy_rows_or_editorial_inventory | Actual admin list_users learned count/mean step use PUBLIC scope, exclude hidden/legacy rows |
| disabled_compatibility_true_zero_and_invalid_filters | Disabled legacy compatibility, true zero, invalid queue filters |

Migration coexistence here means valid legacy-origin/new states are read together without replaying old wrongs; it does NOT replace the reviewed core's actual migration CLI/dry-run/idempotence evidence below.

## New browser coverage / screenshots

`web/tests/memory-projection.spec.ts`: five functional cases plus ten width/theme combinations =15 (the original14 plus the focused legacy-inclusive mastered-copy regression). Actual `/profile`, `/review`, `/quiz` routes mocked at API boundary. Tests cover shared counts/zero formal days, total63 beyond page size, next page/selection/filter badges, legacy vs optional correction, retry/empty/frozen, delayed loading vs false zero, disabled capability, selected correction query, accepted-old v2/current v9 and capability refetch changing visible due63→62/checked2→3, truthful completion copy. Responsive360/390/768/1024/1440 in actual light/dark app themes (`easyspeak_theme` explicitly set), reduced motion, long Chinese and four Profile stats/two-or-four columns/no horizontal overflow. Backend real tests, not browser mocks, prove actual cross-source/day transitions.

20 new PNGs in `/tmp/easyspeak-memory-experience-screenshots/` (`profile|review-{width}-{light|dark}.png`). `after-manifest.json` records exact filenames/dimensions/SHA256. Representative latest360dark Review and1440light Profile were visually inspected, without claiming a full manual design review, human audio quality or real devices.

Baseline `/tmp/easyspeak-memory-experience-prestatus.txt` recorded zero dirty design files and empty index. Existing broader tests generated16modified tracked PNGs and25untracked PNGs. Every generated version is preserved under the same relative path inside `/tmp/easyspeak-memory-experience-screenshots/generated/`; original clean tracked HEAD bytes are separately saved in `baseline/`, and restored ONLY via `git show HEAD:<exact known-generated-clean-path>` bytes. Untracked generated PNGs were moved, not deleted. `generated-before-after-manifest.json` records exact baseline/generated/after hashes, source provenance and each moved file. Design status is clean again. No broad restore, checkout/reset or unknown dirty-file cleanup.

There are no child-captured preimplementation pixel screenshots. Baseline clean status plus exact HEAD-byte restoration is file-preservation evidence, NOT an invented visual before/after comparison. Earlier preserved/generated screenshot sets and new captures are distinct.

Qwen task untouched: supervisor clarified original hash algorithm was SHA256 of `.trellis/tasks/11-09-qwen-realtime-provider-switch/task.json` bytes ONLY. Current hash exactly matches `/tmp/easyspeak-memory-experience-qwen-hash.txt`: `a0e4b35d2bf306a794d4e6428f4e82190bc78d8046ae31099c8550727f28d020`; Qwen git diff/status empty. `/tmp/easyspeak-memory-experience-preservation.log`. Different directory-hash experiments were not compared as equivalent or written over the baseline.

## Intermediate failures / retry history (not hidden)

- New backend initial collection failed on host Python3.9 with `TypeError: unsupported operand type(s) for |: 'DeclarativeAttributeIntercept' and 'DeclarativeAttributeIntercept'`; added future annotations to new projection module. Initial3failed7passed fixtures had missing `DailyContent.category_zh`, unsupported synthetic `word_listening_choice` history mapping and wrong accepted.version path (correct: accepted.state.version). Fixed fixtures, not core reducer. Early backend failure log was overwritten during iteration; these notes and final passing source are preserved, no claim of raw failure-log retention.
- New browser initial3failed10passed: fail-once mock consumed by StrictMode duplicate request, expected2columns at768 while existing layout is4, then retry label mismatch (`重新加载`, not `重试`). Corrected controllable persistent failure fixture, actual existing breakpoint and label. `/tmp/easyspeak-memory-projection-browser-initial.log`; follow-up1failed23passed (11existing adapter cases passed) in `/tmp/easyspeak-memory-projection-browser-second.log`.
- First broad browser command hit the tool240s timeout after102 passing rows, no assertion failure. Preserved `/tmp/easyspeak-memory-experience-browser-timeout.log`; reran with600s allowance,154passed5.0min. This was timeout recovery, not a native-crash retry.
- Explicit app-theme assertion caught the difference between OS dark preference and the default light theme during visual inspection; updated mock test initialization to set actual app theme. Long Chinese and complete calendar data added to screenshots. No product theme behavior changed.
- A later build exposed `TS2339: Property 'queue_filter' does not exist on type 'Record<string, unknown> | { activity_id: ...; memory_version: number; }'` (also item_keys). Annotated local immutable request as Record<string,unknown>; final lint/build pass. Failed build log was overwritten by final success; literal failure recorded here rather than inventing a retained log.
- Preservation script deliberately stopped on a generated PNG outside its initial exact allowlist; inspected `web/tests/profile.spec.ts` screenshot templates, expanded ONLY verified exact generated filenames, preserved them and restored original bytes. No unknown dirty file was altered.
- Earlier parent/adapter native SQLite SIGBUS remains preserved in `/tmp/easyspeak-recovery-backend-full.log`; parent inspected `libsqlite3.dylib sqlite3WalkExprNN`. Root cause NOT fixed/attributed. Parent subsequently obtained433collected399passed34PGskip48.879s in `/tmp/easyspeak-parent-recovery-backend-diagnostic.log`. Those are inherited earlier evidence, NOT this candidate's final broad acceptance. No native crash in this child's local checks; no unchanged blind crash retries.

## Parent AC1–AC9 evidence map (candidate, not acceptance)

| Parent AC | New/shared evidence and inherited boundary |
| --- | --- |
| AC1 unified ladder | New all-source actual-context test + typed collision/count tests; pure ladder/context/first-answer source behavior inherited from core/adapter accepted work. No reducer rewrite. |
| AC2 mastery threshold/reset | New all-step exhaustive projection, expired mastered and failure/current-state tests; every-step reset/interval transitions from core test_memory_state in affected selection and reviewed PG evidence. |
| AC3 first evidence | Existing test_memory_activity tests and11adapter browser cases in affected154; preserved adapters' actual issued checks/immutable first answers, explicit recall and prompt/audio distinctions. New UI never regrades an old snapshot. |
| AC4 daily consistency | New due-failure/correction, pass→later failure/current-vs-accepted, acquisition/early/no-double-day tests; reverse order/midnight/stale/delayed pass and simultaneous locking remain core evidence, not newly claimed PG adapter proof. |
| AC5 cross-source closure | New three-source actual finalizers, shared pending_items, one typed item/type history, failed check not passed/tomorrow and optional correction; browser actual routes/selection/full count. |
| AC6 classification/counts | New shared PUBLIC projection allsteps/allconsumers: backend58 unique/pages50+8 vs browser mock63/page50; hidden/future/deleted/dictionary/typed collision, legacy row inflation and zero; Profile/Review/Quiz routes assert same counts, overdue phase unchanged. |
| AC7 migration | New mixed legacy-origin reads; permanent-award retention is inherited source/test evidence (named below), not a new active-policy persistence assertion. Actual migration dry-run/apply/rerun/reconciliation remains `.trellis/tasks/11-11-memory-state-migration/verification.md`, including retained mastered/date, eligible1/preserved1/losses0/would_seed0/skipped2 disposable CLI example. No startup backfill/new production run. |
| AC8 durability/permissions | New read/selection scope and replay authority; affected core/adapter rollback/retry/account-bound recovery tests plus real PG core freeze/serialization provenance below. No two-HTTP atomicity or skipped-test PG claim. |
| AC9 experience | Broader154browser +original14projection/4admin, followed by15 projection cases after findings correction (overlapping selections); answer meaning/keyboard/audio/save/achievement/subject recovery preserved; widths/themes/reduced-motion/nooverflow20PNGs; formal zero Quiz-only days/backend no LearnSession;45offline tools/lint/build. No native/real-device/manual-hearing or paid provider evidence. |

### Inherited PG / migration authority (separate from new runs)

- Core final independent recheck **PASS**, `/tmp/easyspeak-memory-state-review.a08ffde5.md`, read-only review of actual service/tests and prior execution reports. Core real isolated PostgreSQL16.15 proof is in `.trellis/tasks/11-11-memory-state-migration/verification.md` and `/tmp/easyspeak-memory-state-implementation.e024e0c2.f1143922.md`: final34PGtests=33actualpasses+1historical corrupt-FK SQLite-only skip, lock observation `pg_stat_activity.wait_event_type='Lock'`, freeze drains admitted writer commit/rollback, rollback of attached histories/awards, fresh policy fencing and same-user serialization. No containers/network created by this child and no policy helper/reducer/locking rewrite.
- Core migration dry-run creates no memory tables, explicit apply/rerun preserves dates/mastery/checkpoint/no policy row; reconciliation/loss gate remains required before any future activation. Prior test environment/cleanup details remain with core, not implied to be this run's environment.
- Adapter independent recovery **PASS no issues**, `/tmp/easyspeak-memory-activity-review.1073b0c2.md`; inherited201browser/lint/build and real SQLite integration are NOT adapter PostgreSQL concurrency proof. New34PG skips do not improve that claim.

## Remaining gates / limits

- [x] Required independent reviewer accepts this child's code/evidence after scoped findings correction: `/tmp/easyspeak-memory-experience-final-review.md`, PASS/no new issues, source/evidence inspection without reviewer test reruns.
- [x] Parent fresh complete local backend/browser regression and AC1–AC9 acceptance:444backend collected/410passed34opt-inPGskipped,492browser passed,45offline release tests passed, lint/build passed. See parent `.trellis/tasks/11-11-unified-memory-ladder/verification.md` for commands, logs, inherited actual core PG33pass/1skip and limitations.
- [ ] User acceptance.
- [ ] Any separately approved production dry-run/migration/enable/deploy/commit/archive.

The historical independent BLOCK on F1/F2 is retained below; both corrections now have independent recheck PASS and parent complete local regression PASS. User acceptance and production/release authority remain separate. No large-dataset load benchmark (projection materializes PUBLIC memory rows and admin iterates users). New route/filter tests use local SQLite and mock browser APIs; real PG adapter/full production concurrency is not newly proven. Historical native SIGBUS unresolved; if it recurs preserve the first failure and ask parent, do not loop unchanged suites. No preimplementation pixel captures, physical-device or human listening approval. Production/credentials/provider/native operations remain unauthorized.

### Corrected permanent-award evidence attribution

`backend/tests/test_memory_projection.py::MemoryProjectionTests.test_achievement_active_public_mastery_and_permanent_awards` checks `_achievement_metrics`/PUBLIC mastery qualification only; its name is not evidence of a persisted-award assertion. No backend test or business logic was changed for this correction. Actual inherited persisted-award tests in `backend/tests/test_achievement_feedback.py`, already included in the previously passing affected backend selection, are:

- `test_existing_persisted_award_is_authoritative_after_gap` (lines247–257): seeds a90-day-old persisted `streak_30`; collection remains unlocked with its original `unlocked_at` while `active_streak_days` is0.
- `test_accuracy_requires_twenty_and_eighty_percent_then_stays_permanent` (lines259–280): earns an award, advances20days and submits20wrong answers; no new unlock signal, award stays unlocked and persisted award set equals the earned set.
- `test_ultimate_backfills_full_permanent_history_and_never_relocks` (lines606–627):17standard awards plus ultimate yield18 persisted rows; after60days ultimate remains unchanged, and quiet backfill does not announce a newly earned award.

These inherited assertions support existing permanent18-award behavior; they are not newly added active-policy persisted-award coverage or new PG proof. Existing18 thresholds/awards and backend implementation are unchanged. Migration preservation remains the separately inherited core migration evidence.

## Independent findings correction — local candidate, recheck pending

Independent review `/tmp/easyspeak-memory-experience-review.md` returned BLOCK with F1/P1 and F2/P2. Both findings are corrected locally; this is not a reviewer PASS. Task remains `in_progress`, policy remains disabled, and independent recheck plus parent fresh final broad regression/user acceptance remain unchecked.

- **F1:** `Review.tsx` mastered hint now says `记忆计划第 4 阶`, not `通过 15 天检验`. New actual `/review` UI regression supplies an aggregate whose sole mastered item is `origin: legacy_mastered` with legacy verification pending; it asserts count1, mastered/legacy badges, neutral hint, and no historical fifteen-day proof claim. No origin API/backend change or count redefinition.
- **F2:** Backend `range(10, 68)` is58 unique items, page sizes50+8 and50 issued checks; browser mock63 is separate. Corrected test table, E6 and AC6/AC7 attribution. The new projection achievement test proves qualification metrics only; actual inherited persisted-award test names/assertions are cited separately. Backend source/tests unchanged, so the prior154passed/34PGskipped affected selection was not rerun merely for documentation.
- **Fresh bounded validation:** `cd web && npm test -- tests/memory-projection.spec.ts` → **15 passed (17.5s)**; `/tmp/easyspeak-memory-experience-findings-fix-browser.log`. `cd web && npm run lint` and `cd web && npm run build` → passed; `/tmp/easyspeak-memory-experience-findings-fix-lint.log`, `/tmp/easyspeak-memory-experience-findings-fix-build.log`. Earlier14/18/154 browser results remain historical, overlapping selections, not fresh broad acceptance.
- **Preservation:** All20 original screenshots/manifests, pre-fix source/docs and original implementation report retained under `/tmp/easyspeak-memory-experience-findings-fix-artifacts/before/`; refreshed20 screenshots and hashes remain under the original screenshot directory, with a separate after manifest/change list in findings-fix artifacts.11 hashes changed:10 Review captures and Profile1024/light (no Profile code change); no pixel-identical or manual visual acceptance claim is made. Original generated/baseline preservation records are intact.
- **Intermediate local artifact-script errors, not test failures:** initial backup path expression raised `TypeError: unsupported operand type(s) for +: 'PosixPath' and 'str'`; source/docs/report backup had completed, screenshot backup resumed after correcting parentheses. A documentation update script then raised `AssertionError` on an expected test-reference spelling missing its class name; its three document edits had completed, and the scoped specification was corrected by exact replacement. Both errors and recovery are retained in the findings-fix report/artifacts. No browser/lint/build failure or native crash occurred in this follow-up.
