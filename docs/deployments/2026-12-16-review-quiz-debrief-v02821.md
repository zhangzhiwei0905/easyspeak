# v0.28.21 - Interleaved Review, Random Quiz Upgrade, Check-In Debrief, and Topic Picker - 20261216-111552

Date: 2026-12-16 11:15:52 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.20"}`
- Version: **0.28.20 -> 0.28.21** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `34d8973` (`34d8973578bc86178f2703df00d5c560221aa0c0`)
- Web release identity: `20261216-111552`; changelog label `2026-12-16 11:15:52` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-16T03:27:56.718088088Z` (`2026-12-16 11:27:56` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.21"}`

## Shipped changes

- **Cross-item interleaved spaced review (`web/src/lib/reviewQueue.ts`, `web/src/pages/Review.tsx`)**:
  - Shuffled item order globally and interleaved questions across due items while preserving each item's stage progression and ensuring interval advancement (`/review/complete`) only triggers once all question types of an item are completed.
- **Random Quiz performance, UX, and upgraded result review (`backend/app/routers/quiz.py`, `backend/app/schemas/quiz.py`, `web/src/lib/quizStorage.ts`, `web/src/lib/quizSummary.ts`, `web/src/pages/Quiz.tsx`, `web/src/pages/QuizPlay.tsx`, `web/src/pages/QuizResult.tsx`)**:
  - Replaced `闪电测验` with `随机出题`, added `10 / 20 / 50` count selection (default `10`), removed the 3-minute countdown limit, cleared draft state cleanly on exit so every restart starts a fresh question set, and eliminated blocking AI/extra SQL queries during `/quiz/generate`.
  - Added optional additive metadata (`tts_text`, `meaning`, `explanation`) to `QuizResultItem` and upgraded `QuizResult` to a 2-column Web / 1-column Mobile layout featuring KPIs, phrase/word & per-type breakdown, automated diagnosis, filterable wrong/all question review with TTS playback and expandable explanations, and next-achievement progress when no new badge unlocked.
- **Simplified check-in debrief & 30s weak drill (`web/src/lib/learnDebrief.ts`, `web/src/components/LearnWeakDrillModal.tsx`, `web/src/pages/LearnSession.tsx`, `web/src/styles/experience.css`)**:
  - Streamlined post-learning completion into a centered single-column debrief flow with compact stats, check-in reward receipt, achievement ceremony (shown only on real unlocks), default-collapsed weak expression rows with isolated audio playback and expandable notes/examples, and an in-memory 30s mini-drill modal leading smoothly to scenario practice.
- **Spoken Dialogue topic picker anchor (`web/src/components/ScenarioBriefingCard.tsx`, `web/src/pages/Conversation.css`)**:
  - Anchored the `切换主题` dropdown directly below its trigger button with outside-click and Escape dismissal.
- **Release metadata, tests & guarded deployment tooling (`backend/app/config.py`, `web/src/lib/changelog.ts`, `deploy/release_v02821.py`, `deploy/release_v02821_smoke.py`, tests)**:
  - Bumped `APP_VERSION` to `0.28.21`, updated `APP_CHANGELOG`, added `test_quiz_submit_includes_review_metadata`, Playwright `tests/result-debrief.spec.ts`, updated existing regression specs, and added the guarded 3-file release & offline smoke scripts.

## Guarded Web + Backend deployment

