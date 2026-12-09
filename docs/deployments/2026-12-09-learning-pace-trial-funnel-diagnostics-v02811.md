# v0.28.11 - Phrase Check-In, 0.5s/450ms Learning Pace, Post-Onboarding Trial Lesson, Diagnostics & Funnel - 20261209-164944

Date: 2026-12-09 16:49:44 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.10"}`
- Version: **0.28.10 -> 0.28.11** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `ce5d168` (`ce5d16819a77800eb469b4821f87410d83ebea15`)
- Web release identity: `20261209-164944`; changelog label `2026-12-09 16:49:44` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-09T09:19:55.143898135Z` (`2026-12-09 17:19:55` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.11"}`

## Shipped changes

- **Phrase-first daily check-in (`backend/app/utils/learning_progress.py`, `web/src/pages/{Home,LearnSession}.tsx`, `.trellis/spec/backend/checkin.md`)**:
  - Updated `today_learning_completed` so days with phrases (`phrases_total > 0`) grant today's check-in upon completing phrases (`phrase_completed`), falling back to `word_completed` only on phrase-less days, while preserving `course_learning_progress.daily_completed` (both completed).
  - Updated Home (`checkedInPartial`) and LearnSession report UIs to celebrate `今日打卡完成` upon phrase completion with optional word practice CTAs (`加练今日单词（可选）` / `继续学单词（可选）`).
- **Learning pace optimization (`web/src/pages/LearnSession.tsx`, `web/src/lib/audio.ts`, `web/src/hooks/useAnswerAudio.ts`, `.trellis/spec/frontend/learning-feedback.md`)**:
  - Shortened `MIN_EXPOSURE_MS` from `2000` to `500` while retaining all 10 items and 4 learning stages.
  - Added `ANSWER_SFX_OVERLAP_MS = 450` (`waitForSfxOverlap`) across both iOS Web Audio and non-iOS `HTMLAudioElement` `playAnswerAudio` paths, and made `useAnswerAudio.advance` immediately abort active feedback audio and advance without blocking while preserving the `advancing` mutex and failed-save retries.
- **Post-onboarding 3-minute trial lesson (`web/src/components/{OnboardingModal,TrialLessonModal}.tsx`, `web/src/lib/trialData.ts`, `web/src/App.tsx`, `web/src/styles/components.css`)**:
  - Added a 3-item × 4-stage difficulty-matched trial lesson immediately after onboarding confirmation (completely isolated from formal `/learn/*` and `/checkin/*`), suppressed when skipping onboarding and permanently dismissed without a re-entry card whenever the user skips.
- **Diagnostic exception logging & aggregation (`backend/app/schemas/user_exceptions.py`, `backend/app/utils/user_exception_events.py`, `backend/app/routers/admin.py`, `web/src/lib/{api,audio,learningPersistence,userExceptionReporter,exceptionLabels}.ts`, `web/src/components/AdminUserExceptions.tsx`, `web/src/styles/admin.css`)**:
  - Expanded browser diagnostic codes/metadata keys (`limit_details` 8 -> 24), added client-version/network/visibility/mute/media error context and persistent offline retry queue (`easyspeak_exception_queue_v1`), and added `GET /api/v1/admin/user-exceptions/summary` + the Admin「问题聚合」summary panel.
- **Learning funnel & Admin user journey (`backend/app/models/learning_funnel.py`, `backend/app/schemas/learning_funnel.py`, `backend/app/utils/learning_funnel.py`, `backend/app/routers/{learn,admin}.py`, `web/src/lib/{funnel,funnelLabels}.ts`, `web/src/components/AdminLearningFunnel.tsx`, `web/src/pages/Admin.tsx`)**:
  - Added `learning_funnel_events` (`POST /api/v1/learn/funnel-events`), `GET /api/v1/admin/funnel/summary`, `GET /api/v1/admin/users/{user_id}/learning-journey`, user-delete cascade cleanup, and Admin「学习漏斗」+ UserDetail「学习轨迹」views (375px responsive grid safe).
