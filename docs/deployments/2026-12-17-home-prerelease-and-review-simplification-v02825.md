# v0.28.25 - Simplified Pre-Release Home, Single-Type Review Rotation, and Full Review Result Board - 20261217-093121

Date: 2026-12-17 09:31:21 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.24"}`
- Version: **0.28.24 -> 0.28.25** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `b01b966` (`b01b9665587c6b3fc1407db943ddc53e80fe3f19`)
- Web release identity: `20261217-093121`; changelog label `2026-12-17 09:31:21` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-17T01:43:17.445831772Z` (`2026-12-17 09:43:17` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.25"}`

## Shipped changes

- **Pre-09:00 Home simplification & safe theme preview (`backend/app/routers/daily.py`, `backend/app/schemas/daily.py`, `web/src/components/DailyReleaseNotice.tsx`, `web/src/pages/Home.tsx`, `web/src/demo/learning-experience.tsx`, `web/src/styles/experience.css`, `web/src/types/api.ts`)**:
  - Added `_fetch_theme_preview` returning `today_preview` (`TomorrowInfo`) on `TodayResponse` from published `DailyContent` or `approved` `ContentRevision` only (never exposing `pending`/`rejected` drafts or phrases/words before 09:00).
  - Simplified `DailyReleaseNotice` around `今日内容将在 09:00 推送`, the `今日主题预览` metadata card, and action shortcuts (`回顾昨日` / `去复习`), removing `ReminderPrePromptCard`, 04:00 cutoff copy, and the extra Shanghai timezone pill while keeping `WeeklyCheckIn` (`本周打卡`) visible on `Home`.
- **Single-question spaced review & cross-cycle type rotation (`backend/app/models/review_log.py`, `backend/app/main.py`, `backend/app/schemas/user.py`, `backend/app/routers/review.py`)**:
  - Raised `REVIEW_DUE_BATCH_LIMIT` to `100` unique knowledge points and simplified `_build_targeted_review_quizzes` to issue **1 random question per due item per review session** instead of multiple stacked questions across 50 items.
  - Added nullable `review_logs.question_type` (`VARCHAR(64)` via idempotent `_ensure_review_log_columns()` in `lifespan()`) and composite index `idx_review_logs_openid_item_reviewed` on `review_logs (openid, item_type, item_id, reviewed_at)` to avoid repeating the previous session's question type on subsequent review cycles.
- **Full review result board reusing quiz debrief (`web/src/components/QuizResultBoard.tsx`, `web/src/pages/QuizResult.tsx`, `web/src/pages/Review.tsx`, `web/src/lib/quizSummary.ts`)**:
  - Extracted shared `QuizResultBoard` supporting both `'quiz'` and `'review'` contexts, wiring review completion to show phrase/word breakdown, per-type mastery bars, automatic diagnosis, and filterable wrong-question / all-question review with pronunciation and expandable explanations.
- **Release metadata, tests & guarded deploy tooling (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/*`, `backend/tests/*`, `deploy/release_v02825.py`, `deploy/release_v02825_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.25`, updated `APP_CHANGELOG` & tests, and added the 7-file guarded release wrapper and `--network none` offline SQLite smoke suite.

## Guarded Web + Backend deployment

`deploy/release_v02825.py` deployed the 7-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving server `.env`, database data, and unrelated runtime files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261217-093121`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261216-203100` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261216-203100`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-093121` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-093121`
- Candidate image: `sha256:e17e5e914c8013c6f4c6ee6b61812119ac61542b3780adbcc2c3f32ffcc1d9fe` (`easyspeak-api:achievements-20261217-093121`)
- Rollback image: `sha256:733c9ae864fc5f827264aff2140943aea1a38093796e4c96ab4269f890d3c08f` (`easyspeak-api:rollback-20261217-093121`)
- Database backup: `5716156` bytes, SHA-256 `e1f76461443624a9de2190a33cf8ca5e59b00c6503648fbae225f3c9b2cc4117`
- Production PostgreSQL schema check: confirmed `review_logs.question_type` (`character varying(64)`) and `idx_review_logs_openid_item_reviewed` present after `easyspeak-api-1` startup.
- Verified staged Web permissions (`BAD_DIRS=0`, `BAD_FILES=0`) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.24`, published by admin at `2026-12-16T12:46:01.547249+00:00`, until the administrator fills user-facing release notes and publishes `0.28.25` in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.25.zip`
- Remote upload via `deploy/publish_ota.py ota --version 0.28.25 --min-native-version 0.28.2 --min-native-build 8 --skip-build`
- Size: `4629416` bytes
- SHA-256: `e44c322fdc5a73b5fbb7791292d3db83a81036dcd68505d4fb041040eee9b53a`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.24` (`pending_ota.version = "0.28.25"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`187` precache entries, `6844.16 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `29809` bytes) SHA-256: `c5f7929ed6d7cf75aab2aad9bb1baa0c6df9d7458cd951adeb0a73dfa8b1265d`
- Web archive (`web.tar.gz`, `4605111` bytes) SHA-256: `be6a8116fc30702a6177de9bf8a2b7914bac473d7bff405dd2178569f7c991ec`
- Release `manifest.json` (`21678` bytes) SHA-256: `68a30a026dd01f407fa570b351c951cdb4930521abc3642f5ac860e0b4fcf152`
- Public `index.html` (`3052` bytes) SHA-256: `1c597ab857d801abc90f53ee154f375345aba8c9cde49c33e48198f500297872`
- Public `sw.js` (`15421` bytes) SHA-256: `e461e638c2a4440c4f33d52b431861be27ead4650e9f9654c730cc26578671e8`
- Staged OTA archive (`easyspeak-ota-0.28.25.zip`, `4629416` bytes) SHA-256: `e44c322fdc5a73b5fbb7791292d3db83a81036dcd68505d4fb041040eee9b53a`

## Verification

- Backend unit suites (`tests/test_publication_quality.py`, `tests/test_checkin.py`, `tests/test_memory_activity.py`, `tests/test_review_quiz.py`): **105 passed** (`10.252s`), plus `MemoryProjectionTests.test_full_counts_not_page_size_and_selected_early_practice` (**1 passed**, `0.366s`).
- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99 passed** (`1.553s`).
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02825_smoke.py`): passed (`{"status": "ok", "version": "0.28.25", "review_log_schema_ok": true, "today_preview_ok": true, "review_rotation_ok": true, "production_database_touched": false}`).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): passed (`0` errors; `187` Workbox precache entries, `6844.16 KiB`).
- Playwright E2E (`tests/changelog.spec.ts`, `tests/experience.spec.ts`, `tests/learn-flow-enhancements.spec.ts`, `tests/checkin-reminder.spec.ts`, `tests/learning-experience-demo.spec.ts`, `tests/completion-polish.spec.ts`, `tests/result-debrief.spec.ts`): **177 passed** (`3.8m`, `0` failed).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.25"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`15421` bytes) -> `200`, SHA-256 matched local `web/dist`
  - `GET /downloads/ota/easyspeak-ota-0.28.25.zip` -> `200`, `4629416` bytes, SHA-256 `e44c322fdc5a73b5fbb7791292d3db83a81036dcd68505d4fb041040eee9b53a` matched `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.24"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

1. Verify Web behavior on `https://easyspeak.amazingzz.xyz` (`/` pre-09:00 card + weekly check-in + action shortcuts, `/review` single-question rotation and full completion result board).
2. When ready to roll out to mobile users, open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), enter user-facing release notes for `0.28.25`, preview the update dialog, and click **正式发布热更新**.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261217-093121
umask 022
python3 release_v02825.py rollback \
  --release 20261217-093121 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