`deploy/release_v02821.py` deployed the 3-file backend patch (`app/config.py`, `app/routers/quiz.py`, `app/schemas/quiz.py`) alongside the rebuilt Web/PWA bundle (`umask 022`), preserving server environment configuration, uncommitted unrelated workspace files, and database state.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261216-111552`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261215-092200` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261215-092200`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261216-111552` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261216-111552`
- Candidate image: `sha256:bc3f49a6cdc32d043524b38b580e7f5f3f41e120bb4b481cc1a4f4e2ff4dde3e` (`easyspeak-api:achievements-20261216-111552`)
- Rollback image: `sha256:da72d0ac7420e9e9d80e746cf01b4e1606f44682f8d1919832aae1fe111277d1` (`easyspeak-api:rollback-20261216-111552`)
- Database backup: `5400592` bytes, SHA-256 `009b5931ace68e024ef21ad6708099d340c3eb13a8205ab8ea10d10936ac5526`
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty -> `WEB_PERMS_OK`) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.20` until the administrator fills user-facing release notes and publishes in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.21.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.21.zip` (`chmod 644`)
- Size: `4607231` bytes
- SHA-256: `7b6f29de13350c94c076408136f64cd8065caf53666961e24b65eeef474c3b45`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.20` (`pending_ota.version = "0.28.21"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `cd web && npm run build` (`185` Workbox precache entries, `6769.34 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `19890` bytes) SHA-256: `110f5ac7b502a449c32bb4fa0c7521429aeb4ed041ea80712220f5627f4736bc`
- Web archive (`web.tar.gz`, `4583120` bytes) SHA-256: `579c328228d80ac4049a023e1558ce8c4fde8a41c0fb9c8b8c7f4dc09719c56d`
- Release `manifest.json` (`21057` bytes) SHA-256: `7c44dcda941cc05188628a38664ab86107bae00407b24a5bb47a0075ea701218`
- Public `index.html` (`3052` bytes) SHA-256: `27c02fccbdd99dd8d90e105b9fe521b5651637aa0fab5ec1a187e348fd443679`
- Public `sw.js` (`15287` bytes) SHA-256: `23abdb8561f0c51656a5bedafb93f0d02781636699faffdb225d9c281447a325`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02821_smoke.py`): passed (`{"status": "ok", "version": "0.28.21", "health": {"status": "ok", "version": "0.28.21"}, "builders": 9, "random_20_generated": 20, "submit_review_metadata_verified": true, "production_database_touched": false}`).
- Targeted backend quiz & performance suites (`backend/tests/test_review_quiz.py`, `test_quiz_answer_meaning.py`, `test_distractor_upgrade.py`, `test_performance_guards.py`): **38/38 passed**.
- Pre-release full frontend verification (`npm run lint && npm run build`): passed (`0` errors). Playwright suites run against release changes: `tests/changelog.spec.ts` (**67/67 passed**); `tests/result-debrief.spec.ts`, `tests/completion-polish.spec.ts`, `tests/achievement-feedback.spec.ts`, `tests/completion-audio.spec.ts`, `tests/learn-flow-enhancements.spec.ts`, `tests/feedback-and-nav.spec.ts`, and `tests/experience.spec.ts` (**121/121 passed** prior to changelog entry addition).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.21"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`15287` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /downloads/ota/easyspeak-ota-0.28.21.zip` -> `200`, `4607231` bytes, SHA-256 matched `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.20"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

1. Open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), enter user-facing release notes for `0.28.21`, preview the update dialog, and click **正式发布热更新** when ready.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261216-111552
umask 022
python3 release_v02821.py rollback \
  --release 20261216-111552 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```

## Same-version Web polish redeploy (20261216-115257)

Date: 2026-12-16 11:52:57 Asia/Shanghai

- Code commit: `419899c` (`419899cb3504ed1a2585ad81e462803fac9b84fd`) removing outer rectangular borders/cards on `QuizResult` right-column sections (`web/src/pages/QuizResult.tsx`, `web/src/styles/experience.css`, `web/tests/result-debrief.spec.ts`).
- Scope: Static-only Web redeploy via `deploy/release_web.py` and refreshed live `0.28.21` mobile OTA package while keeping `APP_VERSION = "0.28.21"` unchanged (backend container untouched; `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.21"}`).
- Web release paths on `aliyun`:
  - Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261216-115257`
  - Previous live Web: `/home/zhangzhiwei/apps/easyspeak/releases/web-20261216-111552`
  - Active Web: `/home/zhangzhiwei/apps/easyspeak/releases/web-20261216-115257` (`umask 022`, `WEB_PERMS_OK`, `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact)
  - Rollback Web: `/home/zhangzhiwei/apps/easyspeak/releases/web-rollback-20261216-115257`
- Web artifact hashes:
  - `web.tar.gz` (`4583162` bytes) SHA-256: `fc3953b1d340837ce05ca4419bf4d295a8dcead1a4f25cbd5daf2cee90a062f0`
  - `manifest.json` (`21282` bytes) SHA-256: `d4581004c80115f4878cb86d74e3b398443dac53f49b21e80722c602644ce9d0`
  - Public `index.html` (`3052` bytes) SHA-256: `3f32dfbb3fe8e86092691c768a1d086fde4130093a5491ad42db5a10f785cb16`
  - Public `sw.js` (`15287` bytes) SHA-256: `4a666422e1d355f6599d8b7a69346da96ccf279b509960841aa2ca4ebb33a3b9`
- Refreshed live `0.28.21` mobile OTA package:
  - Package: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.21.zip` (`4607445` bytes, `chmod 644`)
  - SHA-256: `5200e7accac54a7ed4e6efa7386015351081ac411351d7c029a824e8bd5600b8` (HTTPS download verified)
  - Synced `ota.sha256` and `ota.size_bytes` on the already-live `0.28.21` OTA entry (`published_at = 2026-12-16T03:34:48.512943+00:00`, existing admin-authored `notes`, `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `pending_ota = null` preserved untouched)
  - Verified `GET /api/v1/app/update-check?platform=ios&native_version=0.28.2&native_build=8&bundle_version=0.28.20` returns `action = "ota_update"` with the refreshed SHA-256 and preserved notes.
  - Restored local `web/dist` to Web/PWA build via `cd web && npm run build`.
- Verification before `419899c`: `cd web && npm run lint && npm run build` passed (`0` errors); Playwright suites `tests/result-debrief.spec.ts`, `tests/achievement-feedback.spec.ts`, `tests/completion-audio.spec.ts`, and `tests/feedback-and-nav.spec.ts` (**46/46 passed**).

### Static Web Rollback (20261216-115257)

```bash
cd ~/apps/easyspeak/release-uploads/20261216-115257
umask 022
python3 release_web.py rollback \
  --release 20261216-115257 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