- **Interactive design demos (`design/learning-pace-demo/`, `design/trial-lesson-demo/`)**:
  - Added standalone comparison/flow HTML demos reflecting `450ms` overlap and skip-direct-to-Home behavior.

## Guarded Web + Backend deployment

`deploy/release_v02811.py` deployed the 10-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261209-164944`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261209-164944/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261209-140835` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261209-140835`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261209-164944` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261209-164944`
- Candidate image: `sha256:7181bb6c944133da6d46536040de118b6f609957f5803f1b26b35f3d3a3c46ab` (`easyspeak-api:achievements-20261209-164944`)
- Rollback image: `sha256:459d0ab75f9d551b556022db211142c1079b81f464f4a64cf266fd289d36f8fb` (`easyspeak-api:rollback-20261209-164944`)
- Database backup: `database.dump`, `3358237` bytes, SHA-256 `a5fbfbefae0bef6a2f282a6baf0989911b0da4f9c43b72cb111d03b7d3cda0db`
- PostgreSQL schema verified on `easyspeak-db-1`: `public.learning_funnel_events` exists with `ix_learning_funnel_events_openid_occurred` index and `users(openid)` foreign key.
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

No native iOS/Android rebuild is required because only backend handlers/models and frontend JS/CSS changed. Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.10` until the administrator edits user-facing release notes and clicks「正式发布热更新」in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.11.zip`
- Size: `4377372` bytes
- SHA-256: `c87952f29ba765e5252db1fd5547abc9893c47f157a2eb57d3203ca98fa4b9b6`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.10` (`pending_ota.version = "0.28.11"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm run build` (`183` Workbox precache entries).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `07729004e8fc8c7eb703d132bd415e4874883df06a2ee410d1cc405d62869d06`
- Web archive (`web.tar.gz`) SHA-256: `18b870e2352282b35bc3f30cea0db25b3d0375b566a96b7acc32aa6e6305c957`
- Release `manifest.json` SHA-256: `990d1354e2ec2a670127b61310d33da05d9bcec9e1c23537e6e065a87e0154b1`
- Public `index.html` (`3044` bytes) SHA-256: `c3c4c9728416f5b094b697b85ae47d906f2850fdbdf47651a42240a40105e443`
- Public `sw.js` (`15172` bytes) SHA-256: `fb08b71a00ee4590c683eb097c1d567f7b768c163cab16ab6583559b577cd4e1`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote isolated `--network none` smoke (`release_v02811_smoke.py` inside `easyspeak-api:achievements-20261209-164944`): passed (`{"status": "ok", "version": "0.28.11", "health": {"status": "ok", "version": "0.28.11"}, "phrase_checkin_verified": true, "exception_summary_verified": true, "learning_funnel_verified": true}`).
- Backend unit tests (`test_checkin`, `test_difficulty_content`, `test_memory_activity`, `test_user_exceptions`, `test_learning_funnel`): **66/66 passed**.
- Web lint (`npm run lint`, 199 files, 0 errors) & Web/Mobile builds passed.
- Playwright E2E (mocked API context, `EASYSPEAK_SCREENSHOT_DIR=/tmp/es-shots`):
  - `tests/changelog.spec.ts` (post-bump `v0.28.11`): **57/57 passed**.
  - `tests/trial-lesson.spec.ts`: **4/4 passed** (and prior pre-bump runs: audio/learn 7-spec suite + trial-lesson skip tests, `admin.spec.ts` **21/21**, `admin-user-exceptions.spec.ts` + `experience.spec.ts` **63/63**, `audio-email-difficulty` onboarding survey test **1/1**).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.11"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`15172` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.10"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261209-164944
umask 022
python3 release_v02811.py rollback \
  --release 20261209-164944 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
