# v0.27.9 - iOS Conversation Audio Fix & Publish-Gated Release Logs - 20261204-210054

Date: 2026-12-04 21:00:54 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.8"}`.
- Version: **0.27.8 -> 0.27.9** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: fix iOS WKWebView/Safari `navigator.audioSession.type = 'ambient'` causing `InvalidStateError` on `getUserMedia()`, add Capacitor origins to `CONVERSATION_ALLOWED_ORIGINS` + relay origin rejection logging, and gate Settings 「当前版本」 / Admin 「版本日志」 behind admin-published OTA releases).
- Work commit: `42d0ad8`.
- Release metadata commit: `b458665`.
- Web release identity: `20261204-210054`; changelog label `2026-12-04 21:00:54` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-04 21:08:02` Asia/Shanghai (`2026-12-04T13:08:02.082179994Z`).
- Public health after activation: `{"status":"ok","version":"0.27.9"}`.

## Shipped changes

- **iOS `audioSession` capture lock & voice clients (`web/src/lib/audio.ts`, `web/src/pages/Conversation.tsx`, `web/src/lib/qwenConversation.ts`, `web/src/lib/elevenLabsConversation.ts`, `web/src/lib/fishAudioConversation.ts`, `web/src/components/AdminVoiceTestStudio.tsx`, `web/src/hooks/useSpeakingRecorder.ts`)**:
  - Root cause verified in production `user_exception_logs` (IDs 347–355): on iOS 18.7 WKWebView, `audio.ts` switched `navigator.audioSession.type` to `'ambient'` on user interaction/resume, causing WebKit to reject `navigator.mediaDevices.getUserMedia()` with `InvalidStateError` for both ElevenLabs and Gemini Live sessions.
  - Added ref-counted `acquireIOSCaptureAudioSession()` which stops active SFX/TTS playback, switches `navigator.audioSession.type` synchronously to `'play-and-record'` inside the user gesture before opening capture/calls, prevents gesture/visibility listeners from reverting to `'ambient'` mid-call, and restores `'ambient'` + native `AVAudioSession` on release.
  - Bounded `AudioContext.resume()` waits in `QwenConversation.start()` and added `OverconstrainedError` fallback to `{ audio: true }`.
- **Relay origin allowlist & diagnostics (`backend/app/config.py`, `backend/app/utils/qwen_relay.py`, live `.env`)**:
  - Added Capacitor WebView origins (`capacitor://localhost`, `https://localhost`, `http://localhost`) to `CONVERSATION_ALLOWED_ORIGINS` on production and default settings, and added warning logs before closing with WebSocket code `1008` on origin/limit rejection.
- **Publish-gated version & changelog displays (`backend/app/schemas/app_release.py`, `backend/app/routers/app_release.py`, `web/src/lib/releaseNotes.ts`, `web/src/pages/Settings.tsx`, `web/src/components/ChangelogList.tsx`, `web/src/pages/Admin.tsx`, `web/src/styles/admin.css`)**:
  - Exposed `current_version` on `GET /api/v1/app/release-notes` pointing strictly to live published `cfg.ota.version` (never `pending_ota.version`).
  - Updated Settings 「当前版本」 and Admin 「版本日志」 to follow the last published OTA version while showing a 「前往热更新发布」 prompt whenever a newer pending/deployed version awaits admin publication.

## Guarded Web + Backend deployment

`deploy/release_v0279.py` deployed the 4-file backend patch (`app/config.py`, `app/routers/app_release.py`, `app/schemas/app_release.py`, `app/utils/qwen_relay.py`) alongside the rebuilt Web/PWA bundle. Live `backend/.env` updated `CONVERSATION_ALLOWED_ORIGINS` prior to `prepare`.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261204-210054`
- Release state: `releases/achievement-20261204-210054/state.json`
- Previous backend/Web: `backend-20261204-184919` / `web-20261204-184919`
- Current backend/Web: `backend-20261204-210054` / `web-20261204-210054`
- Candidate image: `sha256:888f0bf0e317c197b81380e5d26d432dedcc2d0705910ddf2f1164fd2eff76de` (`easyspeak-api:achievements-20261204-210054`)
- Previous/rollback image: `sha256:b62a419818953bc7a73aa00c38c9f488bb7590c5830bc8accb4b5447e1753162` (`easyspeak-api:rollback-20261204-210054`)
- Database backup: `database.dump`, `1461338` bytes, SHA-256 `c3fad38d0e4a316b8b11f03a4e416e8c805ab590ade3b441b7063be16082d4d2`.
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` immediately after `activate-web`.

