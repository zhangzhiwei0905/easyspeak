# Learning Funnel Analytics

## 1. Scope / Trigger

Applies to `learning_funnel_events`, `POST /api/v1/learn/funnel-events`, and the
admin funnel/journey endpoints (`GET /api/v1/admin/funnel/summary`,
`GET /api/v1/admin/users/{user_id}/learning-journey`). Read before modifying
funnel event names, metadata sanitization, dropoff bucketing, or user deletion.

## 2. Signatures

### Database

Table: `learning_funnel_events` (`backend/app/models/learning_funnel.py`)

- `id` INTEGER PK
- `event_id` VARCHAR(64) UNIQUE (client UUID idempotency key)
- `openid` VARCHAR(64) FK `users.openid`, indexed
- `event` VARCHAR(32), indexed
- `business_date` DATE, indexed (computed server-side via `study_business_date(occurred_at)`)
- `occurred_at` DATETIME (UTC naive; client timestamp accepted if within `[now - 7d, now + 5m]`, otherwise server `now`)
- `received_at` DATETIME
- `attempt_key` VARCHAR(64) NULL
- `content_id` INTEGER NULL
- `learn_type` VARCHAR(10) NULL (`phrase | word | trial`)
- `phase` VARCHAR(16) NULL (`exposure | quiz | recall | report`)
- `item_index` INTEGER NULL (`0..500`)
- `item_total` INTEGER NULL (`0..500`)
- `metadata_json` TEXT NULL
- Composite index: `ix_learning_funnel_events_openid_occurred(openid, occurred_at)`

### HTTP APIs

```http
POST /api/v1/learn/funnel-events
Authorization: Bearer <user JWT>
```

Accepts `events` (max 20 per batch), rate-limited to `60/minute` per user, returns
`202 {"accepted": n}`.

```http
GET /api/v1/admin/funnel/summary?days=7
GET /api/v1/admin/users/{user_id}/learning-journey
X-API-Key: <admin key>
```

## 3. Contracts

- **Event whitelist (`FUNNEL_EVENTS`)**: `onboarding_viewed`,
  `onboarding_completed`, `home_viewed`, `lesson_started`, `phase_entered`,
  `lesson_backgrounded`, `lesson_exited`, `lesson_completed`, `trial_offered`,
  `trial_started`, `trial_skipped`, `trial_completed`. Unknown events return
  `422`.
- **Permissive metadata**: only `resumed`, `mode` (`today | history | practice`),
  `duration_sec`, `checked_in`, `elapsed_sec`, `step`, `difficulty`, and
  `reason` are kept (booleans, ints, or strings truncated to 40 chars). Unknown
  metadata keys are silently dropped rather than failing the batch.
- **Idempotency**: duplicate `event_id`s are ignored via pre-lookup and
  `IntegrityError` fallback.
- **Dropoff aggregation**: attempts `(openid, content_id, learn_type, business_date)`
  that have `lesson_started` without `lesson_completed` use the last
  `phase_entered` / `lesson_exited` / `lesson_backgrounded` event to bucket
  exposure/recall (`1-3`, `4-6`, `7-10`) and quiz (`1-5`, `6-10`, `11-15`,
  `16-20`, or `重试` when `item_index >= base_total * 2`).
- **Review journey integration (`learning-journey`)**: `build_user_learning_journey` also queries `ReviewLog` (ordered ascending), folds `reviewed_at` into `last_active_at`, groups contiguous same-day review logs separated by `<= 15 minutes` into `kind="review"`, `event="review_completed"` timeline items (with `total_items`, `phrase_count`, `word_count`, `passed_count`, `failed_count`, `duration_seconds`), and reports `review_sessions` and `reviewed_items`.
- **Cascade deletion**: `DELETE /api/v1/admin/users/{user_id}` must delete
  `LearningFunnelEvent` rows before deleting the parent `User` row.

## 4. Tests Required

- `backend/tests/test_learning_funnel.py`: batch ingestion, duplicate
  `event_id` idempotency, unknown event `422`, unknown metadata silent drop,
  time-clamping & `business_date` computation, admin summary `cohort_steps`,
  `activity_steps`, `dropoffs` (including quiz retry bucket), `daily`, user
  `learning-journey` (`last_stop`, timeline merge including `ReviewLog` rounds, 30-day problems), and user
  deletion cascade cleanup.
