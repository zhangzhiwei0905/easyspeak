# Unified memory ladder — design

> Local implementation and validation approved by the user on 2026-11-11 after final review. Product rules and historical-mastered preservation remain as confirmed in `prd.md`. Only disposable local databases are allowed; no Git commits, providers, production access/migration, deployment or archival.

## 1. Boundaries and ownership

A single backend memory service owns scheduling and active wrong-state changes. Learn, Quiz and Review are adapters supplying evidence, not three schedulers. The frontend never sends a new ladder level or computes a next-review date.

Identity is `(authenticated openid, item_type: word|phrase, course item_id)`. The same numeric word and phrase IDs remain different entries. Identical text in different course item IDs is not merged in this release; dictionary favorites and content publication identity are unchanged.

Separate three concerns:

1. Memory state: consolidating or mastered for an encountered item; absence means unlearned.
2. Scheduling/tasks: due today, overdue and pending-error filters, which may overlap memory state.
3. Historical activities: LearnSession, QuizRecord and ReviewLog retain their existing historical meaning. A quiz memory check does not fabricate a formal LearnSession or finish a daily lesson.

## 2. Deterministic ladder

`step` represents the interval being waited for, not a count of all attempts.

| Current step | Meaning | Valid independent due pass | Failure |
| --- | --- | --- | --- |
| no state | first encounter/acquisition | create step 0, due tomorrow; no immediate mastery | create step 0, due tomorrow, pending error |
| 0 | wait 1 day, consolidating | step 1, next due +3 calendar days | step 0, tomorrow, pending error |
| 1 | wait 3 days, consolidating | step 2, next due +7 days | same reset |
| 2 | wait 7 days, consolidating | step 3, next due +15 days | same reset |
| 3 | wait 15 days, consolidating | step 4, mastered, next due +30 days | same reset |
| 4 | wait 30 days, mastered | stay step 4, next due +30 days | step 0, tomorrow, pending error |

For a new item acquired on Nov 11, all-due-pass dates are Nov 12 → Nov 15 → Nov 22 → Dec 7 → Jan 6. Mastery begins on Dec 7, after actually passing the 15-day interval, not when that interval is scheduled. The example assumes on-time checks; delayed passes schedule from the actual accepted check date, never create a catch-up promotion chain.

### Day-level rules

- All business dates are Asia/Shanghai calendar dates. Store instants as UTC; use a Date `due_on` for the rule. Day boundary is 00:00, independent of the course's 09:00 content release gate.
- New accepted failure always wins over any accepted success on the same day. It resets to step 0 and tomorrow, even if a prior same-day pass promoted the item. Lock and recompute from the latest state before applying.
- A pass may promote only when due, on a later date than acquisition/last failure, with no failure that day and no prior promotion that day. Early practice does not move the date or clear pending errors.
- Same-day correction is saved as practice/history but does not restore mastery, clear pending error or promote. A later due independent pass clears pending error.
- Repeated failure on the same day does not keep adding days. A genuinely new failure on a later day starts the 1-day wait again.
- Any accepted due check satisfies the item's scheduled check for today; a failure still schedules tomorrow. Track `checked_today` separately from `passed_today` and `needs_consolidation_today`. A later same-day failure removes the passed classification but not the fact that the item was checked; completion summaries must not describe that item as passed/mastered.
- No response-time scoring, cumulative review-count multiplier, multiple upgrades in one day or automatic downgrade merely because a due date passed.

## 3. Evidence and evaluation

Outcome is per typed item within one saved activity: pass only if every required evaluated question's first response was correct without answer-revealing assistance. Any wrong answer, skipped evaluation, answer-revealing hint or “not yet remembered” makes the outcome fail. Repeats are corrective practice; they never replace first evidence.

