# v0.28.2 - Gemini Live Burst Buffering, Low-Sensitivity VAD Echo Gate & iOS AudioContext Isolation - 20261207-161600

Date: 2026-12-07 16:16:00 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.1"}`
- Version: **0.28.1 -> 0.28.2** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`; Android `versionCode 8` / `versionName "0.28.2"`, iOS `CURRENT_PROJECT_VERSION = 8` / `MARKETING_VERSION = 0.28.2`)
- Work commit: `760bede`
- Web release identity: `20261207-161600`; changelog label `2026-12-07 16:16:00` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-07T08:25:57.837142472Z` (`2026-12-07 16:25:57` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.2"}`

## Root Causes Diagnosed (Sessions `#169`..`#180`, `2026-12-07 15:38..15:48` Asia/Shanghai)

1. **Unexpected mid-call disconnections (`#169, #170, #175, #178` -> `user_exception_logs` `#466, #467, #469, #472`: `gemini.relay.input_overload`)**:
   - `backend/app/utils/gemini_relay.py` capped its input token bucket at `6,400` bytes (`200ms` of 16kHz PCM16LE) and awaited `send_upstream()` synchronously inside `read_client()` with a `1s` timeout. Any `>=220ms` mobile wireless burst or trans-Pacific proxy jitter (`GEMINI_PROXY=http://host.docker.internal:7890` -> mihomo `LA-FALLBACK -> Jack`) exhausted the bucket on frame 11 and terminated the call, regardless of whether the user's phone had VPN off or on.
2. **AI opening sentence self-interrupted (`（已打断）`) when user did not speak (`#175`..`#178` transcripts)**:
   - iPhone bottom loudspeaker output bled into the bottom microphone during the opening 500ms before iOS AEC converged (`AI "Welcome to..." -> user "Welcome to"`, `AI "Attention please..." -> user "Attention"`), while `gemini_relay.py` used Google's default high-sensitivity VAD without `realtimeInputConfig.automaticActivityDetection`.
3. **Intermittent silent AI audio on iOS (`#171`..`#174`, `#179`, `#180` on `native_version=0.26.1&native_build=5&bundle_version=0.28.1`)**:
   - `web/src/lib/audio.ts` left its `.ambient` phrase-TTS `AudioContext` (`iosAudioCtx`, woken by `onIOSGesture` or prior phrase TTS such as `15:46:50` right before `#179` & `#180`) open and active during voice calls, competing with the conversation playback graph on WebKit; `onIOSResumeSurface` also skipped re-asserting `play-and-record` when returning from Control Center/background during an active call, and `Conversation.tsx` had an untracked `restoreAmbientAudioSession()` fallback branch.

## Shipped changes

- **Gemini Live 3s burst buffer, async upstream coalescing & low-sensitivity VAD (`backend/app/utils/gemini_relay.py`, `backend/tests/test_gemini_live.py`)**:
  - Raised `MAX_INPUT_BURST_BYTES` from `6,400` (`200ms`) to `96,000` (`3.0s`), `MAX_INPUT_FRAME_BYTES = 19,200`, `MAX_QUEUED_OUTPUT_SAMPLES = 240,000`, and `UPSTREAM_SEND_TIMEOUT_SECONDS = CLIENT_SEND_TIMEOUT_SECONDS = 5.0`.
  - Decoupled `read_client()` from trans-Pacific `upstream.send()` via bounded `upstream_audio_queue` (`maxsize=200`, drained cleanly up to `2.0s` on `"stop"`), coalescing `qsize >= 3` backlogs up to `6,400` bytes per upstream message while preserving 1-for-1 forwarding under normal cadence.
  - Configured `setup.realtimeInputConfig.automaticActivityDetection` (`START_SENSITIVITY_LOW`, `END_SENSITIVITY_LOW`, `prefixPaddingMs: 120`, `silenceDurationMs: 500`) and moved `observe_revocation()` DB polling off the asyncio event loop (`asyncio.to_thread` every `0.75s`).
- **iOS `.ambient` `AudioContext` isolation, foreground re-lock, frozen-clock watchdog & loudspeaker echo gate (`web/src/lib/audio.ts`, `web/src/lib/qwenConversation.ts`, `web/src/pages/Conversation.tsx`, `web/tests/ios-conversation-audio.spec.ts`)**:
  - `acquireIOSCaptureAudioSession()` now closes any open `.ambient` `iosAudioCtx` before switching `navigator.audioSession.type = 'play-and-record'` and invoking `activateVoiceAudioSession()`.
  - `onIOSGesture` skips creating `.ambient` `iosAudioCtx` on `[data-voice-capture-start]` buttons; `onIOSResumeSurface` calls `refreshIOSCaptureAudioSession()` whenever `iosCaptureSessionCount > 0`.
  - `qwenConversation.ts` raises Gemini client socket buffer threshold to `192,000` bytes, re-asserts `play-and-record` + silent unlock tick after `getUserMedia` resolves and at the start of every AI utterance, adds a `320ms` frozen-clock `suspend -> resume` watchdog on real iOS WebKit, and gates out iPhone loudspeaker bleed (`650ms` initial AEC convergence window + RMS `< 0.16` echo gate during AI playback + `240ms` acoustic tail, opening barge-in after `3` consecutive `>= 0.16` RMS frames and passing 100% raw mic audio once playback ends).

## Guarded Web + Backend deployment

`deploy/release_v0282.py` deployed the 2-file backend patch (`app/config.py`, `app/utils/gemini_relay.py`) alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261207-161600`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261207-124245` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261207-124245`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261207-161600` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261207-161600`
- Candidate image: `sha256:6df9d9c980183db47612284e27b574f72e1c8017a9dc550d028282eec7f4d2af` (`easyspeak-api:achievements-20261207-161600`)
- Previous/rollback image: `sha256:b697fe7e5a46bb845a113b86418f024c9ec359af311ab055223027e2eee012b5` (`easyspeak-api:rollback-20261207-161600`)
- Database backup: `database.dump`, `2241226` bytes, SHA-256 `60db2f032857b89676310f87729d386c922a46792cf6867a3e379dce5f04046f`
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Signed Android APK, iOS Sync & Staged Mobile OTA Draft (`v0.28.2`)

- **Android APK (live via `easyspeak-latest.apk` symlink & `app.mobile_release.android`)**:
  - Latest alias URL: `https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk` (`-> EasySpeak-v0.28.2-release.apk`)
  - Versioned URL: `https://easyspeak.amazingzz.xyz/downloads/EasySpeak-v0.28.2-release.apk`
  - Package: `xyz.amazingzz.easyspeak`, `versionName = "0.28.2"`, `versionCode = 8`
  - Size: `8425744` bytes
  - APK SHA-256: `e9eed5de7e4a59aad49b8d6acdd25b25c620eeb470a3f6d459ea4b8fa8e784c1`
  - Signer #1 DN: `CN=EasySpeak, OU=Mobile, O=EasySpeak, L=Shanghai, ST=Shanghai, C=CN` (cert SHA-256 `fb42b5c70db70e21cda2bf86111d68b09f14caac5d0e78de8f10529c564f1e29`, APK Signature Scheme v2 verified)
  - Bundled plugins verified in `assets/capacitor.plugins.json`: `@capacitor/app`, `@capacitor/local-notifications`, `@capacitor/preferences`, `@capacitor/splash-screen`, `@capgo/capacitor-updater`.
- **iOS Xcode project synced (`ios/App/App.xcodeproj/project.pbxproj`, `ios/App/CapApp-SPM/Package.swift`)**:
  - `MARKETING_VERSION = 0.28.2`, `CURRENT_PROJECT_VERSION = 8`, synced via `npm run sync` ready for Xcode `Product > Archive` -> TestFlight.
- **Staged Mobile OTA Draft (`pending_ota` only, live `ota` preserved at `0.28.1`)**:
  - Bundle URL: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.2.zip`
  - Size: `3738416` bytes
  - SHA-256: `b0b71779f3235f8a022c78ac79558a63ec292757f856605c0a1c9ffdb6f28fe3`
  - Gate: `min_native_version = "0.26.1"`, `min_native_build = 4`, `mandatory = false`, `published_at = null`
  - Restored local `web/dist` to Web/PWA build via `cd web && npm run build`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `ad58a906b6910c8b3061b2731fcb7c8748639bfbf55b91344769ac5332facb5f`
- Web archive (`web.tar.gz`) SHA-256: `65f8383022eb12cf512ee799a7da509a83990edf93e3b20b8cd0233cdc523dc6`
- Release `manifest.json` SHA-256: `a391ed971c030db4ad01d79d584c13731c2482ee2941edbe6967cc09cabafbb6`
- Public `index.html` (`3036` bytes) SHA-256: `ac421f0b5f4c833d9244050fd410cf48abaa48aff8945a0bd146b261e88de90b`
- Public `sw.js` (`13248` bytes) SHA-256: `5188c7f62a3a6d2be3b21ef6c2a5f49e8d310fc81fe4ac54ef4849cb058f8c98`

## Verification

- Backend pytest (`test_gemini_live.py`, `test_qwen_realtime.py`, `test_conversation.py`, `test_conversation_scenario.py`, `test_checkin.py`, `test_reminder_plan.py`, `test_app_release.py`): **90 passed** (`20.85s`).
- Local & server isolated `--network none` smoke (`release_v0282_smoke.py`): passed (`{"status": "ok", "version": "0.28.2", "health": {"status": "ok", "version": "0.28.2"}, "gemini_burst_38400b_verified": true, "gemini_low_sensitivity_vad_verified": true}`).
- Web lint (`cd web && npm run lint`) & Web/Mobile builds (`npm run build`, `npm run build:mobile`): 0 errors (2 pre-existing warnings in `Admin.tsx`).
- Playwright E2E regression suite (`changelog.spec.ts`, `ios-conversation-audio.spec.ts`, `gemini-conversation.spec.ts`, `qwen-conversation.spec.ts`, `conversation-topic.spec.ts`, `conversation.spec.ts`): **119 passed** (`1.2m`).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.2"}`
  - `GET /` and `GET /sw.js` -> `200`, SHA-256 matched `manifest.json`
  - Live `easyspeak-api-1` container -> Google `BidiGenerateContent` (`models/gemini-4-live`) via `http://host.docker.internal:7890` (`LA-FALLBACK -> Jack`) with `realtimeInputConfig.automaticActivityDetection` returned `{"setupComplete": {}}`
  - `GET /api/v1/app/update-check?platform=android&native_version=0.28.2&native_build=8` -> `200 {"action": "none"}`
  - `GET /api/v1/app/update-check?platform=android&native_version=0.28.1&native_build=7&bundle_version=0.28.1` -> `200 {"action": "native_update", ... "latest_version": "0.28.2", "latest_build": 8}`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.1"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261207-161600
umask 022
python3 release_v0282.py rollback \
  --release 20261207-161600 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
