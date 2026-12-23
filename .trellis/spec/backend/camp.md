# 7-Day Travel Camp

## 1. Scope / Trigger

Applies to the `travel` 7-day training camp (`CAMP_SLUG = "travel"`, `CONTENT_VERSION = "travel-v1"`, curriculum in `backend/app/camp/travel_content.py`), user endpoints under `/api/v1/camp/*`, `CAMP-*` redemption in `/api/v1/quota/redeem`, `camp_*` funnel ingestion, and admin endpoints under `/api/v1/admin/camp/*`. Read this before modifying camp visibility gates, unlock windows, step progression, roleplay prompts, or completion rewards.

## 2. Feature Gate & Visibility

- Settings keys stored via `get_setting` / `set_setting`:
  - `camp.travel.enabled` (`SETTING_ENABLED`, default `True`)
  - `camp.travel.public` (`SETTING_PUBLIC`, default `False`)
  - `camp.travel.allowlist` (`SETTING_ALLOWLIST`, `DEFAULT_ALLOWLIST = "8678"`)
- `is_allowlisted(user, raw_allowlist)` splits tokens on commas/whitespace/semicolons and matches exact `user.openid`, case-insensitive `user.email`, or a 4–11 digit suffix when `user.openid.startswith("sms:")`.
- `camp_visible(db, user, "travel")` returns `False` whenever `enabled` is `False`; otherwise returns `True` if `public` is `True`, the user is allowlisted, or `get_enrollment(db, user.openid, "travel")` already exists.
- `/api/v1/camp/me` returns `{"visible": false, "camps": []}` for hidden users; all other `/api/v1/camp/travel*` routes call `_require_visible` and return HTTP `404` (`detail="not found"`, `Cache-Control: no-store`).

## 3. Data Models (`backend/app/models/camp.py`)

| Model | Table | Key constraints & purpose |
| --- | --- | --- |
| `CampOrder` | `camp_orders` | Unique `order_no`, `openid` -> `users.openid`, `channel` (`free`/`redeem`/`admin`), `amount_cents=0`, `original_cents=990`, optional `redeem_code` |
| `CampEnrollment` | `camp_enrollments` | Unique `(openid, camp_slug)` (`uq_camp_enrollment_user_slug`); stores `status` (`onboarding`/`active`/`finished`/`expired`), `level`, `start_date`, `expires_on`, `makeup_used`, `unlock_all`, `baseline_json`, `final_json`, `finished_at`, `reward_granted_at` |
| `CampRedeemCode` | `camp_redeem_codes` | Primary key `code` (`CAMP-XXXXXXXXXX`), `camp_slug`, `batch`, `note`, `used_by` -> `users.openid`, `used_at` |
| `CampDayProgress` | `camp_day_progress` | Unique `(enrollment_id, day)` (`uq_camp_day_progress_enroll_day`); stores `steps_json`, `started_at`, `completed_at`, `score` |
| `CampAttempt` | `camp_attempts` | Unique `(enrollment_id, client_attempt_id)` (`uq_camp_attempt_client_id`); idempotent recording of `review`/`listen`/`speak`/`checkin`/`baseline_*` attempts |
| `CampRoleplaySession` | `camp_roleplay_sessions` | UUID PK `id`; stores `status` (`active`/`completed`/`abandoned`), `turns_json`, `tasks_json`, `complication_fired`, `lifesaver_used`, `user_turns`, `result_json`, `passed` |

## 4. Enrollment Channels & Quota Redeem Bridge

- `enroll_free` records a 0-yuan `CampOrder` (`amount_cents=0`, `original_cents=990`, `channel="free"`) and `CampEnrollment(status="onboarding")`, idempotently returning an existing enrollment.
- `redeem_camp_code` locks `CampRedeemCode` (`with_for_update()`), binds `used_by` / `used_at`, writes a `channel="redeem"` order, and creates the enrollment.
- `POST /api/v1/quota/redeem` (`backend/app/routers/quota.py`) detects `CAMP-` prefixes, calls `redeem_camp_code` without requiring allowlist visibility, and returns `camp_slug="travel"` (`response_model_exclude_none=True` keeps `ES-*` responses byte-identical without `camp_slug`).

## 5. Window & Unlock Rules

