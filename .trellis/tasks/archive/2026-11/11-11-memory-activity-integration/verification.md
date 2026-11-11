# Activity integration verification — 2026-11-11 resumed worker

Status: candidate, independent approval pending. No activation/backfill/production operation or new concurrency claim. No requirements/global/native dependency changes. No staged files.

## Scope and evidence

- `backend/tests/test_memory_activity.py`: 18 new discovered sequential file-SQLite/API regressions. Actual grouped issued-question grading/per-question history; early negative checkpoint vs final completion; omitted/unknown checks; receipt-only completion rejection; immutable first answers; user/type/hidden rejection; injected rollback of all writes; frozen exact replay; immutable accepted plus newer current state; pre-due midnight deferral; enabled legacy unknown/negative; disabled legacy history; actual Learn issuance/replay and separate progress/report acks; Review fixed checks/binary history/fallback; typed pending wrongbook; typed publication reference protection; Learn first failure surviving final correction.
- `backend/tests/test_publication_quality.py`: intentionally replaced `test_quiz_results_never_mutate_review_schedule` with positive v2 unified scheduling/exact history replay while legacy UserProgress stays unchanged. Existing visibility/favorites/publication protections retained. New activity suite adds invalid/hidden/user/type no-write coverage.
- `web/tests/memory-activity.spec.ts`: three new browser tests: exact durable checkpoint before network + offline retry + immutable first answer; archived request identities/auth-subject isolation; actual Quiz v2 reload + failed final-save retry uses exact receipt-reference envelope.
- Updated old four-choice recall tests to binary labels/transport0/4 without removing guarded Enter/audio/meaning/save/award assertions. Updated exact Review due mock paths for versioned query parameters.

## Commands and results

1. `cd backend && DATABASE_URL=sqlite:// .venv/bin/python -m unittest tests.test_memory_activity`: initial fixture import/name errors corrected; first valid run15 tests passed,0 skipped. The final suite includes18 new tests.
2. `cd backend && DATABASE_URL=sqlite:// .venv/bin/python -m unittest discover -s tests`: **failed**,429 run/16 errors/34 skipped. Existing `test_review_quiz.py` creates its engine from DATABASE_URL without StaticPool, so in-memory SQLite crossed threads and produced `SQLite objects created in a thread can only be used in that same thread` / `no such table: users`. This was an invalid full-suite fixture configuration, NOT silently retried as success.
3. Full suite with unique disposable **file** SQLite: first429 run/2 errors/34 skipped. Found actual adapter `NameError: name 'public_typed_item' is not defined` in legacy wrongbook/stats. Added missing import; no unrelated tests patched.
4. Final full suite: `fixture=$(mktemp /tmp/easyspeak-activity-final.XXXXXX); cd backend; DATABASE_URL="sqlite:///$fixture" .venv/bin/python -m unittest discover -s tests; rm -f "$fixture"`: **432 run,398 passed,34 PostgreSQL skipped; exit0,49.766s**. Log `/tmp/easyspeak-activity-backend-final.log`; exit file `/tmp/easyspeak-activity-backend-final.exit`. Non-failing existing diagnostic: `read provider settings from DB failed: (sqlite3.OperationalError) no such table: app_settings`; no actual provider invoked. No Pydantic serializer warnings remain.
5. `cd web && npm run lint`: passed, final log `/tmp/easyspeak-activity-lint-final.log`.
6. `cd web && npm run build`: passed, final log `/tmp/easyspeak-activity-build-final.log`; existing large bundle warning/PWA generated files, no new dependency.
7. Initial relevant Playwright batch:117 tests,114 passed/3 failed. Found actual Review `再来一轮` restoring acknowledged summary; fixed by archiving round/request before explicit new-round start. Updated old audio test to expect durable Quiz refresh, preserving narration/exit assertions. Focused rerun of those three regressions passed.
8. Intermediate new-browser runs exposed development StrictMode's duplicate stable issuance and ack-before-reload race in test expectations. Test now records initial issuance count and waits durable receipt acknowledgement; actual helper offline uncertainty test separately verifies exact replay. Original logs retained: `/tmp/easyspeak-activity-browser.log`, `/tmp/easyspeak-activity-browser-target.log`, `/tmp/easyspeak-activity-browser-new.log`.
9. Final browser command: `cd web && npm test -- memory-activity learning-quality answer-feedback-consistency completion-audio completion-polish achievement-feedback achievements achievement-tiers ultimate-achievement answer-audio-assets experience`. Includes discovered `learning-experience-demo` by filename match. Final totals recorded below after completion. Log `/tmp/easyspeak-activity-browser-final.log`; exit file `/tmp/easyspeak-activity-browser-final.exit`.
10. `git diff --check`: passed. `git diff --cached --name-only`: empty. No staging/commit/reset/checkout/archive/push.

