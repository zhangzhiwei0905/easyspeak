# Learning Check-In Rewards

## 1. Scope / Trigger

Applies to the daily learning check-in, its AI-conversation quota reward and
`GET /api/v1/checkin/me`. Read this before changing Learn completion,
`LearningCheckIn`, quota grants or the check-in ladder.

## 2. Signatures

- `CHECKIN_REWARDS_SECONDS = (300, 360, 420, 480, 540, 600, 900)` — minutes
  `5, 6, 7, 8, 9, 10, 15`; one cycle totals 60 minutes.
- `checkin_status(db, openid, today=None) -> dict` — read-only current cycle.
- `grant_learning_checkin(db, user, local_date) -> tuple[LearningCheckIn | None, int]` —
  issue at most one reward and return `(new row, balance_seconds)`.
- `checkin_feedback(db, user, local_date) -> dict` — response receipt attached
  to `LearnReportResponse.check_in`.
- `today_learning_completed(db, openid, local_date=None) -> bool` — server-side
  completion of the released lesson for the report's business date.
- `GET /api/v1/checkin/me` -> `CheckInStatus`; `POST /api/v1/learn/report` ->
  optional `check_in: CheckInFeedback`.
- `learning_check_ins`: unique `(openid, local_date)`, plus `streak_day`,
  `reward_seconds` and unique `quota_transaction_id`.

## 3. Contracts

- A check-in is earned, not tapped. There is no manual button, make-up day or
  historical-content backfill. The only reward trigger is a successfully
  accepted Learn report after every item of the currently released lesson is
  formally learned.
- Completion is computed from `UserProgress` distinct item IDs for today's
  `DailyContent`, not from a client `daily_completed` flag, local draft or
  achievement activity. Completing the phrase group is sufficient for check-in
  whenever phrases exist; a phrase-less lesson falls back to requiring the word
  group (`course_learning_progress.daily_completed` still tracks whether all
  groups in the lesson are finished).
- Business day is `study_business_date()`: the Shanghai calendar date at/after
  04:00, otherwise the previous date (`LATE_NIGHT_CUTOFF_HOUR = 4`). This keeps
  a lesson learned between 00:00 and 03:59 tied to the previous business day's
  still-open lesson instead of the upcoming day.
- The Learn report captures `local_date` once, before any reward checks, and
  passes it into completion, grant and feedback helpers. Do not recompute the
  business date inside the same transaction, because a report crossing 04:00
  could otherwise check yesterday's completion against today's row.
- The ladder is `5/6/7/8/9/10/15` minutes. A consecutive next day advances one
  step; day 8 starts a new ladder at 5 minutes while the overall streak keeps
  counting. A missed day restarts the ladder at day 1.
- Check-in streak is independent of `active_streak_days`/`study_streak`, though
  both share the 04:00 Asia/Shanghai study business day cutoff.
  Review and quiz activity never creates a check-in or advances this ladder.
- The grant adds `balance_seconds` and `gifted_seconds`, writes a
  `QuotaTransaction(kind="check_in")`, and links it from the check-in row.
  `ensure_quota(..., commit=False)` must keep lazy initialization in the same
  Learn transaction. The helper flushes but never commits.
- Idempotency has two layers: the caller checks for an existing day, then the
  unique `(openid, local_date)` insert is the concurrency authority. A loser
  returns no new row and must not top up again. `GET /checkin/me` never writes
  a reward or a lazy quota balance.
- The reward is issued only after the final report is accepted. An exact
  report replay may return the existing receipt but must not create another
  day, quota transaction or balance change. A failed transaction rolls back
  the check-in row, quota mutation and transaction together.
- Admin user deletion must remove `learning_check_ins` before deleting
  `quota_transactions`; the check-in row references its ledger entry. Keep the
  deletion list ordered child-first so the FK never blocks account cleanup.

## 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Lesson not fully learned | Do not grant; status stays unchecked |
| Historical lesson completed | Do not grant for today |
| Same-day repeat or concurrent report | At most one row and one quota credit |
| GET status | No writes, even for a first-time quota account |
| Day 7 completed, next day learned | New ladder day 1, +5 minutes |
| Missed one or more days | Restart ladder day 1 |
| Report/progress transaction fails | Roll back all check-in and quota writes |

## 5. Good / Base / Bad Cases

- Good: a learner finishes all phrases and words after 09:00; the report commits
  `LearningCheckIn(day=3, 420s)`, the quota credit and a `check_in` ledger row
  atomically.
- Base: a learner has only a phrase lesson today and completes it; that is a
  valid check-in because the word group has no content.
- Bad: using a browser-local "done" flag, rewarding a review/quiz, creating a
  second row by retrying the report, or treating the existing active-learning
  streak as the reward ladder.

## 6. Tests Required

- `backend/tests/test_checkin.py`: ladder/cycle, day-8 reset, missed-day reset,
  read-only GET, 09:00 boundary, report-only grant, idempotent retry and ledger.
- `backend/tests/test_quota.py`: lazy grant and settlement behavior still hold
  with `commit=False`.
- `backend/tests/test_memory_activity.py` and
  `backend/tests/test_achievement_feedback.py`: Learn/Review/Quiz transaction and
  replay contracts remain intact.
- Web: Profile ladder at 360/390px in both themes, Home completion receipt and
  no horizontal overflow; build and lint must pass.

## 7. Wrong Vs Correct

```python
# Wrong: trust the client, or commit the lazy quota grant separately.
if request.daily_completed:
    grant_learning_checkin(db, user, visible_before())
    db.commit()

# Correct: compute from formal progress, keep one transaction, let the unique
# day key arbitrate retries/concurrency.
if today_learning_completed(db, user.openid, local_date):
    grant_learning_checkin(db, user, local_date)
    checkin = checkin_feedback(db, user, local_date)
db.commit()
```
