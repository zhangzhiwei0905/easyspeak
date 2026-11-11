# Experience/shared projection candidate handoff — 2026-11-11

## Status and authority

E1–E8 bounded local candidate implemented; **independent review accepted after F1/F2 correction on2026-11-11 (`/tmp/easyspeak-memory-experience-final-review.md`, PASS/no new findings); parent final acceptance remains pending**. This task stays `in_progress`. Core and adapter work in the same working tree was accepted before this child started; this handoff does not claim authorship of those changes. No staging/commit/reset/checkout/push, release version, production/SSH/provider/paid calls, credentials, native sync, package installation, migration application or policy activation occurred. Default policy remains disabled; no startup backfill or partial route activation was added.

## Source inventory / API

| Changed source | Functions / responsibility |
| --- | --- |
| `backend/app/utils/memory_projection.py` (new) | `memory_enabled`, `PublicMemoryItem`, `PublicMemory.average_step/select`, `public_memory`, `QUEUE_FILTERS`: one typed PUBLIC course-memory inventory/count projection |
| `backend/app/utils/memory_activity.py` | `pending_items`: shared union of current pending_error OR legacy_pending; one typed item |
| `backend/app/utils/achievements.py` | `_achievement_metrics`: active/frozen mastery qualification from shared PUBLIC counts; disabled legacy unchanged; permanent awards/18 thresholds unchanged |
| `backend/app/routers/admin.py` | `list_users`: same PUBLIC learned_items and mean 0–4 step; deliberately no editorial visibility widening |
| `backend/app/routers/review.py` | `_get_memory_summary`, `get_review_overview`, new `get_memory_queue`, `_memory_due`, `get_due_reviews`, `get_progress_summary`: shared counts, full unique totals, pagination/filter/selection and immutable server-issued assessment contexts |
| `backend/app/routers/quiz.py` | `get_quiz_stats`: shared optional memory counts; wrong generation uses shared pending_items |
| `backend/app/schemas/user.py`, `backend/app/schemas/quiz.py` | `MemoryCounts`, `MemoryQueueResponse`, optional summary/overview/item/stats memory fields and additive queue metadata |
| `web/src/types/api.ts` | Typed memory counts/items/queue and optional existing API metadata |
| `web/src/components/MemoryQueue.tsx`, `web/src/components/MemoryQueue.css` (new) | `MemoryQueue`, `MemoryBadges`, typed filters: state and independent task badges, full count/pagination/selection, existing tokens/loading/error/retry, no client scheduling |
| `web/src/pages/Review.tsx` | Immutable stored filter/selection request, default due for older drafts; saved draft priority; empty request cleanup; snapshot labels; capability-refresh refetch/notice; truthful all-correct vs mastery copy; existing save/audio path retained |
| `web/src/pages/Profile.tsx` | Four metrics retained; active shared mastery plus consolidating/due subtitle; formal day/zero semantics retained |
| `web/src/pages/Quiz.tsx` | Wrong entry reports typed item count, separate pending vs historical verification; loading/error/zero truthful; link to memory plan |
| `web/src/pages/Admin.tsx` | Clarifies PUBLIC inventory and 0–4 mean-step vs mastery label, disabled legacy semantics in title |
| `backend/tests/test_memory_projection.py` (new) | 11 source-named integration tests, disposable SQLite, frozen projection AND real publication helper after Shanghai 09:00 |
| `web/tests/memory-projection.spec.ts` (new) | 15 mock-route browser tests (14 original plus the legacy-inclusive mastered-copy regression), cross-page counts, queue states/recovery, selected correction and current-authority refetch, responsive/theme screenshots |

Additive `GET /review/queue?queue_filter=due&offset=0&limit=50`: projection_version=1, policy_mode, named counts, items, full total, offset, limit (1–100). Read-only; does not issue assessments. Filters: due/overdue/pending_error/legacy_pending/correction_today/consolidating/mastered/all. Each typed item carries versioned state, phase, independent flags, text/meaning, supported contextual question-type history. Disabled capability explicitly empty; frozen read-only.

`GET /review/due` accepts queue_filter and optional comma-separated item_keys such as `word:1,phrase:1`. It validates public scope AND selected filter membership, fixes actual fallback checks before answers using the existing builders, issues at most 50 while reporting full matching unique total. Existing issued activity/settings remain immutable on replay. Server selection only; no client check-list reduction. Legacy disabled behavior remains compatible.

## Semantic inventory / E1–E8

