# Repository evidence and design constraints

Planning evidence recorded 2026-11-11. No business code, database or production state changed during this planning task. Local and live release baseline is v0.12.0; repository HEAD at task creation is `138a999`.

## Current persistence boundaries

| Evidence | Finding | Design consequence |
| --- | --- | --- |
| `backend/app/models/user.py:27` | `UserProgress` stores nullable word/phrase IDs, mastery, review_count, last_review and next_review. No per-user/item uniqueness or exactly-one-item constraint is declared. | Do not assume one row per item; migration must deduplicate deterministically in a new projection without deleting history. |
| `backend/app/models/quiz.py:8` | `QuizRecord` has question ID/type, correctness and answer time, but no activity/idempotency identity or hint/first-attempt evidence. | Cannot retrospectively prove independent recall or exactly-once submission. |
| `backend/app/models/review_log.py:10` | `ReviewLog` stores item-level mastery and review time, not individual answers. | Do not reconstruct a full pass/fail question history from this aggregate. |
| `backend/app/models/learn_session.py:9` | Learning reports retain totals/distribution, not item-level stage outcomes. | Old reports cannot prove the new first-attempt rule. |
| `backend/app/routers/learn.py:578` | Learning progress overwrites mastery and applies the old interval function. | Replace scheduling ownership, not just interval constants. |
| `backend/app/routers/review.py:669` | Review accepts caller mastery and applies the old schedule. | New protocol needs binary per-item evidence and one central reducer. |
| `backend/app/routers/quiz.py:1267` | Quiz stores answers and achievements only. | Intentionally change this isolation contract for v2 memory events; preserve public content isolation. |
| `backend/app/routers/quiz.py:956` | Wrong queue uses the latest answer per `(question_id, quiz_type)`. | New active wrong state must be per typed item; retain type only as evidence. |

## Frontend evidence that must survive normalization

- `web/src/pages/LearnSession.tsx:220`: stage 2/3 outcomes and retry entry are already tracked locally. `web/src/pages/LearnSession.tsx:479` computes first-pass statistics but sends only final mastery per item. The new adapter must preserve initial failures even when final spelling/self-rating succeeds.
- `web/src/lib/learningPersistence.ts:7`: `Attempt` tracks stage2Passed, stage3Passed, stage2First, stage3First and enteredRetry. A stage failure/retry must not be erased by a later correct answer.
- `web/src/lib/learningPersistence.ts:27`: `SavedLearningResult` has separate progress/report acknowledgements; `web/src/lib/learningPersistence.ts:145` retries only the unsaved part. Extend/version this persisted envelope instead of replacing it with volatile state.
- `web/src/pages/Review.tsx:38`: current accuracy thresholds produce multiple mastery values. `web/src/pages/Review.tsx:178` saves only after all questions for one item. New outcome is a conjunction of first independent results, not an accuracy percentage.
- `web/src/pages/QuizPlay.tsx:162`: currently sends item ID, question type and answer; hint/retry metadata is absent. Actual question type must resolve item kind because numeric word/phrase IDs overlap.
- Normal exposure, phonetic notation, required listening playback and post-answer explanations are not answer-revealing test hints. Only assistance revealing the answer before the first evaluated response makes that evaluation non-independent.

## Classification and scheduling evidence

- `backend/app/utils/spaced_repetition.py:28`: old intervals `{0:1, 1:1, 2:2, 3:5, 4:14, 5:30}` gain a cumulative-count multiplier for mastery >=3. Failure increments count too; the new ladder must not reuse that bonus.
- `backend/app/routers/review.py:350`: memory summary mixes rolling time windows and mastery. mastery 3 at +5 days is omitted from all three learned categories.
- `backend/app/routers/review.py:631`: due queue uses the Shanghai end-of-day cutoff and a 50-item limit. `backend/app/utils/spaced_repetition.py:9` returns the next Shanghai midnight as the range end; the legacy inclusive comparison can include exactly-next-midnight timestamps a day early. Preserve actual Shanghai due dates and report this cutoff correction separately in dry-run. New queue must share one due-date predicate across overview, listing and completion.
- `backend/app/routers/review.py:735`: Profile counts mastered progress rows using mastery >=4, unlike the review memory panel. `backend/app/utils/achievements.py:51` counts distinct mastered item IDs. Therefore migration must report old row inflation separately, preserve every valid distinct historical mastered item (even with conflicting duplicate rows), and use one unique-item scope going forward.
- `web/src/pages/Review.tsx:301`: visible labels currently describe 1-day/3-day windows and falsely equate new content with never reviewed. Replace labels and their data definitions together.
- `web/src/pages/Profile.tsx:46`: Profile sums mastered words/phrases. New backend projection must match review's exact scope and state.