- Learn: preserve stage 2/3 first outcomes and retries; include spelling/recall outcome. Replace four self-ratings with remembered/not yet. Normal exposure, required pronunciation and post-answer explanation do not count as hints. First learning can acquire an item, never jump directly to mastered.
- Quiz: backend resolves type → Word/Phrase, checks public visibility and grades accepted answers. Aggregate multiple types for the same item before applying one outcome. Retain quiz score/results by question; memory outcome remains one per item.
- Review: require all questions selected for that item to pass independently. Remove the frontend accuracy-to-mastery scheduler. Keep the existing 1..3-question workload shape: step 0 uses 3 checks, steps 1..3 use 2, step 4 uses 1; builder fallback may reduce unavailable checks, but the server fixes the actual required set before answering. Question count cannot create multiple ladder promotions.
- Assessment context: server-issued context fixes source, typed items, required checks, opened-at day and original state version. Completion cannot omit a required question and still claim a pass. Existing self-recall remains an explicit user assertion, not a claim of cheat-proof measurement. Normal exposure, necessary listening and post-answer meaning are never scored hints.
- Independence uses that context, not merely HTTP arrival time: a retry/correction from the failed activity remains correction-only after midnight. A practice opened before its due day cannot become eligible by holding its final request until tomorrow. A stale positive cannot overwrite a newer failed state; return a non-advancing result/current schedule. New failures remain conservative, subject to visibility/identity validation and receipt deduplication.
- Save granularity: one typed item is the memory unit, not a whole lesson. A first decisive failure may be saved immediately because later answers cannot turn the item into a clean pass. A pass is eligible only after all that item's required checks finish. Persist the stable outcome envelope locally before sending; retain retry state on failure/refresh/exit. A later completion references an already accepted failure receipt rather than replacing it with a corrected pass. Unanswered/incomplete positive items do not advance. No success-save message, completed report or victory sound appears before the required acknowledgements.
- Feedback: preserve existing audio/meaning/keyboard behavior. Network persistence does not replace the existing narration/queued-continue primitive. An unacknowledged offline result remains explicitly pending; do not promise cross-device visibility until the server has accepted it.

## 4. Proposed persistence contract

Prefer additive new tables over retrofitting uniqueness onto legacy progress rows:

- `MemoryState`: unique `(openid, item_type, item_id)`; `step` 0..4; `due_on`; `pending_error`; `last_failure_on`; `last_promotion_on`; acquisition/check instants; policy/migration version; legacy-origin marker. Serialized phase is derived from step, not separately writable.
- `MemoryEvent` / receipt: authenticated owner, activity ID, typed item, source Learn/Quiz/Review, server assessment context, immutable normalized first-attempt evidence, accepted UTC instant/Shanghai date, decision and resulting state reference. Unique `(openid, activity_id, item_type, item_id)`; payload fingerprint detects conflicting retries. First acceptance time remains fixed: replaying a yesterday receipt cannot reset the schedule again today.
- Activity-level save receipt: use a narrowly scoped receipt if needed to deduplicate the existing progress/report and quiz finalization batches and reference per-item outcomes accepted earlier. Its identity must survive reload; its payload is immutable. This is not a message broker, distributed event bus or full event-sourcing platform.

The new tables are scheduling authority. UserProgress remains for legacy learning completion/history and compatibility projections, not an independent date writer. Do not create a formal learned-content marker merely because Quiz encountered an item. Enumerate all remaining mastery consumers, including achievement and admin aggregates, during implementation.

### Service boundary

Proposed interface (design, not existing code):

`apply_memory_outcome(db, user, activity_id, item_type, item_id, evidence, now) -> MemoryDecision`

It validates evidence, consumes one per-user lock compatible with AchievementEvent, upserts the unique state and receipt, and returns `applied|duplicate|correction_only|early_practice`, current phase/step/due/pending state. It does not commit. Each save route commits all attached historical activity, receipt/state and award changes atomically. Existing progress/report remain two acknowledged saves, not a fictional cross-request transaction. An early negative checkpoint does not fabricate a completed LearnSession/quiz report; later finalization references it and deduplicates its own historical writes.

The same receipt retried after a lost response returns its original outcome without another promotion, daily mark, QuizRecord, ReviewLog or report. Include state version in projections: a historical receipt result is not permission to overwrite a newer UI state; return/read current projection separately when needed. Same ID with a different payload returns a conflict; the client keeps the saved payload for retry. Concurrent different activities serialize on the user lock; correctness cannot erase same-day failure in either arrival order. PostgreSQL-specific tests are required.

