# Unified memory ladder (integrated, default disabled)

## Authority and rollout boundary

`app.utils.memory` is the sole integrated reducer for Learn, Quiz and Review. The adapters use server-fixed activities/checks and source-scoped retry contracts; public readers in `app.utils.memory_projection` share publication-filtered mastered/plan semantics when policy is active or frozen. `MemoryPolicy` row `id=1` is the gate: missing/`disabled` rejects new memory contexts/outcomes/finalization claims and retains the legacy route behavior; `active` admits new writers; `frozen` rejects them while permitting exact sealed retries and compatible readers. A disabled flag alone does NOT stop legacy writers.

Startup creates additive schema only: no automatic user backfill, policy row or enable. Migration completion alone never enables policy. `backend/scripts/migrate_memory.py` remains strictly local/disposable. Production uses the separately reviewed explicit `deploy/memory_production_operator.py` through `deploy/release_memory.py`, never a production URL passed to the local runner. Release requires private verified backup plus isolated restored-clone validation, audited sole-writer inventory/private DB topology, zero admission/transport leases, stopped legacy API, no other DB clients, a persisted checkpoint and serial per-user transactions, and aggregate mastered/date reconciliation. Enable is a separate guarded transaction while the old API remains stopped, followed by the compatible API and Web swap. See release-versioning.md and the task release preparation handoff for operational gates; offline SQLite tests are not new production/PostgreSQL proof.

Compatibility rollback calls `freeze_memory_policy(db)` in a dedicated caller transaction and retains ALL new tables/receipts and old histories/awards. The helper only flushes: its return is NOT a committed boundary. Successful caller COMMIT drains admitted writers; failed/timed-out/rolled-back freeze establishes no boundary. Keep the current compatible code/readers. NEVER reactivate the old independent scheduler or restore an old dump over accepted v2 answers. Even a pre-enable abort after seeding keeps the legacy API stopped pending explicit reconciliation; no automatic old restart. The core exposes no public activation/freeze endpoint.

## Exact identity and schema

Models live in `app.models.memory`, registered by `app.models`:

- `MemoryState`: unique `(openid, item_type, item_id)`. `item_type` is `word|phrase`; matching nullable `word_id`/`phrase_id` foreign keys plus a CHECK enforce exactly the correct target. Same numeric IDs of different types and same text in different course items never merge. `step` CHECK 0..4; `version` >=1. Business dates are SQL Date, instants timezone-aware UTC (SQLite reloads naive; shared date helpers interpret naive as UTC).
- State columns: `step`, `due_on`, `pending_error`, `legacy_pending`, `acquired_on`, `acquired_at`, `last_failure_on`, `last_failure_version`, `last_promotion_on`, `checked_on`, `passed_on`, `checked_at`, `version`, `policy_version`, `origin`, `migration_version`, `legacy_audit`.
- `MemoryAssessment`: unique user/activity/typed-item, immutable server-fixed `source`, `required_checks` JSON, `opened_at`, `opened_on`, `base_version`, `base_due_on`. One row per typed item is necessary to seal an early item failure independently of final activity completion. Reopening an activity requires exactly the original entire item/check set and source; opening date/version never refresh on retry.
- `MemoryEvent`: one unique receipt per assessment AND user/activity/typed-item; canonical SHA-256 evidence fingerprint, immutable normalized evidence JSON, original acceptance instant/day and accepted result snapshot. This is not a general event bus or historical answer replacement.
- `MemoryActivityReceipt`: unique user/activity/source/part with canonical payload fingerprint. It deduplicates the separate progress/report/quiz finalization writes; item failure receipts do NOT claim a completed activity.
- `MemoryMigration`: version PK, persisted checkpoint day, completed flag and aggregate reconciliation report.
- `MemoryPolicy`: singleton CHECK id=1, mode CHECK `disabled|active|frozen`.

`ensure_memory_schema(engine) -> None` creates these tables idempotently; PostgreSQL uses transaction advisory lock `749312805` to serialize memory DDL at startup. It does not retrofit constraints onto legacy tables or delete/alter sources. Main startup creates existing referenced tables first, then invokes this helper. Initial disabled state is represented by absence of a policy row.