## Limits and next gate

SQLite proves sequential request/rollback/replay behavior only. This worker did NOT run new PostgreSQL tests or claim a new concurrency proof; previously accepted core PostgreSQL verification remains authoritative. Full shared projection/award UI is next child, not delivered here. New policy disabled by default; no environment/provider/paid/SSH/production calls. Independent review must evaluate activity contracts and next-child prerequisites before acceptance. Parent remains planning; child remains in_progress.

Screenshot preservation/restoration and final browser totals are appended below after final command completes.

## Final browser evidence and generated screenshots

Final browser command: **193 passed,0 failed,0 skipped,6.9m; exit0**. Covers
new memory tests and relevant learning-quality/answer-feedback/persistence/save
retry/audio/completion/achievements/responsive demo regressions with business APIs
and media mocked. No full unfiltered browser-suite claim. Mocked media tests may
emit a non-failing Vite `/user-exceptions/client` ECONNREFUSED after route teardown;
no live business/TTS/provider requests or paid providers used.

Parent confirmed full pre-resume status had NO design/ changes. Generated outputs
were preserved, then only confirmed known-clean tracked PNGs restored using
`git show HEAD:<exact path>` bytes; no reset/checkout/staging/blanket restoration.
Preservation root `/tmp/easyspeak-memory-activity-screenshots/`:

- `design/achievement-redesign/screenshots/`: brand-navigation-1440.png,
  earned-1440.png, earned-360.png, earned-dialog-1440.png, earned-dialog-360.png,
  fresh-unlock-1440.png, learning-ceremony-1440.png, learning-ceremony-390.png,
  learning-ceremony-dark-390.png (nine tracked restored). Newly generated untracked
  earned-summary-390.png moved to preservation root, not deleted.
- `design/ux-references/easyspeak-2026-10-30/screenshots/`: -profile-1440.png,
  -profile-390.png, quiz-sort-1440.png, quiz-sort-360.png, today-1024.png,
  today-1440.png, today-1920.png, today-360.png, today-390.png, today-768.png,
  today-viewport-1024.png, today-viewport-1440.png, today-viewport-1920.png,
  today-viewport-360.png, today-viewport-390.png, today-viewport-768.png,
  word-recall-390.png (17 tracked restored; copies in preservation `ux-references/`).

No remaining design/ modifications. Final `git diff --check` passed; staged list
empty. Preexisting core/planning and unrelated Qwen task changes preserved.


## Independent recovery review follow-up — 2026-11-11

Independent `/tmp/easyspeak-memory-activity-review.md` BLOCK findings F1/P1, F2/P1, F3/P2 have implementation fixes and targeted regressions; **independent recheck remains pending**. Active child remains in_progress, parent planning, next-child blocked; policy disabled/default unchanged. No core reducer or transaction/lock changes.

