# Activity integration handoff — 2026-11-11

Status: local adapter integration accepted after independent recovery recheck PASS on 2026-11-11 (`/tmp/easyspeak-memory-activity-review.1073b0c2.md`), no remaining F1/F2/F3 findings. Task remains in_progress pending separately authorized archival; parent remains planning until direct integration. Parent may now start the approved experience child; this gate does NOT enable policy or authorize production changes, activation/backfill, staging or commits.

## Contract and URLs

Existing `/api/v1/learn/session` and `/quiz/generate` accept optional `memory_version: 2` + stable `activity_id`; `/review/due` accepts those query parameters. Disabled policy keeps legacy response behavior. Enabled issuance fixes actual public typed items, exact accepted answers/question snapshots, source, opened Shanghai day and core assessment base version BEFORE answering. Same identity/settings returns the immutable issued response; changed settings/hidden items reject.

`memory_activity: {version:2,activity_id,source}` identifies v2 responses; Quiz/Review questions include `check_id`. Learn uses `word|phrase:<id>:stage2|stage3|stage4`. Existing write URLs `/learn/progress`, `/learn/report`, `/quiz/submit`, `/review/complete` optionally attach `memory`:

```json
{"version":2,"activity_id":"stable-id","source":"quiz","items":[{"item_type":"word","item_id":1,"answers":[{"check_id":"quiz:0","answer":"actual first text","revealed":false,"skipped":false}]}]}
```

`answer` is strict string or boolean (recall self-report), never client correctness. Revealed/skipped is negative evidence. Quiz uses actual issued accepted answers, preserves actual per-question scoring/history and groups outcomes by typed item. Review passes only if all actual fixed required first checks pass; requested step0/1..3/4 counts3/2/1 may fall back before issuance. Learn stage2/3 first failure remains failure after retry; stage4 spelling uses actual first text, recall uses binary self-report. Normal pronunciation/exposure/post-answer meanings are not scored hints.

New `POST /api/v1/memory/checkpoint` accepts only decisive negative evidence and creates NO final history, study day, completion award or victory. After checkpoint receipt, final item uses `receipt_id` plus full `completion_answers` (all actual checks/skips), NOT new `answers`; separate completion answers cannot rewrite recorded first answers or immutable receipt evidence. Receipt reference alone cannot fabricate completion.

`memory_results` carries each immutable `accepted` result, `receipt_id`, `duplicate`, and separate versioned `current`. Consumers must not overwrite newer state with stale accepted replay. Enabled legacy no-envelope requests return `capability_refresh`; unknown positives cannot promote/postpone/clear pending, known negatives reset through core. Old no-ID requests are not retroactively exactly-once. Disabled policy preserves old safe behavior. No old scheduler executes alongside active core scheduler.

## Schema and transaction ownership

Additive `memory_activities` stores user/activity unique fixed manifest, source, issued response and context; `memory_activity_answers` stores unique activity/check first raw response. Registered with explicit memory schema tooling only; no startup DDL/backfill/activation. Core reducer unchanged. Publication replacement guards include typed MemoryState/MemoryAssessment/MemoryEvent references, including issued unanswered checks.

Every request begins AchievementEvent/user lock before policy admission; core policy shared admission remains held to caller commit. Helpers flush, never commit. State/receipts/first answers/narrow final claim/attached history/awards commit atomically or rollback entirely, including validation/rejection/injected failure. Exact finalized frozen replay is read-only; new frozen finalization rejects. Progress and report are TWO independent Learn transactions/claims; progress does not fabricate LearnSession/day. Duplicate final claim never appends history. Quiz preserves per-question QuizRecord only, no formal study day. Review records binary actual outcome, not ladder step/accuracy multiplier.

## Browser persistence and old drafts

`web/src/lib/memoryActivity.ts` owns JWT-subject-scoped stable request IDs, full issued contexts, immutable first answers, assisted flags, exact checkpoint bodies, receipt acks and sealed final envelopes. Persist before network; flush uncertain checkpoint before sealing final. Refresh/offline retry uses exact payload. First-answer failures cannot be overwritten by correction. Final receipt references retain full separate completion history.

Learn retains legacy session/sessionless draft path, no 24h silent expiration; archives old identities/results rather than deleting data. `learningPersistence.ts` retains independent progress/report acks; victory only after both saves. Quiz persists questions/UI/timer/answers/final body/result; restores quietly and archives acknowledged result after completion navigation. Review persists fixed queue/UI/stats/pending item bodies/acks; unfinished activity resumes. Explicit `再来一轮` archives acknowledged round/request and creates a new identity (regression fixed during resumed run). Archived draft data is retained locally; no cleanup/retention policy introduced.

Binary recall is 还没记住 / 记住了 (legacy transport0/4, boolean evidence), NOT objective anti-cheat/mastery. Existing guarded Enter, post-answer meaning, SFX→TTS→queued Continue, audio cancellation/fail-open, once-only completion after successful saves, permanent18awards/responsive/reducedmotion retained by regressions.

## Next experience child (not implemented here)

Unify Profile/Review/admin/award projections and capability refresh behavior around versioned current memory state; replace legacy mastery presentation/counts and write safe stale-replay UI merging. Adapter due_count/public-filter plumbing is not full projection completion. Reconfirm activation prerequisites, independent review and PostgreSQL authority before any real rollout. Keep new policy disabled by default; no startup backfill or real activation.

See verification.md for exact validation totals, failed intermediate commands and limits. See checkpoint.md for resumed-run chronology. No new PostgreSQL concurrency claim; existing independently accepted core PostgreSQL evidence remains its own authority.


## Historical recovery candidate follow-up — 2026-11-11 (superseded by acceptance below)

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

## Final accepted adapter gate — 2026-11-11

Parent inspected native SQLite SIGBUS evidence and confirmed no overlapping unittest process, then ran one same-venv controlled diagnostic with faulthandler + unique disposable SQLite: `/tmp/easyspeak-parent-recovery-backend-diagnostic.log` and `.exit`, exit0, 433 collected, **399 passed/34 opt-in PG skipped**, 48.879s. No source/dependency/runtime changes. Original crash remains recorded above; root cause is NOT claimed fixed.

Independent read-only reviewer inspected source and actual fresh logs, **PASS / OK with notes**, F1/F2/F3 fixed and no new findings: `/tmp/easyspeak-memory-activity-review.1073b0c2.md`. Reviewer did not rerun tests. Final browser201pass/lint/build remain actual evidence; no new adapter PostgreSQL concurrency proof is claimed. Existing core actual PG freeze/serialization proof remains distinct.

Ready for the approved experience child: shared projections, state-based capability presentation and final integration are still future work. Policy remains default-disabled; no startup backfill, production, Git commits, task archival or release permission is implied.