## Pure rule interfaces

```python
ItemType = Literal["word", "phrase"]
Source = Literal["learn", "quiz", "review"]
POLICY_VERSION = "ladder-v1"
INTERVALS = (1, 3, 7, 15, 30)

@dataclass(frozen=True)
class CheckEvidence:
    check_id: str
    correct: bool | None
    revealed: bool = False
    skipped: bool = False

@dataclass(frozen=True)
class AssessmentSnapshot:
    opened_on: date
    base_version: int
    base_due_on: date | None

reduce_memory(state: StateSnapshot | None, context: AssessmentSnapshot,
              passed: bool | None, today: date) -> Reduction
```

`StateSnapshot` carries the state date/version fields (see source definition). `Reduction` has `state`, `decision`, `counted_check`, `passed_check`. No IO/wall clock occurs in the reducer. `True` means every required first response clean; `False` means at least one decisive failure; `None` means legacy-unknown positive evidence, NOT failure. For existing state unknown evidence does nothing (`unknown_evidence`); genuine first acquisition with unknown evidence can only create step0/tomorrow without pending error. Adapters must never reconstruct clean first responses from old self-ratings/mastery fields.

New acquisition is step0/tomorrow. A due independent pass advances 0→1/+3, 1→2/+7, 2→3/+15, 3→4/+30; step4 stays4/+30. Only the actual passing 15-day check masters. All new failures reset0/tomorrow/pending_error regardless of prior step. The schedule is based on actual Shanghai acceptance DATE, not elapsed hours, attempt count or the old due instant. No automatic overdue downgrade or catch-up promotion.

A pass requires the fixed context to have opened when due, after acquisition/last failure, and at the current state version; latest state must be due, with no failure/promotion on acceptance day. Thus early practice held across midnight, stale positives and same-day corrections cannot postpone or clear a plan. Opening a new independent context on the next due day after failure permits a clean check. Exact replay of a failure remains its original receipt even next day, never resetting again.

`checked_on`/`checked_at` record accepted due checks including failures; `passed_on` separately records passed due checks. Later same-day failure removes today's passed classification but retains today's checked fact. Acquisition and early/corrective practice do not count. State stores current/latest day facts; immutable events permit historical audit without making activity history the scheduling authority.

## Transactional APIs and trusted evidence boundary

```python
open_memory_assessment(db: Session, user: User, activity_id: str, source: Source,
                       items: Mapping[tuple[ItemType, int], Sequence[str]],
                       now: datetime) -> list[MemoryAssessment]
apply_memory_outcome(db: Session, user: User, activity_id: str,
                     item_type: ItemType, item_id: int,
                     evidence: Sequence[CheckEvidence], now: datetime) -> MemoryDecision
reference_memory_receipt(db: Session, user: User, activity_id: str,
                         item_type: ItemType, item_id: int, now: datetime) -> MemoryDecision
claim_memory_activity(db: Session, user: User, activity_id: str, source: Source,
                      part: str, payload: dict, now: datetime) -> bool
freeze_memory_policy(db: Session) -> None
memory_projection(state: MemoryState) -> dict
```

All mutation helpers flush but NEVER commit. `memory_projection` is a PRIVATE scalar serializer, not a public query/count helper: public readers must filter by existing publication scope before exposing it. No text-merge/dictionary inference. Open/apply/reference validate the existing publication gate at explicit `now`, including the independent 09:00 course release gate. Authenticated `User` comes from the existing dependency, never request-supplied openid. Other users cannot consume a context/receipt.

Lock order: validate identity/visibility with autoflush suppressed → `lock_achievement_user(user, db)` with autoflush suppressed → inspect context/state/sealed receipt as appropriate → fresh active-policy admission fence → recompute/write → flush. Assessment opening requires admission even when reopening an existing context. This is the SAME user-row lock as `AchievementEvent.begin`, so it serializes across sources and absent-state first writes on PostgreSQL. Start the shared achievement event before adding attached history/awards; commit only once at the route. Never lock an item or policy first and then the user.