## Staged Mobile OTA Draft (`pending_ota` for `v0.27.9`)

Built via `npm run build:mobile` (`160` files, `sw.js` omitted) and staged as `pending_ota` (invisible to end users until the administrator writes user-facing notes and clicks 「正式发布热更新」 in `/admin`):

- Bundle URL: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.9.zip`
- Bundle size: `3711221` bytes
- Bundle SHA-256: `49f30f6c95b4659d9d0f6ab51b06050645523ff10a7233ef26fe479075a33f14`
- Gate: `min_native_version = 0.26.1`, `min_native_build = 4`, `mandatory = false`
- Live active `ota` preserved at `v0.27.7` (`6e99349259caaab838fab4c1664a0b9c458dd2162717c93339c2598e66c28a67`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `bb4634182a457780c1e0653f6ccd4ea7333df83dd92b769fdf332f68c17174f4`
- Web archive (`web.tar.gz`) SHA-256: `e6b7d1d4c2e38abd454a8b3899c3873e267a652db082d9a7fa659d6e3cc8d93b`
- Release `manifest.json` SHA-256: `3d7d4aa6f8a796b42f5ebd6e91e0d715b4fdc728661e80e9ba9404c7e2c712f8`
- Public `index.html` SHA-256: `021a11cbc25001ee0583dd7da17ab30d2c11b2c6caefb440ca3dd26ad78ab3be`
- Public `sw.js` SHA-256: `91e8e8375fe75e959dfafdb1fb44e01d1797e02f6389f2b8e5822e78ed324b01`
- Public main JS (`assets/index-DqL7Cxjd.js`) SHA-256: `1d026f64c342184d0f21aa7d8d794bf537d4f66a8812e455d557cafa432825fa`
- Public main CSS (`assets/index-BtM-VH9Q.css`) SHA-256: `8dd3a81b58fab06dcb4220247853769df928b73f7ed2a0dda3ecb8090906d5be`

## Verification

- Backend unit tests (`test_app_release.py`, `test_gemini_live.py`, `test_qwen_realtime.py`, `test_admin_voice_test.py`): 67/67 passed.
- Web lint (`cd web && npm run lint`) & Web build (`cd web && npm run build`): passed cleanly.
- Playwright pre-release suites (`tests/changelog.spec.ts`, `tests/mobile-update-modal.spec.ts`, `tests/admin.spec.ts`, `tests/qwen-conversation.spec.ts`, `tests/ios-audio-recovery.spec.ts`, `tests/ios-conversation-audio.spec.ts`, `tests/speaking.spec.ts`): 93/93 passed.
- Local & server isolated `--network none` smoke (`release_v0279_smoke.py`): passed (`{"status": "ok", "version": "0.27.9", "health": {"status": "ok", "version": "0.27.9"}, "gated_release_flow": true}`).
- Staged Web release permission audit: clean empty output.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status": "ok", "version": "0.27.9"}`.
  - `GET /api/v1/app/release-notes` -> `200` (`Cache-Control: no-store`), `current_version: "0.27.7"`, returning only published `v0.27.7` (confirming `v0.27.9` stays hidden until Admin publication).
  - `GET /api/v1/app/update-check?platform=ios&native_version=0.26.1&native_build=5&bundle_version=0.27.7` -> `200`, `action: "none"`.
  - `GET /api/v1/app/update-check?platform=ios&native_version=0.26.1&native_build=5&bundle_version=0.27.6` -> `200`, returning live `v0.27.7`.
  - `GET /downloads/ota/easyspeak-ota-0.27.9.zip` -> `200`, `3711221` bytes matching SHA-256 `49f30f6c95b4659d9d0f6ab51b06050645523ff10a7233ef26fe479075a33f14`.
  - `GET /downloads/ota/easyspeak-ota-0.27.7.zip` -> `200`, `3709301` bytes matching SHA-256 `6e99349259caaab838fab4c1664a0b9c458dd2162717c93339c2598e66c28a67`.
  - Public `/`, `/sw.js`, and all 21 referenced assets matched `manifest.json` SHA-256 byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261204-210054
umask 022
python3 release_v0279.py rollback \
  --release 20261204-210054 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