## 5. API and client compatibility

New submission payloads add a versioned activity ID and per-item first-attempt evidence. Update Python schemas, shared frontend types and persistent drafts together. New response projections expose phase, interval, due date and whether a check counted; legacy responses retain existing mandatory fields during transition.

- Existing learning progress/report acknowledgements stay separate but share stable activity identity. Award/complete-sound presentation still waits for the required acknowledgements.
- Reconcile old saved drafts explicitly. Missing first-attempt/hint evidence is `legacy_unknown`, not proof of a clean pass. Do not silently promote from old `mastery=4`, reconstruct “perfect first try” or discard a saved report.
- Compatibility adapter may save valid historical learning/quiz data, but an unknown-evidence positive cannot promote, clear pending error or postpone an existing plan; genuine first acquisition may seed step 0 only. Known negative evidence can reset under the new policy. Once enabled, all active write routes use the same scheduler: no legacy route may retain the old interval formula. Document that old clients do not gain a new exactly-once promise without an activity ID.
- Advertise policy/capability version and prompt cached/older clients to refresh for valid independent promotion. Stage new server support before enabling the policy and switching Web/PWA; native binary sync is a separate authorization.
- Replace old quiz-schedule-isolation tests/spec deliberately with the new behavior. Unpublished/future/other-user/invalid-item submissions still cause no memory mutation.

## 6. Historical migration — confirmed preservation policy

The user confirmed preserving historical mastery and original review dates on 2026-11-11. Wholesale requalification was rejected because it would reduce mastered counts and impose unnecessary review work. This grandfathered baseline is an explicit migration exception, not proof that a historical 15-day check happened.

### Mapping and acceptance matrix

| Legacy input | Seeded state | Next accepted outcome / test assertion |
| --- | --- | --- |
| Valid typed item with historical mastery >=4 | step 4, origin `legacy_mastered`; retain original due day | due pass stays mastered/+30 days; any new fail becomes step 0/tomorrow |
| Valid item with only mastery 0..3 | step 0, consolidating; retain original due day | first due independent pass goes to step 1/+3 days; no inferred promotion from old count |
| Non-null future, today or overdue review timestamp | Convert naive-as-UTC/aware instant to its Shanghai date; retain raw legacy instant for audit | retain actual due day; report the old inclusive-next-midnight cutoff edge separately rather than shifting dates to imitate that boundary bug; never move overdue dates to tomorrow |
| Null review date | Preserve phase under the rows above; assign an explicit legacy fallback date | stable 1..7 days after migration business date, same allocation on retry; new errors never use this fallback |
| Multiple progress rows for one typed item | One state; preserve mastered if any valid historical row qualified; choose the newest available non-null scheduling row by genuine last_review, then stable ID | preserve distinct old mastered items, report duplicate/conflicting rows; no row deletion or inflated unique count |
| Old wrong history for a progress-backed item | Keep every source record; attach legacy-pending-verification evidence without replaying a new failure | no downgrade/reset solely from import; same-day practice does not clear uncertainty, next valid due check resolves it |
| Active old quiz-only wrong with no progress | step 0, consolidating, legacy verification candidate; fallback 1..7-day distribution | one typed item despite several question types; next due pass goes +3, new fail goes tomorrow; no fabricated lesson completion |
| Quiz-only correct history | Keep history, no invented acquired/mastered state | first new accepted encounter creates step 0; no retrospective first-pass claim |
| Missing/deleted reference, invalid dual/no-item progress | Exclude from active projection and report/quarantine mapping only | no guessed type, no crash, original rows retained |
| Existing valid but currently hidden/future item | Preserve private state/date if one is seeded; exclude from public queue/statistics | no leakage or hidden answer mutation; visibility gate applies when it becomes eligible |
| Already-migrated state or a newer v2 outcome | Skip seed/reseed | restart cannot overwrite dates, failures, receipts or mastery |
| Existing permanent award | Unchanged | never removed, re-emitted as newly earned or re-locked by migration |