Every new open/outcome/activity-claim admission reads `MemoryPolicy(id=1)` using `populate_existing()` and PostgreSQL `FOR SHARE`, held until caller commit/rollback. Cached active ORM instances cannot bypass a committed freeze. Shared locks permit independent users' active transactions concurrently. Freeze exclusively locks the policy with `FOR UPDATE`, never locks users, and must not be followed by user-lock acquisition in that transaction. Run it in a dedicated transaction, not one mixed with activity writers. Concurrent first freezes safely insert the initially absent singleton using `ON CONFLICT DO NOTHING`; absence never admits a writer. SQLite ignores row locks, so admission instead first takes its database write reservation using a no-op policy UPDATE, held until transaction end; SQLite serializes writers database-wide. SQLite tests are NOT PostgreSQL row-lock proof.

Exact sealed `apply_memory_outcome` retries, `reference_memory_receipt`, and identical already-claimed activity retries are read-only and do not require active admission. They remain available after freeze, subject to normal identity/visibility/payload validation; a new activity part or unsealed outcome still requires admission. A duplicate claim returns False, so the adapter must not append history/awards. Any exception must escape to caller rollback, including attached data written before rejection.

The server adapter chooses actual check IDs before answers; clients cannot choose a reduced list. It grades quiz answers, preserves first responses and reveal/skip metadata, and supplies stable activity identities. Self recall remains a user assertion, not cheat-proof grading. Normal exposure, required pronunciation/listening and post-answer meaning are NOT revealing hints. Builder fallback is allowed only BEFORE issuing/fixing the actual set. Distinct checks of one typed item produce ONE outcome, never several promotions.

Unknown IDs, duplicate IDs, empty evidence and incomplete nonnegative evidence raise `ValueError` (no receipt/state mutation). Any known wrong/revealed/skipped response seals a failure immediately even if other checks remain unanswered. Clean/unknown nonnegative evidence must include all actual checks. Evidence order does not matter; the normalized list is sorted by check ID and all boolean/null/reveal/skip fields are fingerprinted. Finalizers reference early failure receipts, not replace their payload with corrected answers. Same identity/different evidence raises `MemoryConflict`; disabled/frozen new writes raise `MemoryDisabled` (both ValueError subclasses). Adapters map errors to existing API error conventions and must roll back on error.

`MemoryDecision(receipt_id: int, duplicate: bool, accepted: dict, current: dict)`:

- `accepted` is the ORIGINAL immutable result: `decision`, `counted_check`, `passed_check`, `accepted_on`, `state` snapshot.
- `decision` is `acquired|failed|promoted|maintained|early_practice|correction_only|unknown_evidence`. Duplicate is a separate boolean, not a replacement for the original decision.
- `current` is the latest projection returned separately, potentially at a newer version than `accepted.state`. Clients must not replace newer UI state with a historical receipt snapshot.
- Projection keys: all `StateSnapshot` fields (dates as ISO strings/null), plus `item_type`, `item_id`, `phase` (`mastered` iff step4, otherwise `consolidating`), `interval_days`, `policy_version`. Version changes on actual acquisition/failure/promotion, not no-op practice or replay.

`claim_memory_activity` returns True once, False for an identical retry, conflict for different payload. The trusted finalizer MUST validate all expected item receipts, ownership, source and report data BEFORE claiming; payload contains canonical receipt IDs and immutable final report data. A part name distinguishes existing separately acknowledged saves, not fictitious cross-request atomicity. The helper deliberately does not manufacture LearnSession/QuizRecord/ReviewLog/awards or enforce source-specific report schemas.

### Adapter usage sketch (inside an active, fully integrated policy)

