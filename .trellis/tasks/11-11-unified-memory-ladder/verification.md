# Unified memory ladder — local integrated acceptance

## Status and authorization

2026-11-11: all three implementation children have passed their scoped independent reviews, and parent fresh complete local regression passed. **Local implementation/automated acceptance is complete; user acceptance and any release remain separate.** The four Trellis tasks stay `in_progress` until a separately authorized closeout/archive. No Git stage/commit/push/archive, production/SSH/database access, production migration, policy activation, deployment, native sync or paid provider call was performed for this task. HEAD remains `138a999` and the index is empty.

Policy is default-disabled. Startup creates additive memory tables under the PostgreSQL DDL advisory lock; it does NOT backfill historical states or enable policy. Active/frozen behavior was exercised only in disposable fixtures and mocked browser flows, not production.

## Fresh parent complete regression

Runner: `/tmp/easyspeak-unified-memory-final-check.py`; machine-readable exact commands, timestamps, return codes and durations: `/tmp/easyspeak-unified-memory-parent-final/status.json`.

| Command and scope | Actual result | Log |
| --- | --- | --- |
| `cd backend && .venv/bin/python -X faulthandler -m unittest discover -s tests -v`, unique disposable SQLite `DATABASE_URL`, `PYTHONFAULTHANDLER=1` | **444 collected: 410 passed, 34 opt-in PostgreSQL skipped**, 49.918s, exit0 | `/tmp/easyspeak-unified-memory-parent-final/backend.log` |
| `cd web && npm run lint` | passed, exit0 | `/tmp/easyspeak-unified-memory-parent-final/lint.log` |
| `cd web && npm run build` | TypeScript/Vite/PWA passed; 92 precache entries; existing large-chunk warning is not a failure | `/tmp/easyspeak-unified-memory-parent-final/build.log` |
| `python3 -m unittest discover -s deploy -p 'test_release_*.py' -v` | **45 passed**, 0.284s, exit0; offline tests, NOT deployment | `/tmp/easyspeak-unified-memory-parent-final/release-tools.log` |
| `cd web && npm test` | **492 passed, 0 failed, 0 skipped**, 11.6min, exit0; complete browser suite | `/tmp/easyspeak-unified-memory-parent-final/browser.log` |
| `git diff --check`; empty staged index; unchanged unrelated Qwen task | passed | final integrity check |

The final parent pass is after the last business-source correction (`Review.tsx` neutral mastered hint) and all new tests. Later edits are acceptance documentation only. No dependency/runtime change or unchanged-suite retry was required for this final run. Browser tests mock business/provider APIs; no production exercise writes. Disposable backend DB/sidecars were removed.

## Independent review gates

All reviewers performed read-only current-source/supplied-evidence inspection, not test reruns. Parent execution above is separately attributed.

1. **Core/migration:** `/tmp/easyspeak-memory-state-review.a08ffde5.md`, PASS after the policy-freeze race fix. Successful freeze caller COMMIT drains admitted writers; user-first locking plus transaction-held policy `FOR SHARE`; no helper commits.
2. **Three activity adapters:** `/tmp/easyspeak-memory-activity-review.1073b0c2.md`, PASS after authoritative Learn subject-scoping, immutable Quiz first-history reconciliation and truthful exit copy. Actual cross-source and recovery tests, plus fresh prior parent backend execution, inspected.
3. **Shared experience/projection:** initial `/tmp/easyspeak-memory-experience-review.md` BLOCK retained; final `/tmp/easyspeak-memory-experience-final-review.md`, PASS/no new issues after two corrections:
   - Historical-inclusive mastered aggregate uses `记忆计划第 4 阶`, not an invented historical fifteen-day check. Actual legacy-inclusive Review regression is included in the full browser pass.
   - Backend fixture is **58 unique items, pages50+8**, while the browser mock is **63**; new achievement test covers PUBLIC qualification only. Persisted-award permanence evidence is explicitly inherited, not invented new active-policy coverage.

## AC1–AC9 acceptance mapping