Legacy uncertainty is distinct from a new `pending_error`: do not label a preserved-mastered legacy item as having failed today. Public statistics become unique and visibility-scoped, so preexisting duplicate-row inflation or hidden rows may change displayed counts; dry-run must distinguish this correction from any loss of a valid mastered item. Any unexplained drop in eligible distinct historical mastered items blocks activation.

The 7-day fallback is a deterministic rollout default only for missing historical schedules, using a stable hash of typed identity and migration version (not Python's randomized hash). The actual migration date is a persisted checkpoint, not recomputed on restart.

### Safety rules

- Dry-run before any writes: report distinct typed items, duplicate/conflicting progress, null dates, invalid/unpublished references, quiz-only historical wrongs and phase/count changes. Never output user answers/secrets to broad logs.
- Seed once with a migration version/checkpoint; restarting cannot reset dates, lose newer v2 outcomes or duplicate events. Quiesce legacy writers or use a verified cutoff and per-user lock; do not race a full backfill against live updates.
- Aggregate duplicate phase and scheduling separately as specified in the matrix: a more recent low-mastery duplicate must not accidentally erase an already-qualified historical mastered item. Prefer an available non-null original schedule over inventing a fallback merely because another duplicate has no date; among scheduling rows use last_review then stable ID. Preserve source rows and record every conflict.
- Existing non-null dates remain; null-date and quiz-only historical candidates need a bounded rollout window, not “all due today.” The proposed rollout default is a stable 7-day distribution starting tomorrow, with the count shown in dry-run. This is for unknown historical dates only, not for new failures or already-overdue items.
- Keep all old wrong-answer history inspectable. Do not replay every old wrong as a new failure after a later correct check. Historical uncertain errors are labeled legacy pending verification, not current-day failures; their next valid due check resolves them under the chosen migration policy.
- Failed/aborted migration does not enable v2 reads. Projection has a completion marker and count/invariant checks. The original data remains intact.

Migration policy and local implementation are approved. Disposable-fixture dry-runs are part of local verification; production dry-run numbers, migration and activation still require a future explicitly authorized release.

## 7. Queue, pages and shared statistics

- One backend projection provides consolidating and mastered counts over the same public, valid typed-item scope. Profile and Review import this projection; never independently check legacy mastery or next-review windows.
- Phase counts are mutually exclusive and exhaustive for eligible items with a memory state. A pre-policy quiz-only correct record does not retroactively create that state. “Unlearned” means not yet in this memory plan within the selected visible course scope, not every dictionary word or proof that the user has never seen it. Formal lesson completion remains a separate concept; label the scope.
- Due/overdue/pending-error are independent filters/badges. Mastered may also be due; due alone never implies forgetting.
- Wrong practice selects distinct typed items from pending errors, with question types as history/context. Same-day pending errors are available as optional corrective practice even though the next scheduled check is tomorrow. Label correction vs a valid due check so the user cannot mistake it for promotion.
- Review overview and queue counts are full unique-item counts, not just the current 50-item page. Future pagination/filtering must remain backend-owned.
- Today checked/completed uses accepted due checks (including failed checks) from all three sources, deduplicated per item/day; expose passed and needs-consolidation outcomes separately. Acquisition, early practice and same-day corrective repetitions do not inflate that due-check count. Retain activity history separately; do not inflate formal lesson/day metrics or count every question as one review item.
- Preserve mobile/desktop responsiveness, loading/empty/error/retry states, details accessibility and exact zero displays.

## 8. Rollout and rollback shape

1. Add schema/service behind a disabled policy and run isolated migration tests.
2. Validate dry-run mapping on a disposable production-shaped clone; verify PostgreSQL locks and replay.
3. Review migration/count report and approve an explicit release separately. No production access is needed for local implementation or disposable-fixture validation.
4. Back up database and current assets, deploy compatibility support, seed once, verify invariants, then enable v2 and publish clients.
5. If rollback is needed after v2 writes, retain new tables and accepted receipts, disable new promotion and use a compatibility reader. Do not simply launch an old scheduler or restore an old dump over newer answers. Reconcile before any later migration retry.

Release version/date, deploy wrapper patch scope and exact rollback commands are implementation/release deliverables, not invented facts in this planning document.