```python
from app.utils.achievements import AchievementEvent
from app.utils.memory import (
    CheckEvidence, open_memory_assessment, apply_memory_outcome,
    reference_memory_receipt, claim_memory_activity,
)

# At server issuance, before any answers; caller commits context transaction:
open_memory_assessment(db, user, activity_id, "review",
                       {("word", word.id): ["recall", "meaning"]}, now)
db.commit()

# At save: same user-lock ordering as the existing achievement event.
# Use actual AchievementEvent.begin arguments required by that source.
result = apply_memory_outcome(db, user, activity_id, "word", word.id,
                             [CheckEvidence("recall", False)], now)
# This early failure does not fabricate completion/history.
db.commit()

# Finalization, possibly after retries: reference sealed failure, no changed evidence.
result = reference_memory_receipt(db, user, activity_id, "word", word.id, now)
payload = {"receipt_ids": [result.receipt_id], "report": immutable_report}
if claim_memory_activity(db, user, activity_id, "review", "final", payload, now):
    db.add(actual_history_record)  # source-specific validation already done
    # Finish existing achievement event here; commit history/receipt/awards together.
db.commit()
```

### Committed freeze usage

```python
# Separate operational transaction, not an activity/user-lock transaction:
with SessionLocal.begin() as db:
    freeze_memory_policy(db)  # Flushes; may wait for admitted transactions to finish.
# Successful context exit COMMITTED the freeze and establishes the drained boundary.
# A raised exception/rollback establishes no freeze; retain all state/history either way.
```

## Explicit historical migration

`app.utils.memory_migration` exports:

```python
MIGRATION_VERSION = "legacy-memory-v1"
fallback_due(openid: str, item_type: str, item_id: int, checkpoint_on: date) -> date
migration_checkpoint(db: Session, day: date) -> MemoryMigration
migrate_memory_user(db: Session, user: User, checkpoint_on: date,
                    now: datetime, *, apply: bool = False) -> dict
memory_migration_report(db: Session, checkpoint_on: date, now: datetime) -> dict
finish_memory_migration(db: Session, now: datetime) -> dict
```

Helpers never commit. Explicit runner `backend/scripts/migrate_memory.py` is LOCAL-disposable-only: SQLite `/tmp/easyspeak_memory_*` or `/private/tmp/easyspeak_memory_*`; PostgreSQL localhost DB `easyspeak_memory_*`, no URL query overrides. No production runner/activation is supplied. Examples:

```bash
backend/.venv/bin/python backend/scripts/migrate_memory.py \
  --database-url sqlite:////tmp/easyspeak_memory_fixture.db --checkpoint-date 2026-11-11
backend/.venv/bin/python backend/scripts/migrate_memory.py \
  --database-url sqlite:////tmp/easyspeak_memory_fixture.db --checkpoint-date 2026-11-11 \
  --apply --legacy-writers-stopped
```

Dry-run is read-only even on a legacy-only DB with no memory tables. Apply emits dry-run first, ensures additive schema, persists checkpoint in its OWN transaction, then locks/commits one user at a time, finally reconciles/completes. Callers must actually stop legacy writers; the confirmation flag is not a live traffic fence. Do not run competing apply jobs: CLI checkpoint creation assumes a single migration operator. Changing the command's date on rerun does not change an existing checkpoint. An interrupted run skips every existing v2 state, including newer activity states. Completion rejects unseeded candidates or unexplained historical mastered losses; it never enables policy.

Mapping:

1. Validate exactly one existing word/phrase reference. Exclude/report dual/no/missing targets; retain sources unchanged. Valid hidden/future items may seed privately but never public mutation/queue/stats.
2. Group progress by typed item. ANY valid duplicate mastery>=4 seeds step4/origin `legacy_mastered`; other progress seeds0. Never infer a historical 15-day pass or replay a new failure on import.
3. Scheduling is independent of phase: among NONNULL next_review rows choose latest genuine last_review (nonnull outranks null), then highest stable row ID. Retain its Shanghai due day including overdue; retain normalized original UTC instants and source IDs in private `legacy_audit`. Report exactly-midnight inclusive-cutoff discrepancy, never imitate it by shifting dates.
4. All-null schedule uses SHA-256 of `legacy-memory-v1:openid:item_type:item_id`, first8 bytes unsigned big-endian modulo7 +1 day from PERSISTED checkpoint. Never Python hash or runtime date on retry.
5. Latest QuizRecord by answered_at DESC,id DESC PER question ID/type, then merge active wrongs by typed item. Closed wrongs are not revived. Progress-backed wrong attaches only `legacy_pending`; quiz-only active wrong seeds0 with fallback. Quiz-only correct creates no state. Legacy type vocabulary is frozen in this version, matching existing quiz resolver; new adapter type support must not silently reinterpret old data.
6. `pending_error=False` on all imports; acquisition date uses checkpoint-1 to permit genuine already-due historical checks on migration day, and acquisition instant records import time with legacy origin/audit. No historical timestamp is claimed as an actual new check.
7. All sources/QuizRecord/history/permanent awards remain unchanged. Reconciliation reports eligible distinct mastered, visible mastered scope, duplicate-row inflation, preserved mastered and legitimately superseded newer v2 states separately. An existing unexplained legacy step loss blocks completion/activation.

