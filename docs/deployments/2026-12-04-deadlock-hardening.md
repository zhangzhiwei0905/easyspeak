# v0.26.2 - asyncio/PostgreSQL FOR UPDATE deadlock hardening - 20261204-090025

Date: 2026-12-04 09:00:25 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.26.1"}`.
- Version: **0.26.1 -> 0.26.2** (PATCH: eliminate single-process asyncio/PostgreSQL `FOR UPDATE` self-deadlocks across `await`, offload pure-sync lock handlers to FastAPI threadpool, and enforce PG connection lock/idle-tx timeouts).
- Work commit: `171c222`.
- Release metadata commit: `60165eb`.
- Web release identity: `20261204-090025`; changelog label `2026-12-04 09:00:25` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-04 09:04:04` Asia/Shanghai (`2026-12-04T01:04:04.917944191Z`).
- Public health after activation: `{"status":"ok","version":"0.26.2"}`.

## Root cause & shipped fixes

- **Incident background**: On `2026-12-03 22:39:16` Asia/Shanghai, `POST /api/v1/quiz/generate` (`async def`) acquired `SELECT ... FROM users ... FOR UPDATE` via `lock_achievement_user` before `await _enhance_with_ai(...)`. A concurrent request at `22:39:21` entered uvicorn's single asyncio event loop thread and blocked in synchronous `psycopg2` waiting for the same `users FOR UPDATE` row lock, permanently deadlocking the event loop.
- **Layer 1 — Never hold `FOR UPDATE` locks across `await`**:
  - `backend/app/routers/quiz.py`: added read-only `_peek_policy_mode`, deferred `lock_achievement_user` + `policy_mode` into `_issue_quiz` after `await _enhance_with_ai(...)` completes, and re-checked `existing_activity` under lock.
  - `backend/app/routers/speaking.py`: moved `await _read_audio(audio)` before `.with_for_update()` in `submit_attempt`, committed completion state before `await _finish_summary` in `advance_session`, and released read transaction (`db.rollback()`) before `await generate_summary` in `retry_summary` before re-acquiring lock to save.
- **Layer 2 — Offload pure-sync DB lock handlers to threadpool**:
  - `backend/app/utils/memory_activity.py`: updated `activity_transaction` to preserve synchronous handlers instead of wrapping them in `async def`.
  - Converted `user.get_achievements`, `quiz.submit_quiz`, `review.get_due_reviews`, `review.complete_review`, `memory_activity.checkpoint`, `feedback.admin_accept_feedback`, `feedback.admin_reject_feedback`, and `admin.delete_user` from `async def` to `def`.
  - *(Note: `learn.py` was left untouched due to unrelated local WIP and already runs safely under PG timeout circuit breakers.)*
- **Layer 3 — PostgreSQL connection circuit breakers**:
  - `backend/app/database.py`: added `build_engine_kwargs()` setting `options=-c lock_timeout=8000 -c idle_in_transaction_session_timeout=25000` for PostgreSQL connections.

## Guarded deployment

`deploy/release_deadlock_fix_v0262.py` deployed a scoped 10-file backend patch alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261204-090025`
- Release state: `releases/achievement-20261204-090025/state.json`
- Previous backend/Web: `backend-20261203-210349` / `web-20261203-210349`
- Current backend/Web: `backend-20261204-090025` / `web-20261204-090025`
- Candidate image: `sha256:45ad5b50fadfca2de11928f2dc2c1ab08e38820a944deb694c08f84f94aa14c5`
- Previous/rollback image: `sha256:07a731ae584fe15255cca1bb37cc314ad63e7aab5288f31fd9c47c016b8d3f41`
- Rollback tag: `easyspeak-api:rollback-20261204-090025`

## Artifact hashes

- Backend archive SHA-256: `fe72c037b2004d5b59c5e1032e954b6dcef300f875cdd3b14d15c8367c4e1eb6`
- Web archive SHA-256: `b0765be639273cef7169ba6a4a40533a58b8564cc841702ba6ad7c9767b2e03e`
- Public index SHA-256: `000c45342d7e2f08de61564c7c34d0a885f1e1b73e0058c96ff8916cc404f04f`
- Public service worker SHA-256: `3f5576ef118f368d0b2d64f2ba7bdd93d3392079c4b2572c2629e465571aab44`
- Public main JS (`assets/index-BNgbKpCz.js`) SHA-256: `752f3d9db113d84df7bd924ba44ee1b95db51e7efcb443459401ae2fb6612bda`
- Public main CSS (`assets/index-SijNonh0.css`) SHA-256: `6b4d2da398f592b50a029e9b54915c007cdf9378254b9a8fc564dd30896dfc5b`
- Database backup: `database.dump`, 1026757 bytes, SHA-256 `d18d626c6f33e5374e3b9f199c0bb2b27824bcefb21e0e0fb08e1dfbb36e52b6`.

## Verification

- Backend unit tests:
  - `test_db_deadlock_guards`, `test_quiz_distractor_prewarm`, `test_quiz_answer_meaning`, `test_speaking`, `test_app_release`, `test_difficulty_content`, `test_quiz_generate_theme_bug`: 40/40 OK.
  - `test_review_quiz`, `test_quiz_generate_theme_fix`, `test_quiz_generate_theme_preservation` (post-09:00 Asia/Shanghai release cutoff): 31/31 OK.
- Web lint/build (`cd web && npm run lint && npm run build`): 0 lint errors, clean build.
- Playwright (`tests/changelog.spec.ts`): 29/29 passed.
- Isolated candidate-image smoke (`deadlock_fix_v0262_release_smoke.py`) passed on server (`{"status": "ok", "version": "0.26.2"}`).
- Live PostgreSQL session check inside `easyspeak-api-1`: `SHOW lock_timeout` -> `8s`; `SHOW idle_in_transaction_session_timeout` -> `25s`.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.26.2"}`.
  - Public `/`, `/sw.js`, `/assets/index-BNgbKpCz.js`, and `/assets/index-SijNonh0.css` returned `200` and matched manifest SHA-256 byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261204-090025
umask 022
python3 release_deadlock_fix_v0262.py rollback \
  --release 20261204-090025 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