### Source fixes (separate from coverage)
- F1: `web/src/lib/learningPersistence.ts` now uses authenticated-subject scoped authoritative Learn draft/result keys (`easyspeak_activity:v2:<encoded subject>:learn-draft:<content>:<type>` / `learn-result:<content>:<type>`), writes `ownerScope`, and validates it before restore/entry detection. `LearnSession.tsx` writes that owner marker. Old global `easyspeak_learn_draft:*` / `easyspeak_learn_result:*` remain untouched. Owner-bound/global v2 records are not adopted by the next login; genuinely unassigned legacy records can still be read without deleting originals. Account A data survives B's own issuance.
- F2: `QuizPlay.tsx` derives attached per-question history from actual issued check IDs + immutable first responses on restore AND before sealing/submitting. A failed second local store cannot discard the first response. Restored choice/reorder/submitted UI uses that response. Previously sealed malformed attached history is preserved under subject-scoped `quiz:<mode>:<category>:unreconciled-final` before deterministic history repair; sealed memory evidence stays byte-equivalent, no correction replaces first response, backend validation unchanged.
- F3: exit copy distinguishes resumable local answers, possibly synchronized first-failure checks, and unconfirmed final hand-in.
- Follow-up source regression discovered in full browser discovery: importing memoryActivity from learningPersistence pulled Vite-only api.ts into Node. Extracted minimal side-effect-free `web/src/lib/activityStorage.ts` shared by both; existing memory helper export remains compatible. Added Node discovery import regression. Supervisor approved source fix and browser/static reruns only after backend runtime error; no runtime/provider switch or backend retry.

### Added coverage
- `web/tests/memory-activity.spec.ts`: now11 tests (8 added): actual Learn A→B for unfinished v2 draft and progress-ack/report-pending; A restores/report-only retry after reload with exact report; Quiz one-off page-draft setItem fault after first-response store, both immediate retry/reload; previously poisoned final history repair with unchanged evidence; old global owner-bound/unassigned preservation; actual v2 Review three-checkset reload, failed final exact retry, quiet acknowledged summary restore and new-identity reround; safe Node import.
- `backend/tests/test_memory_activity.py`: now19 sequential/API tests (1 added): actual Quiz failure → same-day actual Learn correction retains pending/step0 → next due actual Review fullcheck pass clears pending/promotes1; original negative receipt replay after midnight and after newer Review pass does not rewrite current state; duplicate Review does not append history.
- `web/tests/experience.spec.ts`: existing entry fixture now explicitly removes its own scoped mock-subject draft as well as old global draft when simulating completed/removed drafts. All independent entry assertions retained.

### Final commands/results and limits
- `cd backend && DATABASE_URL=sqlite:// .venv/bin/python -m unittest discover -s tests -p test_memory_activity.py`: **19 passed**,1.224s (`/tmp/easyspeak-recovery-backend-target.log`). File-SQLite fixtures are created per adapter test; no PG/concurrency claim.
- `fixture=$(mktemp /tmp/easyspeak-recovery-full.XXXXXX); (cd backend && DATABASE_URL="sqlite:///$fixture" .venv/bin/python -m unittest discover -s tests); rm -f "$fixture"`: **FAILED runtime exit138**, `/bin/bash: line 1: 85874 Bus error: 10 ... .venv/bin/python -m unittest discover -s tests`, before totals. Original `/tmp/easyspeak-recovery-backend-full.log` retained. **Not retried**, per supervisor. No final full-backend pass claimed; previous432/398pass34PGskip is historical pre-recovery proof only. Parent must separately assess runtime failure; required final full-backend gate unresolved. No global/native/dependency/runtime changes.
- `cd web && npm test -- memory-activity`: targeted10 passed before Node regression addition,17.0s; final full batch includes all11. Earlier resumed7 passed13.3s. Prior interrupted run5pass2fail (invalid mock missing word property, interrupted devserver); first expanded9pass1fail used wrong Review submit label; corrected tests, not business contracts.
- `cd web && npm test -- memory-activity learning-quality answer-feedback-consistency completion-audio completion-polish achievement-feedback achievements achievement-tiers ultimate-achievement answer-audio-assets experience`: **final201 passed,0failed0skipped,7.1m**, `/tmp/easyspeak-recovery-browser-confirmed.log` + exit0. Includes filename-matched learning-experience-demo. Earlier discovery failed Vite import regression (fixed above); first complete run200pass1fail (entry fixture only deleted old global draft), retained `/tmp/easyspeak-recovery-browser-final.log`; corrected entry alone passed then full201 passed, not silently retried unchanged.
- `cd web && npm run lint` and `npm run build`: final passed, `/tmp/easyspeak-recovery-lint-final.log`, `/tmp/easyspeak-recovery-build-final.log`, static exit0. Final production source unchanged after these checks; subsequent edit only test fixture.
- `git diff --check`: passed (`/tmp/easyspeak-recovery-diffcheck.exit`0). `git diff --cached --name-only`: empty (`/tmp/easyspeak-recovery-staged.txt`). No staging/commit/reset/checkout/task archive/activation/production/provider/paid request.
- Full pretest status `/tmp/easyspeak-recovery-resume-prestatus.txt` confirms no design changes. Preserved28 exact generated tracked PNGs and restored only those baseline-clean files via `git show HEAD:<path>` bytes; generated untracked earned-summary PNG preserved/moved. Exact29 paths `/tmp/easyspeak-recovery-screenshots/manifest.txt`, outputs under same root. Includes three newly generated UX screenshots (-library-1440,-practice-quiz-1440,-practice-review-1440), baseline also clean. Final design diff empty. No unowned output deleted.