- Day 0 (`onboarding`) is always accessible (`is_day_unlocked` returns `True`).
- Completing Day 0 check-in sets `status="active"`, `start_date=camp_today()` (`study_business_date`), and `expires_on=start_date + timedelta(days=9)` (10-day window).
- Days 1–7 unlock one per calendar day (`today >= start_date + timedelta(days=day - 1)`) unless `unlock_all=True`.
- `POST /api/v1/camp/travel/makeup` extends `expires_on` by 3 days (`makeup_extend_days`) once per enrollment when expired or `days_left <= 2`.
- When `final.level == "retry"`, `final_retake_allowed` unlocks Day 7 final retake for 3 days after `finished_at`.
- Admin actions (`unlock_all`, `lock_normal`, `extend_window`, `reset`) adjust unlock flags, extend `expires_on` by 3 days, or clear enrollment/progress/orders while restoring consumed `CAMP-*` codes.

## 6. Daily 6-Step Flow & Error Matrix

- `STEPS_BY_DAY`:
  - Day 0: `("goal", "baseline_speak", "baseline_listen", "lifesavers")`
  - Days 1–6: `("review", "learn", "listen", "speak", "roleplay", "checkin")`
  - Day 7: `("weak_review", "final", "checkin")`

| Condition | HTTP Status & `detail.code` | Notes |
| --- | --- | --- |
| Hidden user on `/travel*` | `404` (`"not found"`) | No-store header set |
| Locked day or expired window | `403` `day_locked` | Respects `unlock_all` and `final_retake_allowed` |
| Missing prerequisite steps at `speak` or `checkin` | `409` `step_incomplete` | Returns `missing_steps` / `missing_items` |
| Upstream roleplay LLM failure/bad JSON | `502` `roleplay_ai_failed` | Non-mutating: `turns_json` / `user_turns` unchanged |
| Voice STT unconfigured on audio submit | `503` `speaking_unavailable` | Text submission path remains available |

## 7. Turn-Based Roleplay

- Endpoints: `POST /travel/roleplay/start`, `POST /travel/roleplay/{sid}/turn`, `POST /travel/roleplay/{sid}/finish`.
- Limited to `MAX_ROLEPLAY_SESSIONS_PER_DAY = 8` and `MAX_ROLEPLAY_TURNS = 12` per session.
- `backend/app/utils/camp_ai.py` (`roleplay_turn`, `roleplay_evaluate`) reuses `resolve_provider` + `chat_completion`, strips JSON fences with one repair attempt, rolls back DB reads before network calls (`db.rollback()`), and consumes **zero** realtime conversation quota (`routers/conversation.py` untouched).

## 8. Completion Reward

- When Days 1–7 all have `completed_at` set, `checkin_travel_day` marks `enrollment.status = "finished"` and invokes `grant_camp_completion_reward(db, enrollment)`.
- `grant_camp_completion_reward` calls `ensure_quota(..., commit=False)` + `lock_quota`, re-checks `enrollment.reward_granted_at` idempotently, adds `COMPLETE_REWARD_SECONDS = 600` (+10 min) to `balance_seconds` and `gifted_seconds`, and writes `QuotaTransaction(kind="grant", note="camp:travel:complete")` in the same transaction.

## 9. Funnel Events (`backend/app/schemas/learning_funnel.py`)

Allowed camp events: `camp_ad_viewed`, `camp_ad_clicked`, `camp_ad_dismissed`, `camp_landing_viewed`, `camp_enroll_clicked`, `camp_redeem_submitted`, `camp_onboarding_step`, `camp_day_opened`, `camp_step_entered`, `camp_step_completed`, `camp_lesson_exited`, `camp_card_shared`, `camp_phrasebook_viewed`, `camp_report_viewed`.

## 10. Admin Endpoints (`backend/app/routers/admin_camp.py`)

Protected by `verify_admin` under `/api/v1/admin/camp/*`: `GET /camp/catalog`, `GET / PUT /camp/settings`, `GET /camp/overview`, `GET /camp/orders`, `GET /camp/students` (supports `q` search across phone/email/openid/nickname/destination, `status`, `page`/`size`, returns `all_total`, `pages`, `days_summary`, `current_day_steps_done/total`), `GET /camp/students/{openid}` (returns `summary`, ordered `steps_detail`, per-day attempt/roleplay counts, and attempt `step_label`/`prompt_zh`), `POST /camp/students/{openid}/actions`, `POST / GET /camp/redeem-codes`. In the admin UI, Training Camp is mounted as the `训练营` sub-tab inside `用户管理` (`AdminUsersWorkspace`).

## 11. Tests

- Backend: `backend/tests/test_camp.py`
- Frontend E2E: `web/tests/camp.spec.ts`
