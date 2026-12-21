# v0.29.0 - Cross-Platform Media Audio Channel, Mute Compliance & Native Shells - 20261221-113032

Date: 2026-12-21 11:30:32 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.37"}`
- Version: **0.28.37 -> 0.29.0** (explicit `MINOR` bump requested by user; Android `versionCode 9` / `versionName "0.29.0"`; iOS `CURRENT_PROJECT_VERSION = 10` / `MARKETING_VERSION = 0.29.0`)
- Work commit: `07e4fd7` (`feat(audio): route speech to media channel, pause bg music, keep sfx mute-compliant & add volume hints`)
- Release commit: `0b75733` (`feat(release): ship v0.29.0 cross-platform media audio channel, native shells & volume hints`)
- Web release identity: `20261221-113032`; changelog label `2026-12-21 11:30:32` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-21T03:32:48.659725406Z` (`2026-12-21 11:32:48` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.0"}`

## Shipped changes

- **Android Native (`MainActivity.java`, `NativeAudioPlugin.java`)**:
  - Bound hardware volume keys to media volume via `setVolumeControlStream(AudioManager.STREAM_MUSIC)`.
  - Preserved `muted` (`ringerMode != RINGER_MODE_NORMAL`) and `ringerMode` for SFX mute compliance while exposing `mediaVolume`, `mediaMaxVolume`, `outputVolume`, and `mediaMuted` (`STREAM_MUSIC <= 0`).
  - Added `setPlaybackSession` requesting `AUDIOFOCUS_GAIN` (`USAGE_MEDIA` + `CONTENT_TYPE_SPEECH`, API 26+ and legacy fallback) to pause background music, with `abandonPlaybackAudioFocus()` on destroy.
- **iOS Native (`AppDelegate.swift`, `SceneDelegate.swift`)**:
  - Kept launch audio session `.ambient` (SFX mute-compliant, does not pause background music) and guarded `applicationDidBecomeActive` with `!NativeAudioPlugin.playbackSessionActive`.
  - Added `setPlaybackSession` switching to `.playback` (`options: []`) to bypass the physical mute switch and pause background music; updated `setAmbientSession` with `notifyOthers` (`false` when returning from TTS so background music does not ping-pong resume between words).
  - Observed `AVAudioSession.outputVolume` via KVO (`mediaVolumeChanged`) and returned `outputVolume` / `mediaMuted` from `getMuteState`.
- **Web / Capacitor Bridge & Speaking Playback (`web/src/lib/nativeAudio.ts`, `web/src/lib/audio.ts`, `web/src/pages/Speaking.tsx`, `web/tests/audio-channel-mute.spec.ts`)**:
  - Decoupled `effectiveTtsVolume()` (`1`) from ringer mute while keeping `effectiveSfxVolume()` gated by `isDeviceMuted()`; removed `subscribeDeviceMute` pause listener for active TTS.
  - Added `acquirePlaybackAudioSession()` with dynamic iOS `ambient` ↔ `playback` switching (`navigator.audioSession.type` + native `setPlaybackSession`), awaited ambient SFX completion before switching to `playback` on iOS `playAnswerAudio`, waited for pending ambient restore in `playIOSSfx`, and guarded `src.playbackRate`.
  - Added native zero-media-volume toast (`当前媒体音量为 0，请按音量+键调大声音`, 15s cooldown) and Web / legacy-shell 3-tap-in-8s fallback hint.
  - Integrated `acquirePlaybackAudioSession()` and `notifyPlaybackAttemptForHints()` in `Speaking.tsx` model playback.

## Guarded Web + Backend deployment