| AC | Local evidence and conclusion |
| --- | --- |
| AC1 unified ladder | `backend/app/utils/memory.py`, `backend/tests/test_memory_state.py`; all three server-issued adapters in `backend/app/utils/memory_activity.py` and `backend/tests/test_memory_activity.py`. Acquisition→1 day, then3/7/15/30 relative intervals; typed word/phrase IDs remain distinct. Included in parent444-test result. |
| AC2 mastery/reset | Core tests cover promotion only after the fifteen-day check, step4 thirty-day maintenance, failure at every step→step0/tomorrow, no old review-count multiplier. Historical grandfathered step4 is explicitly provenance-preserving, not invented verification. |
| AC3 first evidence | Server fixes actual required checks, grades raw first answers; failure/skip/revealed/negative self-recall cannot become a pass after retry. Learn stage evidence + binary recall, Quiz typed aggregation, Review full required first-check set. Adapter tests plus `web/tests/memory-activity.spec.ts` in full suites. Normal exposure/listening/post-answer meaning are not scored hints. |
| AC4 daily consistency | Core and adapter tests cover both failure orders, same-day maximum advance, early/stale/delayed checks, Shanghai midnight and checkpoint retransmission. Old corrections remain corrections across midnight. Actual PostgreSQL core serialization/freeze proof is separately recorded below. |
| AC5 cross-activity wrong loop | Actual Quiz fail→same-day Learn correction→next-due Review pass test in `backend/tests/test_memory_activity.py`; shared projection tests all-source due-check deduplication, failed-due checked/notpassed/tomorrow, later failure clears passed but not checked fact, correction not second due check. Typed wrong queue retains type history and legacy verification separately. |
| AC6 exhaustive shared statistics | `backend/app/utils/memory_projection.py` consumed by Profile/Review/Quiz/achievement qualification/admin; same PUBLIC scope, state-step phase independent of due. New projection tests cover all steps, legacy five-day gap, hidden/future/deleted/dictionary references, typed collisions, duplicates and full totals58 versus50 page. Mock browser total63 is separate. Unlearned means visible course inventory outside memory plan, not formal course completion. |
| AC7 history migration | `.trellis/tasks/11-11-memory-state-migration/verification.md` records actual disposable dry-run/apply/rerun and reconciliation, preserved distinct mastered/dates, stable checkpoint/fallbacks/no overwrite, zero eligible mastered loss. No source histories or awards deleted. New projection test confirms PUBLIC mastery qualification only; actual inherited persisted-award assertions are `AchievementFeedbackTest.test_existing_persisted_award_is_authoritative_after_gap`, `.test_accuracy_requires_twenty_and_eighty_percent_then_stays_permanent`, `.test_ultimate_backfills_full_permanent_history_and_never_relocks` in `backend/tests/test_achievement_feedback.py`, all collected in final backend run. No real-production migration/count assessment performed. |
| AC8 persistence/permissions | Immutable contexts/envelopes and receipts, identical retry versus payload conflict, rollback of attached history/state/award, invalid/private/other-user rejection, subject-scoped recovery, first negative checkpoint and incomplete-positive rejection. Learn progress/report remain **two independent acknowledgements**, not a two-request transaction. No unacknowledged local data is claimed synced. New core PostgreSQL proof is not replaced by the34 skipped opt-in cases. |
| AC9 experience | Complete492-browser pass includes responsive/theme/reduced-motion, zero/loading/error/retry, queue filtering/paging/selection/capability refresh, cross-account/reload/dual-store/report-pending recovery, meaning/Enter ownership, answer SFX→TTS→Continue, cancellation, save-gated once-only completion and achievement detail/focus/wrapping regressions. Formal learning-day/course semantics and explicit zeros preserved; Quiz-only memory state does not fabricate LearnSession/day. |

## Actual PostgreSQL and migration evidence (inherited, not newly rerun)

Authoritative core record: `.trellis/tasks/11-11-memory-state-migration/verification.md`, final implementation report `/tmp/easyspeak-memory-state-implementation.e024e0c2.f1143922.md`, independent PASS above.

