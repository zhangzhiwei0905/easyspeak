# v0.28.4 - Learn Continuation, Known Mastery Skip, Web App Download, Late-Night 04:00 Cutoff & Navigation Cleanup - 20261208-101000

Date: 2026-12-08 10:10:00 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.3"}`
- Version: **0.28.3 -> 0.28.4** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: fix phrase-to-word learn continuation, add learn-time known mastery skip & review exclusion/restore, add Web-only App download modal & public endpoint, add 700ms Stage 1 example pause, move study business-day cutoff to 04:00 Asia/Shanghai with 04:00-09:00 shortcuts, and clean up app-wide back-navigation history & Admin/Settings/QuizPlay return loops).
- Work commit: `e655a1b`
- Web release identity: `20261208-101000`; changelog label `2026-12-08 10:10:00` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-08T02:14:00.100023055Z` (`2026-12-08 10:14:00` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.4"}`

## Shipped changes

- **Phrase-to-word Learn continuation & `alreadyDone` recovery (`web/src/pages/LearnSession.tsx`, `web/src/pages/Detail.tsx`, `backend/app/routers/learn.py`, `backend/app/schemas/learn.py`)**:
  - Keyed `LearnSessionInner` by `contentId`, `learnType`, and `search` so switching `/learn/:id/phrase -> /learn/:id/word` immediately mounts a fresh Stage 1 word session instead of remaining on the completed phrase report.
  - Added `other_type_completed` to `LearnSessionResponse` (including replayed activity responses) so the `alreadyDone` fallback offers a direct jump to the unfinished learn type and a `?practice=1` replay button, and wired live `/daily/today` progress into `Detail.tsx`.
- **Learn-time `已掌握` skip & permanent review exemption (`backend/app/models/{memory,user}.py`, `backend/app/utils/{memory,memory_activity,memory_projection,memory_schema}.py`, `backend/app/main.py`, `backend/app/routers/{learn,review}.py`, `web/src/pages/{LearnSession,Review}.tsx`)**:
  - Added `review_excluded` columns (idempotently backfilled on startup via `_ensure_review_excluded_columns` and `ensure_memory_schema`), `known` item submission support in Stages 1-4 with 5s undo toast in UI, permanent exclusion from due reviews while retaining mastered/check-in credit, and `GET /api/v1/review/excluded` + `POST /api/v1/review/restore` management in `Review.tsx`.
- **Web-only App download entry & public endpoint (`backend/app/routers/app_release.py`, `backend/app/schemas/app_release.py`, `web/src/lib/appDownload.ts`, `web/src/components/{AppDownloadModal,TabBar,AccessGate}.tsx`, `web/src/pages/{Home,Settings}.tsx`)**:
  - Added unauthenticated `GET /api/v1/app/downloads` returning live Android APK & iOS TestFlight links (`Cache-Control: no-store`), surfaced exclusively on Web (`!__MOBILE_BUILD__ && !Capacitor.isNativePlatform()`).
- **700ms pause before Stage 1 example auto-play (`web/src/pages/LearnSession.tsx`)**:
  - Inserted `EXPOSURE_EXAMPLE_DELAY_MS = 700` between target audio `ended` and example auto-play, with clean cancellation on card switch or audio change.
- **04:00 late-night check-in cutoff & 04:00-09:00 wait shortcuts (`backend/app/utils/{publication,checkin,learning_progress,memory_activity}.py`, `backend/app/routers/daily.py`, `backend/app/schemas/daily.py`, `web/src/lib/format.ts`, `web/src/components/DailyReleaseNotice.tsx`, `web/src/pages/Home.tsx`)**:
  - Moved study/check-in cutoff to 04:00 Asia/Shanghai (`09:00-03:59` active window, `04:00-08:59` release wait card with `回顾昨日` and `先去复习` shortcuts).
- **System-wide back-navigation & QuizPlay replay fix (`web/src/lib/{navigation,native}.ts`, `web/src/App.tsx`, `web/src/pages/{Admin,LearnSession,QuizPlay,QuizResult,ConversationHistory,Detail,Vocab,Search}.tsx`, `web/src/components/{AdminContentWorkspace,FeedbackReplyBanner,TabBar}.tsx`)**:
  - Prevented Admin ↔ Settings ping-pong (`exitAdmin -> '/'`), made Admin filter/view search params `{ replace: true }`, added route history tracker + `shouldAvoidPopTarget` + `backTo`, fixed Lightning Quiz unmount draft resurrection (`archived` ref guard in `QuizPlay.tsx`), and constrained Android hardware `backButton` on Home `'/'` and `idx === 0`.

