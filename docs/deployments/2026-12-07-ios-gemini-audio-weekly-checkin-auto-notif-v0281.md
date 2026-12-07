# v0.28.1 - iOS Gemini Audio Fix, Monday Weekly Check-In Reset & Native OS Notification Auto-Prompt - 20261207-124245

Date: 2026-12-07 12:42:45 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.0"}`
- Version: **0.28.0 -> 0.28.1** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`; Android `versionCode 7` / `versionName "0.28.1"`, iOS `CURRENT_PROJECT_VERSION = 7` / `MARKETING_VERSION = 0.28.1`)
- Work commit: `2e41f3b`
- Web release identity: `20261207-124245`; changelog label `2026-12-07 12:42:45` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-07T06:02:12.588549307Z` (`2026-12-07 14:02:12` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.1"}`

## Shipped changes

- **iOS Gemini / Qwen Live silent audio playback fix (`web/src/pages/Conversation.tsx`, `web/src/lib/conversation.ts`, `web/src/lib/qwenConversation.ts`, `web/src/lib/nativeAudio.ts`, `web/src/lib/audio.ts`, `ios/App/App/SceneDelegate.swift`, `ios/App/App/AppDelegate.swift`)**:
  - Synchronously pre-creates and unlocks `AudioContext` inside the user tap gesture before awaiting `/conversation/sessions` / `getUserMedia()`, triggers an iOS-only 1-sample silent tick, and automatically resumes suspended/interrupted contexts on `statechange`, pointer/touch interaction, and `playAudio()`.
  - Added `NativeAudio.setVoiceSession()` on iOS setting `AVAudioSession` to `.playAndRecord` + `.voiceChat` + `[.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP]` and guarded `AppDelegate.applicationDidBecomeActive(_:)` with `NativeAudioPlugin.voiceCaptureActive` so foreground focus restoration never overrides voice calls back to `.ambient`.
- **Monday–Sunday weekly check-in cycle decoupled from continuous streak (`backend/app/utils/checkin.py`, `backend/tests/test_checkin.py`, `web/src/pages/Profile.tsx`, `web/src/pages/Home.tsx`, `web/src/pages/LearnSession.tsx`, `web/tests/experience.spec.ts`)**:
  - `checkin_status()` and `grant_learning_checkin()` now reset the 7-day reward ladder every ISO Monday (`week_start_for()`), resetting Sunday's `next_reward_seconds` to Day 1 (`300s`), while leaving `active_streak_days` (`backend/app/utils/activity.py`) and `user.study_streak` untouched across weeks.
- **Native OS-level notification permission auto-prompt (`web/src/lib/reminders.ts`, `web/src/App.tsx`, `web/tests/checkin-reminder.spec.ts`)**:
  - Added `promptNativeNotificationOnLaunch(authenticated)` so native Capacitor shells (iOS TestFlight / Android APK) automatically invoke the OS-level notification permission prompt once after updating (`LocalNotifications.requestPermissions()`), and upon user approval automatically persist `reminder_enabled = true` (`09:00` morning + `20:30` evening streak rescue), without prompting automatically on Web browsers.

## Guarded Web + Backend deployment

`deploy/release_v0281.py` deployed the 2-file backend patch (`app/config.py`, `app/utils/checkin.py`) alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261207-124245`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261207-110942` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261207-110942`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261207-124245` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261207-124245`
- Candidate image: `sha256:b697fe7e5a46bb845a113b86418f024c9ec359af311ab055223027e2eee012b5` (`easyspeak-api:achievements-20261207-124245`)
- Previous/rollback image: `sha256:c159d12b1059bca90c49f2822f2f7256cc03eae64c1ed4d8538ea81151147031` (`easyspeak-api:rollback-20261207-124245`)
- Database backup: `database.dump`, `2157284` bytes, SHA-256 `5c99093cf46ad80f195406928a76917b4b8bc763d0d2e9b787ea82aaec3f6ba8`
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Signed Android APK, iOS Sync & Staged Mobile OTA Draft (`v0.28.1`)

- **Android APK (live via `easyspeak-latest.apk` symlink & `app.mobile_release.android`)**:
  - Latest alias URL: `https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk` (`-> EasySpeak-v0.28.1-release.apk`)
  - Versioned URL: `https://easyspeak.amazingzz.xyz/downloads/EasySpeak-v0.28.1-release.apk`
  - Package: `xyz.amazingzz.easyspeak`, `versionName = "0.28.1"`, `versionCode = 7`
  - Size: `8424784` bytes
  - APK SHA-256: `1403773c2a9daf48e8c889ae176176c3dc934a5a18e2e0ec8fdfe3815fad95f6`
  - Signer #1 DN: `CN=EasySpeak, OU=Mobile, O=EasySpeak, L=Shanghai, ST=Shanghai, C=CN` (cert SHA-256 `fb42b5c70db70e21cda2bf86111d68b09f14caac5d0e78de8f10529c564f1e29`, APK Signature Scheme v2 verified)
  - Bundled plugins verified in `assets/capacitor.plugins.json`: `@capacitor/app`, `@capacitor/local-notifications`, `@capacitor/preferences`, `@capacitor/splash-screen`, `@capgo/capacitor-updater`.
- **iOS Xcode project synced (`ios/App/App.xcodeproj/project.pbxproj`, `ios/App/CapApp-SPM/Package.swift`, `ios/App/App/SceneDelegate.swift`, `ios/App/App/AppDelegate.swift`)**:
  - `MARKETING_VERSION = 0.28.1`, `CURRENT_PROJECT_VERSION = 7`, `CapacitorLocalNotifications` included in SPM dependencies (`CapApp-SPM`) ready for Xcode `Product > Archive` -> TestFlight.
- **Staged Mobile OTA Draft (`pending_ota` only, live `ota` preserved at `0.28.0`)**:
  - Bundle URL: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.1.zip`
  - Size: `3737448` bytes
  - SHA-256: `4cfeed84cf40a199bc9b6d03fd299e6dc66cb86b653f87dac985dc73f9b6c09e`
  - Gate: `min_native_version = "0.26.1"`, `min_native_build = 4`, `mandatory = false`, `published_at = null`
  - Restored local `web/dist` to Web/PWA build via `cd web && npm run build`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `7b548eeed23a51507d4a07ab6b8c6e2fe8638811171b7fbf6be723b457771c6d`
- Web archive (`web.tar.gz`) SHA-256: `cb369f50b94d8b59372c9ffd26b12c6f483263e2ec270fdc0007606030632283`
- Release `manifest.json` SHA-256: `59d1237fc0e59e247d5cb0912dffbb01b740af287cb39b5da0d94014229cf551`
- Public `index.html` (`3036` bytes) SHA-256: `e67efdc6d9f9ac3975abe006b08951fbb11e64856262c465896c5525d63b9942`
- Public `sw.js` (`13248` bytes) SHA-256: `44818a22a7a67a2e6f54325f44fcfb1b651cd4aaf4635ba2efdce2c6a5a49bf1`

## Verification

- Backend pytest (`test_checkin.py`, `test_reminder_plan.py`, `test_conversation_scenario.py`, `test_gemini_live.py`, `test_conversation.py`, `test_qwen_realtime.py`, `test_app_release.py`): **89 passed**.
- Local & server isolated `--network none` smoke (`release_v0281_smoke.py`): passed (`{"status": "ok", "version": "0.28.1", "health": {"status": "ok", "version": "0.28.1"}, "monday_checkin_reset_verified": true, "continuous_streak_preserved": true}`).
- Web lint (`cd web && npm run lint`) & Web/Mobile builds (`npm run build`, `npm run build:mobile`): 0 errors (2 pre-existing warnings in `Admin.tsx`).
- Playwright pre-release suites (`changelog.spec.ts`, `checkin-reminder.spec.ts`, `checkin-visual.spec.ts`, `conversation-topic.spec.ts`, `conversation.spec.ts`, `gemini-conversation.spec.ts`, `experience.spec.ts`): **163 passed** (`3.7m`).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.1"}`
  - `GET /` and `GET /sw.js` -> `200`, SHA-256 matched `manifest.json`
  - `HEAD /downloads/EasySpeak-v0.28.1-release.apk` & `/downloads/easyspeak-latest.apk` -> `200` (`8424784` bytes)
  - `HEAD /downloads/ota/easyspeak-ota-0.28.1.zip` -> `200` (`3737448` bytes)
  - `GET /api/v1/app/update-check?platform=android&native_version=0.28.1&native_build=7` -> `200 {"action": "none"}`
  - `GET /api/v1/app/update-check?platform=android&native_version=0.28.0&native_build=6&bundle_version=0.28.0` -> `200 {"action": "native_update", ... "latest_version": "0.28.1", "latest_build": 7}`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.0"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261207-124245
umask 022
python3 release_v0281.py rollback \
  --release 20261207-124245 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