Report counters include legacy progress rows, distinct candidates, mastered rows/distinct/public/preserved, duplicate/conflicting rows, missing/invalid references, hidden items, null schedules, nonnull/overdue retained dates, exactly-midnight boundary items, active wrongs/quiz-only candidates, fallback items, would-seed/seeded/skipped-existing, mastered losses and superseded mastered. No user answers/secrets are emitted in aggregate reports. Audit detail stays private.

## Executable checks

`backend/tests/test_memory_state.py` covers pure calendars/ladder, evidence/context, receipts, publication gates, user/type isolation, legacy-unknown handling, migration matrix/dry-run/restart/reconciliation, rollback and idempotent schema. Opt-in PostgreSQL class additionally tests blocked row-lock serialization in BOTH arrival orders, first-state uniqueness, same-receipt race and concurrent first DDL. Freeze tests observe actual PostgreSQL `pg_stat_activity` lock waits: each new helper path drains before freeze on writer commit AND rollback; freeze-first writers reject without partial attached history/awards; stale policy identity maps cannot bypass admission; absent policy denies every path and concurrent first freezes work whether the first commits or rolls back. Exact sealed replay/reference/claimed-part retries remain read-only after freeze. A separate file-backed SQLite test pauses after admission but before any assessment write and verifies its write reservation blocks freeze. The corrupt missing-target fixture is SQLite-only because PostgreSQL enforces the legacy foreign key.

```bash
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p test_memory_state.py -v
# Requires an isolated LOCAL disposable DB, never shared/prod:
MEMORY_TEST_POSTGRES_URL=postgresql://TEMP_USER:TEMP_PASSWORD@127.0.0.1:PORT/easyspeak_memory_unique \
  backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p test_memory_state.py -v
```

A verified private internal Docker-network run may explicitly set `MEMORY_TEST_PRIVATE_DOCKER_HOST` equal to its unique `easyspeak-memory-*` container hostname. This is test-only opt-in, not permission to use remote Docker/database contexts. See child `verification.md` for the actual approved isolated run and cleanup.


## Activity adapter boundary (2026-11-11)

`MemoryActivity` stores the complete issued manifest/response and actual accepted
answers; `MemoryActivityAnswer` stores immutable raw first checks. These are additive
metadata, not another reducer. `memory_activity.py` validates ownership, public typed
identity, fixed required checks and actual answers before calling `memory.py`.
V2 uses stable activity IDs; legacy unknown positives cannot promote/postpone/clear.
Early `/memory/checkpoint` accepts negative evidence only, with no completed history.
Final submissions either contain every issued first check (explicit skips allowed)
or reference an existing failure receipt plus separate full `completion_answers`;
these never mutate receipt evidence. Narrow finalization claims deduplicate attached
history. User lock precedes policy admission; caller owns atomic commit/rollback.
No startup creation, backfill or activation. Policy remains disabled by default.

### Formal Learn completion compatibility projection

`/daily/today` counts `UserProgress` rows for formal lesson completion. An active-policy
Learn progress save must therefore upsert those rows as well as the unified memory
outcome. A newly accepted v2 `progress` activity claim performs the normal upsert.
An identical old-receipt replay instead repairs only missing projection rows: existing
rows are skipped completely, so their mastery, review count and timestamps cannot be
rewritten. Repair creates each missing row from the decision's CURRENT memory state,
uses the original receipt `accepted_at` for `last_review`/`created_at`, and returns the
number created with `updated=0`. Once the projection is complete, replay returns
`created=0, updated=0`. The duplicate achievement event remains `applied=False`; repair
never replays achievements or creates another LearnSession. The no-envelope
compatibility path also projects valid Learn items, but retains its documented lack of
an exactly-once promise.

