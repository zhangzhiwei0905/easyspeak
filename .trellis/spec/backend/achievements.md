# Permanent Achievement Feedback

## 1. Scope / Trigger

Applies to achievement qualification, activity dates, historical backfill and
learning/review/quiz writes. Keep the existing seventeen IDs and thresholds;
`ultimate_all` (满载星光) is the eighteenth permanent award, for earning all
seventeen standard awards. Artwork and stage names are not qualification rules.

## 2. Signatures

- `activity_snapshot(openid, db, now) -> ActivitySnapshot`.
- `AchievementEvent.begin(user, db, now) -> AchievementEvent`.
- `event.finish(db, applied=bool) -> AchievementFeedback`.
- `collect_achievements(user: User, db: Session, now: datetime, activity: ActivitySnapshot) -> tuple[list[Achievement], list[Achievement]]`.
- `GET /user/achievements -> {"achievements": Achievement[]}`.
- Additive `achievement_feedback` on `/learn/progress`, `/learn/report`,
  `/review/complete` and `/quiz/submit`.

```json
{
  "achievement_feedback": {
    "newly_unlocked": [],
    "daily_completed": false,
    "active_streak_days": 0
  }
}
```

## 3. Contracts

- All activity dates use the 04:00 Asia/Shanghai study business day cutoff
  (`study_business_date`), matching learning check-ins (`00:00-03:59` belongs to
  the previous business day). Naive stored timestamps represent UTC.
  LearnSession, ReviewLog and QuizRecord supply genuine activity; same-day
  repetition does not add another learning day.
- Current streak anchors to today, or yesterday until today's activity occurs.
  Historical longest consecutive run can backfill a past streak award.
- `UserAchievement` persistence is authoritative: gaps, mastery regression or
  accuracy decline never re-lock an existing award.
- `STANDARD_ACHIEVEMENTS` contains the original seventeen entries; derive ultimate
  prerequisite IDs from it. Append `ultimate_all` last in `ACHIEVEMENTS`, stage
  standard awards first, then count distinct known prerequisite IDs in this
  user's persisted map (including awards just staged). Never count raw rows,
  unknown IDs, other users' awards or the ultimate itself. Never require current
  metrics to satisfy every standard threshold simultaneously.
- Ultimate uses category `ultimate`, category_zh `终极成就`, progress/target
  `earned prerequisites / len(prerequisites)` (currently 17), suffix `枚`.
  Its last prerequisite and ultimate share one timestamp, transaction and
  `newly_unlocked` response, in catalog order. Full historical collectors get
  quiet begin/GET backfill; an earned ultimate never re-locks.
- Lock the user's row before award evaluation and before applying event writes.
  PostgreSQL `FOR UPDATE` serializes writers; SQLite tests do not demonstrate
  production concurrency safety. No new unique-index migration was introduced.
- Begin silently stages qualifying historical awards. Finish flushes event
  writes, stages genuinely new awards and returns feedback. Helpers never
  commit; caller commits event plus awards atomically.
- GET retains historical-backfill behavior for compatibility, but successful
  writes no longer rely on GET to award achievements.
- In disabled-policy compatibility, mastered counts use distinct item IDs, not row count. Deduplicate same-batch
  progress keys; the last valid mastery wins. No data-cleanup migration.
- Accuracy requires at least twenty answers and an actual ratio >=80%, not a
  rounded display value of eighty.
- Serialize `unlocked_at` as UTC-aware ISO 8601 after database re-read. Backfill
  timestamps record discovery time, not a fabricated historical earn date.
- Learn reports require `phrase|word`, positive `total_items`, existing content
  and at least one content item of that type. Complete formal progress for that
  current lesson type must already exist before creating LearnSession/study-day
  activity. Do not enforce invented strict first-pass/mastery-distribution equality
  against old clients.

## 4. Validation & Error Matrix

| Input / Failure | Required Behavior |
| --- | --- |
| Missing/invalid review item | updated=0; no daily mark or newly unlocked |
| Empty quiz batch | no daily mark or newly unlocked |
| Invalid quiz type or missing question | fail request; rollback staged history and all answers |
| Invalid/mixed/unknown/partial first-lesson progress | 422 before writes; duplicates in a complete valid set apply once |
| Later valid partial progress after full type completion | Apply each typed key once; preserve formal completion |
| Empty report / invalid type | 422 before awarding |
| Missing report content / missing selected type | 404 / 422 before awarding |
| Commit fails | activity and awards both rollback; no successful feedback |
| Same award qualifies twice | persist once under the per-user write lock |
| 16 standard awards plus duplicate/unknown rows | ultimate remains locked at 16/17 |
| Last prerequisite earned in event | stage prerequisite then ultimate; commit or rollback both |
| All standard awards already stored, stats regressed | backfill ultimate quietly with discovery timestamp |