### Parent diagnostic follow-up — 2026-11-11

The worker's no-retry report above is historical and remains truthful. Parent inspected local macOS crash report `Python-2026-11-11-161447.ips`: EXC_BAD_ACCESS / SIGBUS / KERN_PROTECTION_FAILURE, faulting native stack `libsqlite3.dylib sqlite3WalkExprNN` → `sqlite3WalkSelect` → `sqlite3SelectPrep` → `sqlite3Prepare`. This locates the native failure but does NOT prove a root cause or fix. No overlapping unittest processes were present.

Parent then ran one controlled diagnostic using the SAME local `.venv/bin/python -X faulthandler -m unittest discover -s tests -v`, `PYTHONFAULTHANDLER=1`, `DATABASE_URL` pointing at a unique disposable local SQLite file. No source/dependency/runtime changes or production/provider calls. **Exit 0: Ran 433 tests in 48.879s, OK (skipped=34): 399 passed +34 opt-in PostgreSQL skipped.** Full log `/tmp/easyspeak-parent-recovery-backend-diagnostic.log`; exit record `/tmp/easyspeak-parent-recovery-backend-diagnostic.exit`. Disposable DB and sidecars removed. The final backend execution gate is satisfied by this fresh run, not by the pre-recovery 432-test run. Original Bus error log and earlier fixture failures remain retained; intermittent suite/native SQLite stability is NOT claimed fixed.

### Independent accepted gate — 2026-11-11

`/tmp/easyspeak-memory-activity-review.1073b0c2.md`: **PASS / OK with notes**, F1/F2/F3 fixed, no new source findings; source + supplied actual evidence inspection only, no reviewer reruns. Fresh full-backend gate accepted along with201 browser pass/lint/build. Original SIGBUS and earlier failed attempts remain disclosed; root cause NOT claimed fixed.

Adapter integration is ready for approved experience-child work. No new PG adapter concurrency proof; shared projections/capability presentation are intentionally next-child work. Policy remains default-disabled, no startup backfill or production/commit/archive/release authorization.

## Formal Learn completion projection fix — 2026-11-11

Post-release Home 今天的节奏 exposed a missed compatibility projection: active Learn
saves returned before creating formal `UserProgress`. The adapter now upserts that row
only after a newly claimed v2 progress save and in the active legacy compatibility path,
using CURRENT memory step/due date rather than the old scheduler. Exact replay remains
exact-once; Quiz still creates no formal Learn completion.

The authenticated phrase regression proves `/daily/today` moves0/1→1/1 with one progress
row/report on replay. Focused20 and related87 tests passed; fresh full backend collected
445 =411 passed +34 opt-in PostgreSQL skips. Patch0.13.1 is live after isolated
PostgreSQL candidate/rollback smoke,95 current +24 old public resource hashes, published
mobile/desktop checks and12 changelog cases. Production verification created no learning
activity. See `docs/deployments/2026-11-11-daily-learning-progress.md`.