## Existing contracts requiring an intentional, bounded change

1. `.trellis/spec/backend/publication.md:130` currently says quiz must not mutate UserProgress or daily scheduling. This will be superseded only for authenticated, validated memory outcomes in the new policy. Public/release predicates, type-first metadata resolution and hidden/future-content rejection remain mandatory. Regression `backend/tests/test_publication_quality.py:471` must be replaced with positive v2 integration plus invalid/private-content no-write tests, not silently deleted.
2. `.trellis/spec/backend/achievements.md:37` onwards: permanent awards never re-lock; user-row lock precedes writes; event, activity and award commit atomically. Mastery predicates move to the shared memory projection; the 18 IDs/thresholds do not change. Existing awards are never removed by migration.
3. `.trellis/spec/backend/achievements.md:136` onwards explicitly denies old request exactly-once delivery. New idempotency guarantees must be scoped to the new protocol, not claimed for historical clients.
4. `.trellis/spec/frontend/learning-feedback.md`: preserve guarded Enter, explicit self-rating ownership, canonical meaning after answering, answer SFX → pronunciation → queued continuation, cancellation and once-per-successful-completion sound.
5. `.trellis/spec/frontend/web-experience.md`: keep responsive layouts, exact zero values, learning drafts and separate progress/report save acknowledgements. Do not equate a memory check in Quiz with completion of a formal daily lesson.

## Migration infrastructure

- No Alembic/migration framework found under `backend/`.
- `backend/app/main.py:78` runs `Base.metadata.create_all` plus idempotent additive helpers.
- `backend/app/utils/conversation_schema.py:21` demonstrates SQLite/PostgreSQL-aware additive schema checks and re-entrant behavior. New tables with unique keys are safer than imposing uniqueness directly on dirty legacy UserProgress rows.
- Runtime DB is PostgreSQL; test DBs are SQLite. SQLite is not evidence for PostgreSQL row-lock/concurrency behavior. Future implementation must test both.
- Migration must offer dry-run/report, resumability, a version/checkpoint and no destructive deletion of UserProgress, QuizRecord, ReviewLog or permanent awards. No production inspection or migration is authorized in this planning turn.

## Earlier read-only verification (not rerun in this task)

The preceding analysis used disposable SQLite, blocked external sockets and stubbed AI generation. It confirmed that quiz errors leave mastery unchanged, review correctness does not clear quiz wrong state, the category gap exists, and the actual frontend review formula produces 0/4, 0/2/4 or 0/1/2/4 for 1/2/3 questions. Early publication fixtures needed an explicit publication-date freeze; future tests must control the actual publication helper and Shanghai clock rather than depending on wall time.

## External background, not a claim of optimal intervals

- Anki deck options: https://docs.ankiweb.net/deck-options.html . Search evidence describes short relearning steps and FSRS target retention, but the proposed fixed ladder is not FSRS. Direct retrieval was blocked by the fetch safety check for a fake-IP address; no bypass was attempted.
- Cepeda et al., 2008, DOI `10.1111/j.1467-9280.2008.02209.x`: https://pubmed.ncbi.nlm.nih.gov/19076480/ . Useful spacing depends on the desired retention horizon. The 1/3/7/15/30 ladder is an understandable initial product rule, not a universally optimal formula.

## Confirmed product decision

On 2026-11-11 the user confirmed historical mastery >=4 is grandfathered as mastered and original review dates remain. The next valid check takes over the new policy; any new failure resets to 1 day. Do not fabricate a historical 15-day pass or make all old items re-earn mastery. The detailed migration matrix, duplicate handling and unknown-date fallback are in `design.md` and remain part of the final planning review, not authorization to run a migration.
