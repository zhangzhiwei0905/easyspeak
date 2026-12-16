# v0.28.22 - Conversation Experience Upgrade, Audio Stability, Hints, Translation, Wrap-Up, and Recap Cards - 20261216-184913

Date: 2026-12-16 18:49:13 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.21"}`
- Version: **0.28.21 -> 0.28.22** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `ba4b2c8` (`ba4b2c874c87545b94e04dea08199a7017e80423`)
- Web release identity: `20261216-184913`; changelog label `2026-12-16 18:49:13` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-16T10:57:55.140456467Z` (`2026-12-16 18:57:55` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.22"}`

## Shipped changes

- **Audio route, speakerphone echo gate, explicit interrupt & 4KB metadata diagnostics (`web/src/lib/conversationAudio.ts`, `web/src/lib/{audio,nativeAudio,conversation,qwenConversation,fishAudioConversation,elevenLabsConversation}.ts`, `backend/app/utils/{qwen_relay,gemini_relay}.py`, `backend/app/routers/conversation.py`, iOS `SceneDelegate.swift`, Android `NativeAudioPlugin.java`)**:
  - Classified output routes (`echo_safe` for speaker/unknown, `full_duplex` for wired headset/bluetooth HFP), gated capture during AI speech plus a 250ms echo tail, added explicit `{type: "interrupt"}` handling on Qwen/Gemini relays and Fish `interrupt()`, made iOS `AVAudioSession` voice configuration idempotent without per-utterance churn, and added allowlisted 4KB metadata-only diagnostics (`POST /api/v1/conversation/sessions/{id}/audio-diagnostics`).
- **Conversation preferences, frozen policy snapshot & unified final message envelope (`backend/app/models/{conversation_experience,quota}.py`, `backend/app/utils/{conversation_policy,conversation_provider,conversation_scenario,fish_audio,conversation_sessions}.py`, `web/src/lib/conversationPreferences.ts`, `web/src/pages/{Settings,Conversation}.tsx`)**:
  - Added `GET/PUT /api/v1/conversation/preferences` (`correction_mode: 'immersive' | 'coach'`, `show_translation_toggle`, `translation_enabled`), froze session `policy_snapshot_json` across Qwen, Gemini, Fish Audio, and ElevenLabs, removed conflicting hardcoded correction prompts, and synchronized pre-call/Settings mode UI.
- **Click-to-view English hints & on-demand AI translation (`backend/app/utils/{conversation_hints,conversation_translations}.py`, `web/src/lib/{conversationHints,conversationTranslations}.ts`, `web/src/components/ConversationHintSheet.{tsx,css}`, `web/src/pages/{Conversation,ConversationHistory}.tsx`)**:
  - Added `<100ms` instant hint sheet opening with 200ms debounced prefetch, 6-anchor LRU, and hint cycling (`"换一个"`) without polluting live transcripts or upstream voice context, plus top-right `AI 译文` toggle for finalized AI turns in both live calls and history detail with DB-backed batch translation caching (`POST /api/v1/conversation/sessions/{id}/translations`).
- **No-countdown natural wrap-up & async recap worker (`backend/app/utils/{conversation_wrap,conversation_recap,conversation_transcripts}.py`, `backend/app/main.py`)**:
  - Removed the visible call countdown timer while retaining internal `min(600, balance)` caps, added `/connected` and `/wrap-cue` (`60s/30s/15s` lead) with `[[EASYESPEAK_WRAP_CUE]]` filtering, non-blocking hangup settlement, background `recap_loop` worker with shutdown drain, deterministic variant classification (`full | coach | light | open_mic`), strict `_locate_user_span` quote verification, Asia/Shanghai dates, retry, and delete cascade.
- **01 Brand Bubble `1080×1350` recap card & album save bridge (`web/src/lib/recapCard/{model,text,layout,draw}.ts`, `web/src/lib/{conversationRecap,nativeMedia}.ts`, `web/src/components/{ConversationRecapEntry,RecapCardDialog}.{tsx,css}`, iOS `NativeMediaPlugin.swift`, Android `NativeMediaPlugin.java`)**:
  - Built single-source `1080×1350` Canvas 4-variant recap cards, post-call and history detail entry points, Web Share / `<a download>` fallbacks, and native Capacitor iOS Photos `.addOnly` / Android `MediaStore` `Pictures/EasySpeak` & FileProvider plugins.