This is a projection, not another scheduler: set `mastery` from each decision's CURRENT
`step` and `next_review` from its CURRENT `due_on` at Shanghai midnight, while retaining
the legacy `review_count`/`last_review` history fields. Never use the submitted mastery
or call `calculate_next_review_at` in active/frozen compatibility behavior. Using
`current`, rather than an old receipt's `accepted.state`, avoids overwriting a newer
memory result. Quiz and Review must not create these formal Learn markers merely by
encountering an item; do not "fix" Home by counting every `MemoryState` as learned.

Wrong: return immediately after `apply_submission`, or project only on a first claim,
leaving `/daily/today` at 0 after an old accepted receipt is replayed. Also wrong:
upserting every existing row during that repair and incrementing `review_count` again.
Correct: claim the progress part, atomically upsert on first acceptance or insert only
missing compatibility rows on identical replay, then independently acknowledge the
report. `backend/tests/test_memory_activity.py` verifies the authenticated daily
response, first claim, missing/partial/complete replay, original receipt timestamps,
unchanged existing rows, no achievement/LearnSession replay, both legacy/no-envelope
behavior and that the old scheduler is never called.


## Public memory read model (v1; policy remains disabled by default)

`app.utils.memory_projection.public_memory(db: Session, openid: str, now: datetime | None = None) -> PublicMemory` is the single PUBLIC course-item query/count projection. `PublicMemory.select(queue_filter: str = "due") -> list[PublicMemoryItem]` does not mutate state. `memory_enabled(db: Session) -> bool` gates active/frozen readers; disabled readers retain legacy compatibility. Never use the private scalar serializer directly as a visibility query.

- Join authenticated user's `MemoryState` to the matching typed Word/Phrase and the real publication helper at `now` (including Shanghai 09:00 release), with a correlated `UserProgress` typed-item `EXISTS` for the same user. Hidden, future, deleted items, Quiz-only states and dictionary favorites are outside this inventory. Items whose `UserProgress.review_excluded` is true (or `MemoryState.review_excluded` is true) remain excluded (`review_excluded=True, phase="mastered", due=False`) without dropping them from `counts["review_excluded"]` or `counts["mastered"]`. Historical duplicate progress rows must not duplicate states. Word:1 and phrase:1 remain distinct.
- Every included state is exactly `mastered` (step4) or `consolidating` (steps0–3), for every valid interval/origin. Dates NEVER demote a phase. `unlearned` is visible course inventory minus included formal typed states, not dictionary size, never-seen history or every internal MemoryState.
- Independent flags/counts: due, overdue, pending_error, legacy_pending, correction_today, checked_today, passed_today. Correction today requires a current pending error and failure today. Due pass OR fail counts one typed item/day via reducer checked_on; passed_on is cleared by later same-day failure. Acquisition, early practice and same-day correction do not manufacture due checks.
- Consumers: Profile progress summary, Review overview/full queue, Quiz optional memory counts, achievement mastery qualification, admin user learned_items/avg_mastery. Quiz wrong counts/generation instead use the QuizRecord projection below. Admin deliberately uses the SAME PUBLIC scope, not wider editorial inventory; active avg_mastery is average 0–4 step, not a mastered count. Formal LearnSession/course/day activity and all permanent award thresholds remain unchanged.

### Additive authenticated APIs

`GET /review/queue?queue_filter=due&offset=0&limit=50` returns `projection_version:1`, `policy_mode`, named `counts`, `items`, FULL unique `total`, `offset`, `limit`. Limit is 1–100. Filters: due, overdue, pending_error, legacy_pending, correction_today, consolidating, mastered, all. Each item includes scalar state/version, independent flags, text/meaning and supported historical quiz types. It is read-only (no activity issuance). Disabled policy returns explicit disabled/empty capability, not active legacy-derived mastery.

