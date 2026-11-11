# Core handoff to activity integration

## Delivered, not activated

The English executable contract is `.trellis/spec/backend/memory.md`. Core schema/service/migration/tests exist; no business route, page, old scheduler, award query or public reader is switched. Missing `MemoryPolicy(id=1)` is disabled. Startup creates only schema. No task status completion, activation, release or production migration is authorized by this delivery.

Use exact imports from `app.utils.memory`: `CheckEvidence`, `open_memory_assessment`, `apply_memory_outcome`, `reference_memory_receipt`, `claim_memory_activity`, `MemoryDecision`, `MemoryConflict`, `MemoryDisabled`, `memory_projection`, `freeze_memory_policy`. Models are exported from `app.models.memory`. Full signatures, JSON keys, decision enum, policy modes and examples are in the spec; do not add another reducer in any adapter.

## Mandatory adapter integration

1. Issue/persist server activity ID, full typed-item set and ACTUAL required check IDs before answering. `open_memory_assessment` fixes opening day, base due/version and source. Review fallback occurs before issuance, not at submit. Persist/replay the same activity envelope across reload/offline; identity cannot regenerate on retry.
2. Authenticate using existing User dependency and grade/normalize first responses server-side. `CheckEvidence(check_id, correct: bool|None, revealed=False, skipped=False)` is trusted server-adapter data, not an unvalidated client pass assertion. Self-recall remains an explicit assertion. Use None for genuinely missing legacy-positive evidence, not False; known negative/reveal/skip is failure. Do not reconstruct clean evidence from ratings/old mastery. Required pronunciation/exposure/listening and post-answer explanation are not scored reveals.
3. Aggregate all checks/types per typed item before a clean pass; partial positive submissions fail validation. First decisive negative may seal early. Final activity save references `reference_memory_receipt(..., now)` for such failures and does NOT resubmit corrected evidence under the same identity.
4. Begin `AchievementEvent`/lock user before history or awards, call core, claim a narrow immutable finalization part (`claim_memory_activity`), write actual source history only on True, finish awards, commit ONCE. Each new open/outcome/claim holds a fresh shared policy admission lock AFTER the user lock until caller commit/rollback; do not invert policy→user acquisition. Helpers flush and never commit. Exceptions must roll back everything, including already-attached histories/awards. Exact sealed outcome/reference/claimed-part retries remain read-only after freeze; False from a duplicate claim must not append history. Early failure must not fabricate completed LearnSession/quiz/report. Existing Learn progress/report remain separately acknowledged transactions.
5. Return `receipt_id`, duplicate flag, original `accepted` result and separately `current` versioned projection. Never overwrite a newer UI state with the old receipt snapshot. Different payload under the same identity is MemoryConflict; preserve original local retry envelope. Translate errors to consistent source API errors.
6. Replace ALL active legacy scheduling write paths together, including old-client unknown-evidence compatibility. Advertise capability/policy version, reconcile old drafts, and keep the policy disabled until every adapter is covered. Correct old-client history may save without promotion/postponement/clearing; first acquisition maxstep0.
7. Public list/stat projections must reuse publication filters at current time, typed unique item scope and date fields; `memory_projection` alone is PRIVATE and does not query/filter visibility. New state may exist for hidden legacy items but must never leak into public queues/counts or mutate through hidden submissions. Exact zero, due/overdue, pending, checked vs passed semantics must remain distinct.
8. Migration/activation readiness is a coordinated release gate, not setting a flag on the first route. There is no activation endpoint/CLI in core. Run explicit migration with legacy writers stopped, reconcile first, then only separately approved activation can set policy active and switch readers. Production release/native sync remain unauthorized.

## Remaining old consumers (intentionally unchanged)

Source anchors at core handoff:

| Source | Existing use / follow-up |
| --- | --- |
| `backend/app/routers/learn.py:574-636` | Legacy progress mastery/date writer; replace scheduling, retain formal lesson history semantics. |
| `backend/app/routers/review.py:33`, `backend/app/routers/review.py:323-438`, `backend/app/routers/review.py:642-758` | Old next-review windows/counts and accuracy/mastery writer; replace with shared state and source evidence. |
| `backend/app/routers/review.py:103-119`, `backend/app/routers/review.py:196-200`, `backend/app/routers/review.py:501-588` | Question difficulty/workload derived from old mastery; map step0=3 checks, steps1..3=2, step4=1 and fix actual set server-side. |
| `backend/app/routers/daily.py:154` | Legacy lesson-progress reading; keep formal completion distinct from quiz acquisition. |
| `backend/app/routers/admin.py:1247` | Raw legacy mastery aggregate; migrate to intended unique-state/visibility scope rather than silently retain duplicate inflation. |
| `backend/app/utils/achievements.py:54-60` | Mastery eligibility counts legacy progress; next child must switch eligible unique memory count without revoking/re-emitting permanent awards, retaining user-first lock ordering. |
| `backend/app/utils/spaced_repetition.py:28-40` | Old multiplier scheduler; must not remain active once v2 is enabled, not used by core. |
| `backend/app/routers/quiz.py:943` | Legacy typed resolver; migration's versioned vocabulary intentionally frozen to this mapping; adapter can extract shared live resolver without changing frozen historical interpretation. |
| `backend/app/models/review_log.py:17-21`, `backend/app/schemas/learn.py:88`, `backend/app/schemas/user.py:108` | Historical/compatibility mastery fields; preserve schema compatibility without making them authority. |

Existing quiz schedule-isolation assertions/spec are intentionally unchanged while policy is disabled. Next child must replace them deliberately as approved, not treat them as a veto of unified memory.

## Migration and operational limits

`backend/scripts/migrate_memory.py` only accepts disposable local SQLite paths/localhost PostgreSQL DB names. Full exact commands/report contract are in the spec and verification. No startup backfill, destructive cleanup, production runner or automatic activation. Callers persist `migration_checkpoint` in its own transaction BEFORE per-user seeds; per-user helpers lock User and never commit. Finish reconciles distinct historical mastery and unseeded candidates. Legacy sources/awards remain untouched; rerun skips all v2 states. Competing migration operators are not supported; quiesce old writers and use one runner. After v2 rollback freeze policy and retain data/receipts; never restart the old independent scheduler. Run `freeze_memory_policy(db)` in a dedicated caller transaction: it takes an exclusive policy fence and never user locks. It only flushes; ONLY successful caller commit establishes the drained boundary. Freeze waits for all admitted active writers (including their attached histories/awards) to commit or roll back, so none can subsequently commit under prefreeze admission. Never acquire users after taking the freeze fence. Failure/timeout/rollback does not establish a freeze. Missing policy denies admission; concurrent first freezes safely create the frozen singleton. PostgreSQL uses transaction-held FOR SHARE/FOR UPDATE and refreshes ORM values; SQLite uses a database-wide write reservation because it ignores row locks.

## Validation/review gate

See `verification.md` for actual SQLite/backend/frontend/PostgreSQL commands, environment setup limitations, fixture CLI proof, versions and cleanup. Independent recheck PASS on 2026-11-11 (`/tmp/easyspeak-memory-state-review.a08ffde5.md`) cleared the prior P1 freeze finding and permits the adapter child to proceed. The reviewer inspected source/tests/supplied execution logs, not independent reruns; the disclosed unrelated full-suite SQLite fixture instability is not claimed fixed. All core deliverable checks are complete, but no child task status was changed to completed and no activation/production/commit authorization follows from this gate.