## Guarded Web + Backend deployment

`deploy/release_v0284.py` deployed the 20-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261208-101000`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261208-101000/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261207-174000` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261207-174000`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261208-101000` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261208-101000`
- Candidate image: `sha256:1198c9e1652833004cd804bd1ed27d886c0449bea58ec4e440d33a946b0bb15a` (`easyspeak-api:achievements-20261208-101000`)
- Previous/rollback image: `sha256:a434dcbfa30eec00b521b50addc28ef317a8ea1eab8e7c25a167cdf86a22c6df` (`easyspeak-api:rollback-20261208-101000`)
- Database backup: `database.dump`, `2607919` bytes, SHA-256 `35f3ba7fa376d79e68ad5a6a3a7291ec8355c44f96f2ce883df90c65b57d3807`
- Verified `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.3` until the admin edits user-facing release notes and clicks 「正式发布热更新」 in Admin 「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.4.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.4.zip` (`chmod 644`)
- Size: `3748418` bytes
- SHA-256: `7fc60693537bbb8bd11af5733d993a924e3ba8e64ec21eec3492acc438300156`
- Compatibility baseline: `min_native_version = "0.26.1"`, `min_native_build = 4`, `mandatory = false`
- Live OTA preserved untouched: `0.28.3` (`pending_ota.version = "0.28.4"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `cd web && npm run build`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `24f8e08b2f31a74087e83e388104506b1e8a5abb2a53b7d559aac290414f3278`
- Web archive (`web.tar.gz`) SHA-256: `6484116b349c1adec53378d24c21cfc4d57769a34903335d1d753f77b72fef12`
- Release `manifest.json` SHA-256: `3c420779fe33fdff8791da76bf79f5a264d9d7fcfb998f514683c252d95363bc`
- Public `index.html` (`3036` bytes) SHA-256: `ea5190270fe2ee6fa54fefbe851c4bf63cb91f887934a6c6505383401f44daca`
- Public `sw.js` (`13248` bytes) SHA-256: `4b085ca3a5ba20940e8015c111ed119159de1532d2d51955c966757628bfac89`

## Verification

- Backend unit suites (`test_checkin.py`, `test_reminder_plan.py`, `test_achievement_feedback.py`, `test_memory_activity.py`, `test_publication_quality.py`, `test_app_release.py`, `test_cross_endpoint_regression_smoke.py`, `test_difficulty_content.py`, `test_memory_state.py`, `test_review_quiz.py`, `test_quota.py`): passed prior to version bump.
- Local & server isolated `--network none` smoke (`release_v0284_smoke.py`): passed (`{"status": "ok", "version": "0.28.4", "health": {"status": "ok", "version": "0.28.4"}, "review_excluded_columns_verified": true, "app_downloads_verified": true, "late_night_0400_cutoff_verified": true, "known_mastery_and_restore_verified": true}`).
- Web lint (`cd web && npm run lint`), Web/PWA & Mobile builds: 0 errors.
- Playwright E2E regression suites: `tests/changelog.spec.ts` (**50/50 passed**), `tests/feedback-and-nav.spec.ts` + `tests/completion-audio.spec.ts` + `tests/memory-activity.spec.ts` (**33/33 passed**), `tests/learning-quality.spec.ts` (**27/27 passed**), and earlier pre-QuizPlay-guard run covering `experience.spec.ts`, `conversation.spec.ts`, `learn-flow-enhancements.spec.ts`, `ux-fixes.spec.ts` (all passed; only pre-existing untouched `admin-workspace.spec.ts` lines 96/120 & `profile.spec.ts` stale-refresh stat checks failed).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.4"}`
  - `GET /api/v1/app/downloads` -> `200` with live Android APK (`EasySpeak-v0.28.2-release.apk`) and iOS TestFlight (`https://testflight.apple.com/join/Cn6PTJf7`)
  - `GET /` and `GET /sw.js` -> `200`, SHA-256 matched `manifest.json`
  - `HEAD /downloads/ota/easyspeak-ota-0.28.4.zip` -> `200`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.3"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261208-101000
umask 022
python3 release_v0284.py rollback \
  --release 20261208-101000 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