`GET /review/due` additionally accepts queue_filter and comma-separated item_keys (e.g. `word:1,phrase:1`). All selections must be public and belong to the requested server filter (and all items in `source="review"` `GET /review/due` / `POST /memory/checkpoint` / `POST /review/complete` require formal `UserProgress`). When at least four learned items exist for that type, Review question distractors prefer the user's learned `UserProgress` items before falling back to the broader public pool. The server alone selects the queue, fixes fallback checks pre-answer, and issues existing sealed v2 activity contexts. At most 50 items are issued; total is the full matching unique count. Existing same-activity replay remains immutable; a changed filter cannot rewrite a sealed activity. No frontend scheduler or client-defined reduced check list.

Review overview and progress summary expose optional `memory` counts; Quiz stats likewise. With active/frozen policy these counts are authoritative; old mastery/window formulas are disabled-only compatibility. Legacy memory_summary.forgetting_count is zero when active; consolidating/mastered/new map to shared phase/unlearned counts, not old interval windows.

Wrong: mark an overdue step4 item 遗忘中, sum several question types as separate errors, or use len(first_50_items) as workload. Right: 已掌握 + 已逾期/待检验; one typed item with contextual type history; total=63 even when the issued/page limit is 50. Wrong: pending legacy verification means 今天答错. Right: independent legacy_pending, only an actual new failure produces pending_error/correction_today.

Source tests: `backend/tests/test_memory_projection.py`; frontend route integration: `web/tests/memory-projection.spec.ts`. Freeze BOTH projection time and actual publication helper in fixtures, after Shanghai 09:00; wall-clock-dependent publication tests are invalid.

## Scenario: Compact review rhythm projection (2026-11-12)

### 1. Scope / Trigger

The Review overview presents aggregate memory state without exposing the detailed queue.
Use this additive response contract when changing the overview or its five review intervals.

### 2. Signatures

`GET /review/overview?year=YYYY&month=MM` returns
`review_schedule: [{ interval_days: int, count: int }]`. TypeScript mirrors it as optional
`ReviewOverview.review_schedule?: ReviewScheduleCount[]` for older servers.

### 3. Contracts

For active/frozen policy, return one row for each canonical `INTERVALS` value `(1, 3, 7, 15, 30)`.
Count `item.data["interval_days"]` over the SAME publication-filtered `public_memory` projection
used by `memory`; their counts sum to `memory.total`. Disabled policy returns `[]`. The field
describes current ladder intervals only: it does not calculate due dates, schedule new work,
expose item text, or change `/review/queue` and `/review/due`.

### 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Active/frozen with no memory | Five rows, each count zero |
| Disabled | Empty list and `memory=null` |
| Hidden/future/deleted item | Excluded exactly as in the public projection |
| Old server without the field | Web renders two state rows and omits rhythm |

### 5. Good / Base / Bad Cases

- Good: five fixtures at steps 0–4 produce five counts of one and total five.
- Base: legacy/frozen reads use current state; no historical fifteen-day verification is invented.
- Bad: deriving counts from the first queue page or legacy `next_review` windows.

### 6. Tests Required

`backend/tests/test_memory_projection.py` asserts all five rows, the total, and disabled `[]`.
`web/tests/memory-projection.spec.ts` asserts five aggregate values, old-response compatibility,
no `/review/queue` request, and default `queue_filter=due` when starting Review.

### 7. Wrong vs Correct

```python
# Wrong: a second visibility/scheduler implementation with partial data.
schedule = legacy_windows(db.query(UserProgress).limit(50))

# Correct: aggregate the authoritative public projection already returned by the route.
schedule = [ReviewScheduleCount(interval_days=days,
    count=sum(item.data["interval_days"] == days for item in projection.items))
    for days in INTERVALS]
```

## Scenario: Formal Learn, Quiz wrongs and daily completion (2026-11-12)

### 1. Scope / Trigger

Use these boundaries whenever Learn, Quiz, Review, Home progress or their compatibility
writers change. Formal learning, internal memory state and unresolved Quiz wrongs are
related evidence, but are not interchangeable membership lists.

### 2. Signatures