- **Release metadata & guarded deploy tooling (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `deploy/release_v02822.py`, `deploy/release_v02822_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.22`, updated `APP_CHANGELOG` and `changelog.spec.ts`, and added the 20-file guarded release script and `--network none` offline SQLite smoke check.

## Guarded Web + Backend deployment

`deploy/release_v02822.py` deployed the 20-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving server `.env`, database data, and unrelated local files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261216-184913`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261216-111552` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261216-115257`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261216-184913` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261216-184913`
- Candidate image: `sha256:70da6467338c141431021602609d53519446ffd606f8eacadc2d526d550369b9` (`easyspeak-api:achievements-20261216-184913`)
- Rollback image: `sha256:bc3f49a6cdc32d043524b38b580e7f5f3f41e120bb4b481cc1a4f4e2ff4dde3e` (`easyspeak-api:rollback-20261216-184913`)
- Database backup: `5466915` bytes, SHA-256 `84a9877f0199235e15fb59dbd4de867115e2da2d2911bd16806b9ab1c183bda1`
- Verified live PostgreSQL additive schema: tables `conversation_recaps`, `conversation_translations`, `user_conversation_preferences` and `conversation_sessions` columns `audio_diagnostics_json`, `policy_snapshot_json`, `prompt_hash`, `prompt_version`, `transcript_revision`, `voice_connected_at`, `wrap_cue_sent_at` present.
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.21` until the administrator fills user-facing release notes and publishes in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.22.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.22.zip` (`chmod 644`)
- Size: `4625741` bytes
- SHA-256: `b805e2045e32e25098718775f445a47a687760f11ba50da328659fae46346282`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.21` (`pending_ota.version = "0.28.22"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`187` precache entries, `6827.75 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `71266` bytes) SHA-256: `e9724bf379562d4e70a2e7012477a2d9aa73f5ef76858f883a81febd59048f1a`
- Web archive (`web.tar.gz`, `4600575` bytes) SHA-256: `8b74f17e5abc9be62a84418e7c105026002d3511cc9a8cbf3d2e9bdd289ee2fb`
- Release `manifest.json` (`23099` bytes) SHA-256: `0f602695be77829c4a9f91213d5965b0d4db2524aa1a5fa1ac65b2f8d91bea64`
- Public `index.html` (`3052` bytes) SHA-256: `5830da3f05b1daf95906bdcedac04682302ddd94c9365afa61b951c1f4b27fea`
- Public `sw.js` (`15429` bytes) SHA-256: `f310a3e986e0bef47478ab77be6747683405008b0e871a11dc53a9423f456815`

## Verification

- Backend conversation suite (`test_conversation`, `test_conversation_scenario`, `test_quota`, `test_qwen_realtime`, `test_gemini_live`, `test_fish_audio`, `test_conversation_experience`): **122 passed**.
- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02822_smoke.py`): passed (`{"status": "ok", "version": "0.28.22", "health": {"status": "ok", "version": "0.28.22"}, "production_database_touched": false}`).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): passed (`0` errors; `187` Workbox precache entries, `6827.75 KiB`).
- Playwright E2E: **86 conversation tests** across 9 specs (`conversation.spec.ts`, `conversation-topic.spec.ts`, `qwen-conversation.spec.ts`, `gemini-conversation.spec.ts`, `fish-audio-conversation.spec.ts`, `ios-conversation-audio.spec.ts`, `ios-audio-recovery.spec.ts`, `conversation-audio-stability.spec.ts`, `conversation-experience-upgrade.spec.ts`) + **68 tests** in `tests/changelog.spec.ts` passed.
- iOS Simulator Debug native build (`xcodebuild -project ios/App/App.xcodeproj -scheme App -sdk iphonesimulator -configuration Debug build CODE_SIGNING_ALLOWED=NO`): **`BUILD SUCCEEDED`**.
- Pending physical-device & local JDK checks (not mocked as passed): local JDK installation + `cd android && ./gradlew assembleDebug`, physical iPhone/Android speakerphone/Bluetooth audio matrix (`12-16-conversation-audio-stability`), and physical native Photos `.addOnly` / `MediaStore` permission & album verification (`12-16-conversation-recap-card-album`).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.22"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`15429` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /downloads/ota/easyspeak-ota-0.28.22.zip` -> `200`, `4625741` bytes, SHA-256 `b805e2045e32e25098718775f445a47a687760f11ba50da328659fae46346282` matched `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.21"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

1. Verify Web behavior on `https://easyspeak.amazingzz.xyz` (`/settings`, `/conversation`, `/conversation/history`).
2. When ready to roll out to mobile users, open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), enter user-facing release notes for `0.28.22`, preview the update dialog, and click **正式发布热更新**.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261216-184913
umask 022
python3 release_v02822.py rollback \
  --release 20261216-184913 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