- Disposable official PostgreSQL **16.15**, Python **3.11.18**, SQLAlchemy **2.0.35**, psycopg2-binary **2.9.10**; individual read-only app/tests/scripts/requirements mounts, isolated owned network/tmpfs, no `.env` or Docker socket mount. Owned containers/network cleaned.
- Final PG selection: **34 collected, 33 actual PostgreSQL passes, 1 corrupt-FK SQLite-only skip**. Observed lock waits via `pg_stat_activity.wait_event_type='Lock'`, writer-first COMMIT/ROLLBACK and freeze-first fencing, stale policy identity refresh, same-user failure priority, receipt/first-write uniqueness, caller rollback including attached history/awards, concurrent additive DDL.
- Separate disposable migration CLI dry-run created no memory tables; explicit apply/rerun preserved checkpoint `2026-11-11`, historical mastered step4/original due `2026-11-01`, null fallback `2026-11-12`, version1, zero eligible mastered loss, no policy activation row. This is fixture evidence, not a production reconciliation report.
- Final parent34 skips are opt-in PG cases without configured fixture URL, **not PostgreSQL execution**. No new adapter-wide/end-to-end production PostgreSQL concurrency or load benchmark is claimed. Accepted core semantics were not rewritten by the projection/copy follow-up.

## Failure history, artifact preservation and limits

- Original worker backend crash `/tmp/easyspeak-recovery-backend-full.log`: `Bus error: 10`, exit138 before totals. Parent inspected native SQLite `sqlite3WalkExprNN`/`sqlite3Prepare`, then one controlled same-venv diagnostic passed433 tests (399pass34skip). Final candidate now passes444. These successes resolve execution gates but **do not establish that the intermittent native SQLite failure root cause was fixed**. Earlier unrelated StaticPool failures remain in core verification; no unrelated fixes hidden.
- First experience affected browser command timed out at240s after102 passing rows, no assertion failure; preserved `/tmp/easyspeak-memory-experience-browser-timeout.log`; increased command allowance then154 passed. This is timeout recovery, not a native-crash retry. Exact other intermediate local script/assertion/build corrections remain in child verification, not silently erased.
- Final complete browser run generated61 design PNG changes. Exact output bytes are preserved under `/tmp/easyspeak-unified-memory-parent-final/generated-screenshots/`; manifest `/tmp/easyspeak-unified-memory-parent-final/screenshot-preservation.json`. Restored only36 baseline-clean tracked screenshots from pretest byte copies;25 known new generated PNGs relocated, not discarded. No broad Git reset/checkout/clean. `design/` has no remaining changes.
- Representative parent screenshot inspection covered360px dark Review and1440px light Profile; reviewer also checked corrected narrow Review. Full suite screenshot assertions are not physical-device, exhaustive manual focus/pixel, human audio-listening, installed-PWA/autoplay or production-load approval.
- Projection materializes PUBLIC memory rows and admin iterates users; no large-dataset performance benchmark. Policy remains default-disabled; production dry-run, backups, per-user reconciliation, gate enable/rollback and release version/changelog require a separately approved release plan. Never restore an old dump over newer accepted events or reactivate an independent old scheduler after v2 writes.

## Handoff

Local implementation and automated verification are ready for user acceptance. The user has not authorized committing/archiving this work or touching production. Existing unrelated Qwen task is byte-identical to the recorded baseline. No business-source edits after the passing final suite; only evidence/checklist reconciliation follows.

## Production release addendum — 2026-11-11

The local-only snapshot above is historical. The user subsequently approved the grouped
work commits and production deployment, but not archival, journal closeout, Git push,
native sync or provider calls. Release preparation added a real candidate-image smoke;
its missing DailyContent category fixture was corrected in `3fffb99`, after which69
release-tool tests and the actual isolated smoke passed. No business source changed.

The production-shaped clone and the later fresh quiescent backup both passed explicit
apply/repeat/audit before production activation. Production completed164/164 seeds,
preserved138/138 eligible distinct mastered items and all original non-null due dates,
with0 mastered losses,0 date mismatches and0 remaining seeds. Seven stable fallbacks and
14 active wrong candidates are reported, not hidden. Policy is active and migration is
complete; no legacy scheduler was restarted after seeding.