- `learning_progress.has_formal_progress(db, openid, item_type, item_id) -> bool`.
- `learning_progress.course_learning_progress(db, openid, content) -> dict`, including
  per-type learned/total/completed values and authoritative `daily_completed`.
- `POST /learn/report` returns top-level `daily_completed: bool`; this is course completion,
  not `achievement_feedback.daily_completed` (whether this event added an activity day).
- Quiz wrong membership is the latest `QuizRecord` by `(item_type, question_id)`, ordered
  `answered_at DESC, id DESC`, across all supported question types.

### 3. Contracts

- A successful complete Learn progress save creates formal `UserProgress` for every item
  in that lesson type. Phrase and word lessons complete independently. Negative checkpoints
  and partial saves create no formal progress or publicly visible review membership.
- Sessionless/disabled compatibility also requires the complete current lesson type on
  first completion. A later partial item update is valid only when submitted plus existing
  formal rows cover the whole current type. Mixed, unknown, invalid or incomplete first
  submissions are rejected before any MemoryState/UserProgress write.
- New Learn sessions and unfinished activity writes require `DailyContent.date` to equal
  the Shanghai acceptance date. After expiry, an already accepted v2 progress receipt may
  be replayed exactly and its report may be saved; unfinished drafts/checkpoints cannot
  create outcomes. Sessionless historical reports have no accepted receipt and are rejected.
- First formal Learn completion rebases prior Quiz-only/internal state to step 0 and next
  day, preserving immutable receipts/events. Identical old progress replays never rebase
  or overwrite newer state again; the separate receipt-projection repair is independent.
- Learn/Quiz clean passes never promote or postpone an existing schedule; a due independent
  Review pass alone advances the ladder. Any new explicit failure still resets step 0 and
  next day. Active/frozen Review writes additionally require existing formal progress.
- A latest Quiz correct resolves that typed item's wrong regardless of question type, but
  creates no formal progress. Learn/Review results never enter Quiz wrongs. Wrong generation
  may use another requested supported type for the same item, remains public-only and capped
  at 20, and must not fall back to MemoryState pending flags.
- `daily_completed` is true only when every nonempty phrase/word type in the current lesson
  has distinct formal progress for all its items. One type can establish its Review plans
  while the other remains incomplete.

### 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Partial first lesson / mixed or unknown items | 422, rollback all formal/memory writes |
| Later partial update with remaining formal rows already present | Apply each valid typed item once |
| Expired new session, checkpoint or unfinished progress | 422, no new outcome |
| Exact replay after expiry with accepted progress receipt | Allow repair/report replay only |
| Report before complete progress | 422, no LearnSession/study day |
| Review of Quiz-only item | 422, no ReviewLog or schedule mutation |
| Learn/Review wrong | Update memory only; never create Quiz wrong |
| Old server report without `daily_completed` | Web conservatively shows learning complete, not daily check-in |

### 5. Good / Base / Bad Cases

- Good: complete phrases only; phrase Review plans appear while dual-type daily completion stays false.
- Base: Quiz-only wrong remains visible in Quiz wrongs but invisible in Review/Profile mastery.
- Bad: treating six completed items in a ten-item lesson as six formal acquisitions.
- Bad: a Quiz correct at another question type leaves the old wrong active or promotes memory.

### 6. Tests Required

`test_memory_activity.py` covers partial/complete lessons, expiry and replay, first-formal
rebase, Quiz-only membership and source-specific promotion. `test_review_quiz.py` and
`test_memory_projection.py` cover wrong resolution, typed IDs, due Review and public scopes.
`test_achievement_feedback.py` and cross-endpoint smoke cover rollback, awards and daily
completion. Browser tests cover explicit true/false/missing `daily_completed` and Quiz copy.
SQLite/browser mocks do not prove PostgreSQL locking or production data behavior.

### 7. Wrong vs Correct

```python
# Wrong: pending flags mix Learn/Review failures into the Quiz wrongbook.
wrong_items = pending_items(db, user)

# Correct: formal Review membership and Quiz wrong membership have separate authorities.
review_items = public_memory(db, user.openid).items  # UserProgress EXISTS + publication
wrong_items = _latest_wrong_pairs(user, db)
```