## 5. Good / Base / Bad Cases

- Good: ten repeated updates for one word produce one mastery row, not ten awards.
- Base: learn progress awards mastery, report awards first-learning/streak; client
  merges responses after both are acknowledged.
- Bad: award with `user.study_streak` when the real activity snapshot says zero.
- Bad: show a new award before commit, or mark history backfills as this event's
  newly unlocked rewards.

## 6. Tests Required

`backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v`

Use `-t backend` so discovery imports `tests/__init__.py`, which sets the
isolated file-backed test database before application imports. Bare `-s` from
the repository root skips that setup and is not a valid full-suite invocation.

`test_achievement_feedback.py` covers transactional rollback, mixed sources,
Shanghai 04:00 late-night cutoff / midnight continuity, permanent awards, quiet backfill, accuracy thresholds,
duplicate mastery IDs, invalid reports and timezone-aware unlock dates. Ultimate
regressions cover 0/17 and 16/17, duplicate/unknown IDs and user isolation,
regressed metrics, quiet history, all four activity endpoints, multiple final
prerequisites, repeat requests, shared timestamps and commit-failure rollback.
Existing review/quiz and cross-endpoint suites must continue to pass.

## 7. Wrong vs Correct

```python
# Wrong: displayed rounded accuracy is not qualification evidence.
unlocked = round(correct / total * 100) >= 80

# Correct: require sufficient answers and the exact threshold.
unlocked = total >= 20 and correct * 100 >= total * 80
```

```python
# Correct: stage awards and activity together; commit only in the route.
event = AchievementEvent.begin(user, db, now)
# apply validated activity
feedback = event.finish(db, applied=True)
db.commit()
```

```python
# Wrong: duplicate/unknown rows and the ultimate can inflate this count.
unlocked = db.query(UserAchievement).filter_by(openid=user.openid).count() >= 17

# Correct: after staging standard awards, compare only their distinct known IDs.
earned = len(_ULTIMATE_PREREQUISITES.intersection(persisted))
unlocked = earned == len(_ULTIMATE_PREREQUISITES)
```

No idempotency key exists on old activity endpoints. Do not promise exactly-once
activity delivery when a committed response is lost. Award deduplication is not
the same as activity-request idempotency or durable cross-device notifications.


### Unified activity finalization (2026-11-11)

Begin `AchievementEvent` before writes, taking the user lock first. Early negative
checkpoints finish with `applied=False`, no completed history/study day. Claim each
narrow finalization part before appending history; duplicate False never appends.
Learn progress/report have separate claims/transactions; only report records the
completed LearnSession/study day. Quiz retains actual per-question history without
fabricating formal completion/study day. This does not activate or replace the
next child's award projection.


### Shared active-memory mastery qualification

When memory policy is active OR frozen, `_achievement_metrics` obtains mastered_words/mastered_phrases ONLY from `public_memory`. An unpublished/deleted item, legacy mastery=5 row without new state, or duplicated quiz history cannot bypass this scope. Step4 remains mastered after its due date until a real failure. Disabled policy retains the legacy distinct reader above. All eighteen permanent award IDs/thresholds and `UserAchievement` authority are unchanged: a scope correction or later failure never revokes an already earned award. Course completion/study-day eligibility still uses original formal activity, not acquisition/Quiz memory events. The new `backend/tests/test_memory_projection.py::MemoryProjectionTests.test_achievement_active_public_mastery_and_permanent_awards` asserts PUBLIC mastery metrics only, not persisted-award retention. Actual inherited persistence assertions are `backend/tests/test_achievement_feedback.py::AchievementFeedbackTest.test_existing_persisted_award_is_authoritative_after_gap`, `test_accuracy_requires_twenty_and_eighty_percent_then_stays_permanent`, and `test_ultimate_backfills_full_permanent_history_and_never_relocks` (eighteen persisted awards and unchanged ultimate after sixty days). These are existing regression evidence, not newly added active-policy persisted-award coverage.

The active/frozen public-memory scope also requires same-user typed `UserProgress`;
Quiz-only MemoryState never qualifies as learned/mastered. A formal lesson does not
become eligible for awards merely because an early checkpoint created internal state.