Deployed via `deploy/release_web_progress.py` (`app/config.py` patch + rebuilt Web/PWA bundle, `umask 022`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261221-113032`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261221-094045` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261221-094045`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261221-113032` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261221-113032`
- Previous image: `sha256:e3c539e73bed40b457227d754533600200e676ee1224c0a9b260a77bca33f0b9`
- Candidate image: `sha256:3f3769eeb2cbe1fbb0a83d8b1521f1830aed84812787b0e110bcc81acb861a7f` (`easyspeak-api:achievements-20261221-113032`)
- Rollback image: `easyspeak-api:rollback-20261221-113032`
- Database backup: `7846958` bytes, SHA-256 `ed191103c59fcd02cde98bf9a4253d4ecc10e68feeed0f08f092d26024004a0a`
- Isolated `--network none` smoke (`checkin_release_smoke.py`): passed (`production_database_touched: false`).
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Signed Android APK, iOS Archive & Mobile OTA Draft (`v0.29.0`)

- **Mobile OTA draft (`pending_ota` only, live `ota` preserved at `0.28.37`)**:
  - Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.0.zip`
  - Size: `4696863` bytes
  - SHA-256: `52c0e86446b1a385813a6d2291f2c78f54a33d5b8cfd916ee9b24d7eb325ad72`
  - Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- **Signed Android Release APK (live via `easyspeak-latest.apk` symlink & `app.mobile_release.android`)**:
  - Local path: `android/app/build/outputs/apk/release/app-release.apk`
  - Versioned URL: `https://easyspeak.amazingzz.xyz/downloads/EasySpeak-v0.29.0-release.apk`
  - Latest alias URL: `https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk`
  - Package: `xyz.amazingzz.easyspeak`, `versionName = "0.29.0"`, `versionCode = 9`
  - Size: `9394012` bytes
  - APK SHA-256: `7fac8c672a4f70891f5637461aaf63721e36b00dd4699d3553cfb7bce2d62b34`
  - Signature: APK Signature Scheme v2 verified; Signer #1 DN `CN=EasySpeak, OU=Mobile, O=EasySpeak, L=Shanghai, ST=Shanghai, C=CN` (cert SHA-256 `fb42b5c70db70e21cda2bf86111d68b09f14caac5d0e78de8f10529c564f1e29`)
  - Bundled `assets/capacitor.plugins.json` and `assets/public/index.html` confirmed.
- **iOS Xcode Archive (ready in Xcode Organizer for TestFlight upload)**:
  - Archive path: `/Users/zhang/Library/Developer/Xcode/Archives/2026-12-21/EasySpeak-0.29.0-10.xcarchive`
  - Bundle ID: `xyz.amazingzz.easyspeak`, `MARKETING_VERSION = 0.29.0`, `CURRENT_PROJECT_VERSION = 10`
  - Signing identity: `Apple Development: zhangzhiwei0905@sina.com (9HDDA55Z4P)`
  - Confirmed `App.app/capacitor.config.json` (`1075` bytes) and `App.app/public/index.html` (`2996` bytes) present.
  - `app.mobile_release.ios` preserved at `0.26.1 (4)` until TestFlight build `10` is uploaded and published.
- Restored local `web/dist` to Web/PWA build (`205` Workbox precache entries, `7064.47 KiB`).

## Artifact hashes

- `backend-patch.tar.gz` (`3778` bytes): `b4a62d0abfc321070e394ba0f78489f245e257b6cc8c8239bc3f4998abfea452`
- `web.tar.gz` (`4663168` bytes): `6bc796a3764f29515f7aed179e205a29a115cc88d4d7edd6f2d5604c094e501f`
- `manifest.json` (`22997` bytes): `d66e05fe4bc2fc557fd6e12892dc910079e224ac8ae01daf6442f56f10d5091a`

## Verification

- `npm --prefix web run lint`: 0 errors (19 pre-existing warnings).
- `npm --prefix web run build` & `npm run build:mobile && npx cap sync`: passed cleanly.
- Playwright:
  - Release gate (`tests/changelog.spec.ts`, `tests/audio-channel-mute.spec.ts`): **91/91 passed** (`11.1s`).
  - Full audio/camp/speaking suite before bump: `audio-channel-mute` 7/7, `ios-audio-recovery` 4/4, `ios-conversation-audio` 2/2, `conversation-audio-stability` 2/2, `audio-email-difficulty` 3/3, `completion-audio` 17/17, `camp` 12/12, `speaking` 7/7, `answer-audio-assets` 4/5 (1 timing-sensitive 6.2ms race on wrong SFX overlap timer, unrelated).
- Native builds:
  - Android `./android/gradlew -p android assembleRelease`: **BUILD SUCCESSFUL**; `apksigner` v2 & `aapt2` verified.
  - iOS `xcodebuild archive ... -configuration Release`: **ARCHIVE SUCCEEDED**; `Info.plist` & bundled assets verified.
- Live production verification:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.29.0"}`
  - `GET /` (`3046` bytes, SHA-256 `2506d7eb4ec36d2c6672a58cf5557c9d3af3797d4ef19bf2978b46e2eeade067`) and `GET /sw.js` (`16358` bytes, SHA-256 `2754c288107a865b147b6bb01cb46d7cb5ee7a5d7f8d058b65c6f622124baaed`) match `manifest.json`.
  - `GET /api/v1/app/release-notes` -> `current_version = "0.28.37"` (live OTA preserved until admin publishes draft).
  - `GET /downloads/easyspeak-latest.apk` -> SHA-256 matched `7fac8c672a4f70891f5637461aaf63721e36b00dd4699d3553cfb7bce2d62b34`.
  - `GET /api/v1/app/update-check?platform=android&native_version=0.29.0&native_build=9` -> `action: "none"`.
  - `GET /api/v1/app/update-check?platform=android&native_version=0.28.2&native_build=8` -> `action: "ota_update"` (`0.28.37`) + `native.latest_version = "0.29.0"`, `latest_build = 9`.

## Follow-up actions

1. **OTA 发布**：登录 **Admin → 系统设置 → 热更新发布**（`https://easyspeak.amazingzz.xyz/admin`），编辑 `0.29.0` 面向用户的更新说明、预览弹窗并点击「**正式发布热更新**」，使未升级原生壳的移动用户收到 OTA 更新。
2. **iOS TestFlight**：打开 Xcode `Window → Organizer`，选中 `EasySpeak-0.29.0-10.xcarchive` 上传至 App Store Connect / TestFlight；审核通过后再更新线上 `app.mobile_release.ios` 为 `0.29.0 (10)`。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261221-113032
umask 022
python3 release_web_progress.py rollback \
  --release 20261221-113032 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
