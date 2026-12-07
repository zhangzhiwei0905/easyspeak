# v0.28.0 - Dual-Mode Scenario Conversation, Difficulty Prompts, Native Check-In Reminders, LA Fallback & Signed Android APK - 20261207-110942

Date: 2026-12-07 11:09:42 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.15"}`
- Version: **0.27.15 -> 0.28.0** (MINOR +1 / PATCH reset to `0`, Android `versionCode 6`, iOS `CURRENT_PROJECT_VERSION = 6` / `MARKETING_VERSION = 0.28.0`, explicitly requested by user under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `cbc5023`
- Web release identity: `20261207-110942`; changelog label `2026-12-07 11:09:42` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-07T03:16:03.816859509Z` (`2026-12-07 11:16:03` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.0"}`

## Shipped changes

- **Dual-mode AI Conversation & difficulty injection (`backend/app/utils/conversation_scenario.py`, `backend/app/routers/conversation.py`, `backend/app/models/quota.py`, `backend/app/utils/conversation_schema.py`, `backend/app/utils/conversation_sessions.py`, `backend/app/utils/gemini_relay.py`, `backend/app/utils/qwen_relay.py`, `backend/app/utils/fish_audio.py`)**:
  - Added `GET /api/v1/conversation/scenarios` returning `supports_topic_mode`, learner difficulty tier/CEFR label, today's lesson scenario, and up to 14 visible recent scenarios.
  - Extended `POST /api/v1/conversation/sessions` with `mode` (`"topic"` for「场景实战」, `"free"` for「自由对话」) and optional `content_id`, injecting CEFR `A1-A2` / `B1-B2` / `C1-C2` instructions across both modes and role-play prompts for daily lessons in `topic` mode across Gemini Live, Qwen Realtime, and Fish Audio (returns `409` if active provider is fixed-prompt ElevenLabs).
  - Added optional `ELEVENLABS_PROXY` (`backend/app/config.py`, `backend/app/utils/speaking_audio.py`, `backend/app/routers/conversation.py`, default empty direct).
- **Duolingo-style native check-in reminders (no email) (`backend/app/models/user.py`, `backend/app/main.py`, `backend/app/utils/reminder_plan.py`, `backend/app/routers/user.py`, `backend/app/routers/checkin.py`, `backend/app/schemas/user.py`, `backend/app/schemas/checkin.py`)**:
  - Added additive `users` reminder columns (`reminder_enabled`, `reminder_time`, `evening_nudge_enabled`, `evening_nudge_time`), `GET/PUT /api/v1/user/reminder-settings`, and `GET /api/v1/checkin/reminder-plan` (7-day safe theme preview from published lessons and `approved` revisions only).
- **Frontend & Capacitor native integration (`web/src/pages/Conversation.tsx`, `web/src/components/ScenarioBriefingCard.tsx`, `web/src/components/ScenarioPhraseBar.tsx`, `web/src/lib/scenarioMatch.ts`, `web/src/lib/reminders.ts`, `web/src/components/CheckInReminderCard.tsx`, `web/src/pages/Settings.tsx`, `web/src/pages/Home.tsx`, `web/src/pages/Detail.tsx`, `web/src/pages/LearnSession.tsx`, `web/src/lib/changelog.ts`, `capacitor.config.ts`, `android/app/src/main/AndroidManifest.xml`, `ios/App/App.xcodeproj/project.pbxproj`, `ios/App/CapApp-SPM/Package.swift`)**:
  - Added「场景实战 / 自由对话」UI tabs, target phrase live hit progress bar, and one-click topic launch links across Home, Detail, and LearnSession.
  - Integrated `@capacitor/local-notifications@8.3.1` across Android and iOS SPM (`Package.swift`) for 09:00 daily notifications, 20:30 evening streak-rescue (auto-cancelled on daily check-in), and 2-day comeback nudges, plus Settings controls and test notification trigger.
- **Server LA proxy fallback & benchmark (`docs/deployments/2026-12-07-la-proxy-benchmark.md`)**:
  - Configured `LA-FALLBACK` (`Jack` `74.211.104.33` -> `AI-AUTO` fallback) live on `aliyun` mihomo alongside explicit domestic `DIRECT` rules and full latency benchmarks.

## Guarded Web + Backend deployment

`deploy/release_v0280.py` deployed the 17-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261207-110942`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261207-093848` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261207-093848`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261207-110942` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261207-110942`
- Candidate image: `sha256:c159d12b1059bca90c49f2822f2f7256cc03eae64c1ed4d8538ea81151147031` (`easyspeak-api:achievements-20261207-110942`)
- Previous/rollback image: `sha256:c00da7f10164bb9a81af0c235aabb81aecec207a5149a86197411c4e870092b1` (`easyspeak-api:rollback-20261207-110942`)
- Database backup: `database.dump`, `2141812` bytes, SHA-256 `c2fd2a29551a593084efee155298f3f2729001caebbe52eaff2b806847e63c52`
- PostgreSQL schema verified on `easyspeak-db-1`: `users` (`reminder_enabled`, `reminder_time`, `evening_nudge_enabled`, `evening_nudge_time`) and `conversation_sessions` (`mode`, `content_id`, `scenario_snapshot_json`) all present.
- Linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Signed Android APK, iOS Sync & Staged Mobile OTA Draft (`v0.28.0`)

- **Android APK (live via `easyspeak-latest.apk` symlink & `app.mobile_release.android`)**:
  - Latest alias URL: `https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk` (`-> EasySpeak-v0.28.0-release.apk`)
  - Versioned URL: `https://easyspeak.amazingzz.xyz/downloads/EasySpeak-v0.28.0-release.apk`
  - Package: `xyz.amazingzz.easyspeak`, `versionName = "0.28.0"`, `versionCode = 6`
  - Size: `8423752` bytes
  - APK SHA-256: `12648f9fb71235f01ae2e89e6a3680ca898bf3cd45f32a632b2eeb757d2b3960`
  - Signer #1 DN: `CN=EasySpeak, OU=Mobile, O=EasySpeak, L=Shanghai, ST=Shanghai, C=CN` (cert SHA-256 `fb42b5c70db70e21cda2bf86111d68b09f14caac5d0e78de8f10529c564f1e29`, APK Signature Scheme v2 verified)
  - Bundled plugins verified in `assets/capacitor.plugins.json`: `@capacitor/app`, `@capacitor/local-notifications`, `@capacitor/preferences`, `@capacitor/splash-screen`, `@capgo/capacitor-updater`.
- **iOS Xcode project synced (`ios/App/App.xcodeproj/project.pbxproj`, `ios/App/CapApp-SPM/Package.swift`)**:
  - `MARKETING_VERSION = 0.28.0`, `CURRENT_PROJECT_VERSION = 6`, `CapacitorLocalNotifications` included in SPM dependencies (`CapApp-SPM`) ready for Xcode Archive / TestFlight.
- **Staged Mobile OTA Draft (`pending_ota` only, live `ota` preserved at `0.27.15`)**:
  - Bundle URL: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.0.zip`
  - Size: `3736396` bytes
  - SHA-256: `3c37059d97f15eed7e72d64293e54321367e18859d7e67f52b14f40407f3cfc4`
  - Gate: `min_native_version = "0.26.1"`, `min_native_build = 4`, `mandatory = false`, `published_at = null`
  - Restored local `web/dist` to Web/PWA build via `cd web && npm run build`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `352bc1dcc3957673284fe6e98088c742b9a4b2c4799ef51ae8e63ec1363c6c30`
- Web archive (`web.tar.gz`) SHA-256: `5a07c24038143808dd89442833ea0915d23933b16f7b1672226bd2b6013527a4`
- Release `manifest.json` SHA-256: `c286d2216012d0e6af43b6c33d16487297cf81f6d9d0e40681173bdd0115d722`
- Public `index.html` (`3036` bytes) SHA-256: `ced4c2f78d4ccc9cd01dc755888533459cdebbae0a1a919c0f99f59436901e9d`
- Public `sw.js` (`13248` bytes) SHA-256: `1c32c6d42c6a589cfe767aee75b65b820df598a1fe7aef0b16e73298074f3bf5`

## Verification

- Backend pytest (`test_conversation_scenario.py`, `test_reminder_plan.py`, `test_gemini_live.py`, `test_conversation.py`, `test_qwen_realtime.py`, `test_fish_audio.py`, `test_speaking.py`, `test_app_release.py`): **114 passed**.
- Deploy unit tests (`python3 -m unittest test_release_feedback test_release_web -v`): **29 passed**.
- Local & server isolated `--network none` smoke (`release_v0280_smoke.py`): passed (`{"status": "ok", "version": "0.28.0", "health": {"status": "ok", "version": "0.28.0"}, "schema_verified": true, "dual_mode_conversation_verified": true, "reminder_plan_verified": true}`).
- Web lint (`cd web && npm run lint`) & Web/Mobile builds (`npm run build`, `npm run build:mobile`): 0 errors (2 pre-existing warnings in `Admin.tsx`).
- Playwright pre-release suites (`tests/changelog.spec.ts`, `tests/conversation-topic.spec.ts`, `tests/checkin-reminder.spec.ts`): **51 passed** (`8.8s`); broader E2E run prior to release-doc bump (`checkin-reminder.spec.ts`, `checkin-visual.spec.ts`, `conversation-topic.spec.ts`, `conversation.spec.ts`, `gemini-conversation.spec.ts`): **57 passed**.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.0"}`
  - `GET /` and `GET /sw.js` -> `200`, SHA-256 matched `manifest.json`
  - `HEAD /downloads/EasySpeak-v0.28.0-release.apk` & `/downloads/easyspeak-latest.apk` -> `200` (`8423752` bytes)
  - `HEAD /downloads/ota/easyspeak-ota-0.28.0.zip` -> `200` (`3736396` bytes)
  - `GET /api/v1/app/update-check?platform=android&native_version=0.28.0&native_build=6` -> `200 {"action": "none"}`
  - `GET /api/v1/app/update-check?platform=android&native_version=0.27.11&native_build=5&bundle_version=0.27.15` -> `200 {"action": "native_update", ... "latest_version": "0.28.0", "latest_build": 6}`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.27.15"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261207-110942
umask 022
python3 release_v0280.py rollback \
  --release 20261207-110942 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