- **E1/E2:** All valid steps/origins use exhaustive step4 mastered vs steps0–3 consolidating, independent of dates. Existing typed Word/Phrase + publication gate prevents hidden/future/deleted/dictionary/collision leakage. Unlearned is visible COURSE scope minus states, not formal course completion. Profile, Review summary/overview/queue, Quiz stats/wrong selection, achievements and admin share this projection when active OR frozen. Admin uses the same PUBLIC scope, no implicit wider editorial count. Legacy mastery/window formulas only execute with disabled policy.
- **E3/E4:** Overdue step4 remains mastered plus pending-due badge. Current error, legacy verification and optional correction today are independent. Wrong source is unique typed item with historical type context; legacy verification is not today's error. Optional correction is not a formal due check or promotion claim.
- **E5:** checked_on yields distinct typed/day all-source due pass OR fail; passed_on excludes later failure. Acquisition/early practice/correction do not count. Due failure reschedules tomorrow and remains optionally correctable; core reducer/receipt/lock behavior untouched.
- **E6:** Backend fixture has58 unique items, pages50+8 and50 issued checks; browser mock has63 items. Both distinguish full total from page size and exercise typed selection. Loading, error/retry, real zero, frozen/disabled capability and large counts are distinct. No frontend scheduler. Accepted-old snapshots never paint live current state; capability_refresh refetch is asserted with changed authoritative counts (63→62).
- **E7:** Existing tokens/components and four Profile metrics retained: two columns below768, four from768. 360/390/768/1024/1440, both actual app themes and reduced-motion checked; long Chinese and counts have no horizontal overflow. Existing feedback/audio/keyboard/save/achievement regressions ran. No new completion sound or award pathway.
- **E8:** Detailed parent AC1–AC9 mapping, actual commands/logs and separate inherited core PG/migration proof in verification.md. Permanent awards retained by unchanged authority, with inherited persisted-award evidence cited below; formal days not inferred from Quiz-only state. This is a candidate evidence collection, NOT a new PG concurrency claim or independent acceptance.

## Local candidate result

- Affected backend: **188 collected =154 passed +34 opt-in PG skipped**, 8.72s. Includes 11 new projection tests and existing adapter/core/route/publication/award tests, not full backend.
- Broader affected browser: **154 passed**, 5.0min. Latest new projection+admin run **18 passed**, 19.4s; final strengthened projection-only run **14 passed**, 16.7s (overlap, do not add totals).
- Offline release tools **45 passed**; frontend lint and production build passed. `git diff --check` and empty-index check passed.
- 20 dedicated Profile/Review screenshots outside repository; 16 previously clean tracked generated PNGs restored ONLY with exact `git show HEAD:<path>` bytes after preserving generated versions, and25 generated untracked PNGs moved to `/tmp`. Exact before/after and after-capture manifests preserved. Design and Qwen scopes remain clean; Qwen task.json hash matches initial baseline.

## Review boundary / next step

- [x] Independent child reviewer approves actual candidate source/evidence: final recheck PASS2026-11-11, source/evidence inspection only; initial BLOCK and exact correction remain in verification.md.
- [x] Parent fresh complete local regression and AC1–AC9 acceptance passed:444backend collected/410passed34opt-inPGskipped,492browser passed,45offline release tests passed, lint/build passed. Exact commands/logs/limits in parent `verification.md`.
- [ ] User acceptance; any production dry-run/migration/enable/deploy/commit/archive is separately authorized.

No new PG containers/network were created; new read-model integration tests are SQLite-only. Real PG lock/freeze proof is inherited from the already reviewed core, not from skipped tests. Adapter concurrency is not promoted to PG proof. Earlier native SQLite SIGBUS root cause remains unresolved; no crash occurred in these affected runs and no blind native-crash retry happened. Real-device/manual listening/production migration and large-dataset performance benchmarking are not covered. Full pre-change visual screenshots were not captured by this child; initial clean-file manifest and exact baseline PNG preservation are available, not a claimed before/after visual regression approval.

### Corrected permanent-award evidence attribution

`backend/tests/test_memory_projection.py::MemoryProjectionTests.test_achievement_active_public_mastery_and_permanent_awards` checks `_achievement_metrics`/PUBLIC mastery qualification only; its name is not evidence of a persisted-award assertion. No backend test or business logic was changed for this correction. Actual inherited persisted-award tests in `backend/tests/test_achievement_feedback.py`, already included in the previously passing affected backend selection, are:

- `test_existing_persisted_award_is_authoritative_after_gap` (lines247–257): seeds a90-day-old persisted `streak_30`; collection remains unlocked with its original `unlocked_at` while `active_streak_days` is0.
- `test_accuracy_requires_twenty_and_eighty_percent_then_stays_permanent` (lines259–280): earns an award, advances20days and submits20wrong answers; no new unlock signal, award stays unlocked and persisted award set equals the earned set.
- `test_ultimate_backfills_full_permanent_history_and_never_relocks` (lines606–627):17standard awards plus ultimate yield18 persisted rows; after60days ultimate remains unchanged, and quiet backfill does not announce a newly earned award.

These inherited assertions support existing permanent18-award behavior; they are not newly added active-policy persisted-award coverage or new PG proof. Existing18 thresholds/awards and backend implementation are unchanged. Migration preservation remains the separately inherited core migration evidence.

## Independent findings correction checkpoint

F1/P1 neutral mastered copy and its legacy-inclusive Review regression are locally fixed; F2/P2 backend58/browser63 and inherited permanent-award evidence attribution are corrected above. Fresh focused projection browser:15 passed (17.5s); lint/build passed. See active child `verification.md` for exact commands/logs, preserved before/after artifacts and intermediate artifact-script errors. Original independent verdict was BLOCK; independent recheck `/tmp/easyspeak-memory-experience-final-review.md` is now PASS/no issues and parent fresh complete local gates also passed. User acceptance and any commit/archive/production release remain separate; see parent `verification.md`. Task stays in_progress; policy disabled; no production/Git authority.