API0.13.0 started at2026-11-11 19:25:30.127760 Asia/Shanghai after policy enable at
19:25:28.792399. Web live state was recorded at19:26:07. Runtime guards, public health,
OpenAPI memory queue/checkpoint/schema,95 current static hashes,23 old hashes, root and
Service Worker no-cache behavior passed. Published-browser verification passed165
applicable cases with business APIs mocked. Four tests requiring Vite `/src/*.ts` module
URLs were excluded from that published-bundle gate and are covered by the local492-case
suite; the other seven memory-activity cases also passed a clean focused rerun.
Production memory events/activities/final receipts remained0 during this verification.

The complete deployment, backup, correction and freeze-only rollback evidence is in
`docs/deployments/2026-11-11-unified-memory.md`. Generated published-test screenshots
were preserved under `/tmp/easyspeak-memory-published-screenshots`; the repository design
baseline is clean. Physical-device listening/PWA behavior and large-dataset performance
remain outside this evidence. Tasks stay in_progress; no archive or journal was made.

## Post-release daily-rhythm regression — 2026-11-11

The user reported that phrase learning did not update Home's 今天的节奏. The active
Learn adapter returned after unified memory writes without creating the formal
`UserProgress` row counted by `/daily/today`. The local fix atomically upserts that
compatibility row after a newly claimed v2 progress save (and in the active legacy
compatibility path), using CURRENT memory `step`/`due_on`, never the old scheduler.
Exact v2 replay does not increment counts; Quiz-only acquisition still creates no
formal Learn completion.

- `DATABASE_URL=sqlite:// backend/.venv/bin/python -m unittest tests.test_memory_activity -v` from `backend/`: **20 passed**. The new authenticated phrase lesson → progress/report → `/daily/today` regression proves 0/1 → 1/1, one progress row/report on replay and no legacy scheduler call.
- Related `test_review_quiz`, `test_publication_quality`, `test_achievement_feedback`, and `test_memory_projection`: **87 passed** across their individual runs.
- First full-suite attempt on a unique disposable SQLite file terminated with native **exit139 / Segmentation fault** in SQLAlchemy SQLite `has_table` during `test_admin_content_ai` setup, before totals. This is the already documented intermittent native SQLite instability, not a test failure or a claimed fix.
- Fresh isolated full-suite rerun with `PYTHONFAULTHANDLER=1`: **445 collected, 411 passed, 34 opt-in PostgreSQL skipped**, 51.264s, exit0.
- `npm --prefix web run lint` and `npm --prefix web run build`: passed. No frontend business source changed, so no new browser-suite result is claimed.

These are local results only. No commit, production access, deployment, provider call,
push, archive or Qwen change was made for this regression. A patch release requires a
new confirmation and version/changelog flow.

## 0.13.1 production verification — 2026-11-11

The user authorized the patch deployment, work commits and final archival. Release
`20261111-200643` is live; API0.13.1 started at20:16:50.839833 Asia/Shanghai after
conversation leases were0|0, and Web live state was recorded at20:17:22.182956.
Only `app/config.py` and `app/routers/learn.py` changed in the backend runtime.

The private backup and runtime environment are0600. Final new/compatible image smoke
passed on isolated PostgreSQL; release tools passed71 cases after three explicit tool/
fixture corrections. Public health, container image/logs, versioned links and final
`live` phase passed. All95 current plus24 previous hashed resources match expected bytes;
root and Service Worker use no-cache. Published-bundle mobile/desktop checks and12
changelog tests passed with business APIs mocked.

Policy remains active with one completed migration. States/assessments/events/final
receipts/UserProgress stayed174/30/10/2/157 before and after browser verification, so
the acceptance checks created no production learning activity. No Git push, native sync,
paid provider call or Qwen change occurred. Full operational evidence and limits are in
`docs/deployments/2026-11-11-daily-learning-progress.md`.
