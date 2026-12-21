# v0.29.1 - Gemini Live 1, Duplex Full-Duplex Relay, Per-User Routing & P0/P1 UX - 20261221-153238

Date: 2026-12-21 15:32:38 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.0"}`
- Version: **0.29.0 -> 0.29.1** (`PATCH` bump)
- Work commit: `6a84ca8` (`feat(voice,ux): upgrade to gemini-live-1, add gemini-live-duplex-1 relay & per-user routing, and ship P0/P1 UX`)
- Release commit: `9e46bd5` (`feat(release): ship v0.29.1 gemini live 1, duplex full-duplex & speaking/conversation UX`)
- Web release identity: `20261221-153238`; changelog label `2026-12-21 15:32:38` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-21T07:37:38.550855264Z` (`2026-12-21 15:37:38` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.1"}`

## Shipped changes

- **Gemini Live 1 & Gemini Live Duplex 1 (`backend/app/config.py`, `conversation_provider.py`, `gemini_duplex_relay.py`, `qwen_relay.py`, `conversation_sessions.py`, `admin_voice_test.py`, `conversation.py`, `admin.py`)**:
  - Upgraded default `GEMINI_LIVE_MODEL` from `gemini-4-live` to `gemini-live-1` (GA, `BidiGenerateContent`).
  - Added full-duplex provider `gemini_duplex` (`gemini-live-duplex-1`) over a dedicated Live Interactions API WebSocket relay (`wss://generativelanguage.googleapis.com/v1beta/interactions/live`), with `store: false`, 15s zero-PCM silence keepalive frames, 24kHz PCM chunk forwarding, rolling `output.transcript.*` streaming, safe ignoring of `step.*`, `interaction.complete` teardown, and quota settlement.
  - Added per-user voice provider override storage (`AppSetting` key `conversation.user_provider_overrides`, no schema migration), `resolve_user_provider` routing across `/providers`, `/scenarios`, and `/sessions`, plus admin lookup (`GET /api/v1/admin/conversation/user-lookup`) and override (`PUT /api/v1/admin/conversation/user-overrides`) APIs supporting 4-digit phone tails (e.g. `8678`).
- **Frontend & UX P0 + P1 (`AIStageProgress.tsx`, `CampAIProgress.tsx`, `Speaking.tsx`, `Conversation.tsx`, `ConversationRecapEntry.tsx`, `ConversationHintSheet.tsx`, `ConversationHistory.tsx`, `qwenConversation.ts`, `conversation.ts`, `conversationAudio.ts`, `ConversationSettingsPanel.tsx`, `AdminVoiceTestStudio.tsx`, `AdminAISettingsPanel.tsx`)**:
  - Extracted shared `AIStageProgress` (supporting `role="status" | "region"`) and reused it in `CampAIProgress`.
  - Speaking: enabled `instant: true, keepWarm: true` WeChat-style instant recording, added `data-voice-capture-start="true"`, in-recording cancel button, slow-permission hint, 4-stage attempt scoring progress, 3-stage sentence-10 summary & retry progress, and distinct TTS `合成中…` / `暂停` / `继续` playback controls.
  - Conversation: parallelized `getUserMedia` and `audioWorklet.addModule` with `POST /conversation/sessions`, added 3-step connecting progress card, replaced bare pending recap text with 3-stage `AIStageProgress`, added shimmer + elapsed feedback on hint cycling and AI translations, enforced `full_duplex` gate mode for `gemini_duplex`, and surfaced headset/barge-in guidance.
  - Admin: added 「按用户定向灰度覆盖」 management section in `ConversationSettingsPanel`, added `data-voice-capture-start="true"` and `gemini_duplex` prompt support in `AdminVoiceTestStudio`, and added elapsed timers on AI test buttons.

## Production `.env` audit & updates

- Audited `apps/easyspeak/backend/.env` (symlinked into versioned release directory, `chmod 0600`).
- Local `backend/.env` is dev-only (contains Fish/ElevenLabs keys, no Gemini keys).
- Previous live production `.env` (`releases/backend-20261221-113032/.env`, preserved untouched for rollback) had `GEMINI_LIVE_MODEL=gemini-4-live`, `GEMINI_API_KEY` set (`len=53`), `GEMINI_PROXY=http://host.docker.internal:7890`, `GEMINI_LIVE_VOICE=Aoede`, `GEMINI_LIVE_API_VERSION=v1beta`, `GEMINI_LIVE_THINKING_LEVEL=minimal`.
- Staged production `.env` (`releases/backend-20261221-153238/.env`, mode `0600`) updated to:
  - `APP_VERSION=0.29.1`
  - `GEMINI_LIVE_MODEL=gemini-live-1` (updated from `gemini-4-live`)
  - `GEMINI_DUPLEX_MODEL=gemini-live-duplex-1` (added)
  - `GEMINI_DUPLEX_VOICE=Fola` (added)
  - `GEMINI_DUPLEX_LANGUAGE=en-US` (added)
  - `GEMINI_DUPLEX_API_VERSION=v1beta` (added)
  - `GEMINI_DUPLEX_THINKING_LEVEL=minimal` (added)

## Guarded Web + Backend deployment

Deployed via `deploy/release_gemini_duplex_ux_v0291.py` (`umask 022`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261221-153238`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261221-113032` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261221-113032`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261221-153238` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261221-153238`
- Previous image: `sha256:3f3769eeb2cbe1fbb0a83d8b1521f1830aed84812787b0e110bcc81acb861a7f`
- Candidate image: `sha256:1feb86d821a65fadb1f47693530e5a83a33e20c61e45e3bbc222f0f9138568e4` (`easyspeak-api:achievements-20261221-153238`)
- Rollback image: `easyspeak-api:rollback-20261221-153238`
- Database backup: `7898861` bytes, SHA-256 `c2855dcea746cd2f82ce514fe23ecfd2ef395cbb628eb611a0fbfdefe0224cbc`
- Isolated `--network none` smoke (`gemini_duplex_ux_v0291_release_smoke.py`): `SMOKE_OK v0.29.1` passed.
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.1.zip`
- Size: `4702415` bytes
- SHA-256: `048ff8e6a8c1ee9e3a7c107a6ba43361ec825f0f86f0183f441f276341a186b5`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live `ota` preserved at **`0.29.0`** (`GET /api/v1/app/release-notes` still returns `current_version = "0.29.0"`).
- Restored local `web/dist` to Web/PWA build (`206` precache entries, `7080.69 KiB`).

## Artifact hashes

- `backend-patch.tar.gz` (`76711` bytes): `f7747f63738e1a4a172529a0193c09e79084561dae92f6410d40ecd96c98e144`
- `web.tar.gz` (`4667881` bytes): `084df267b00ebefe00337a3a0c0b9413a14abaccabf28ed52e85a01bf3639842`
- `manifest.json` (`23838` bytes): `b7b1e374c4e3962301f701c68b06b76787d7a4aa874445200ef992ff805725d2`

## Verification

- Backend unit tests: `test_gemini_live.py`, `test_gemini_duplex_and_routing.py`, `test_admin_voice_test.py`, `test_conversation_scenario.py` (18/18 passed); `test_conversation.py`, `test_conversation_experience.py`, `test_speaking.py` (passed in full pre-bump run).
- Release gate: `npm --prefix web run build` passed (`387ms`), `changelog.spec.ts` **85/85 passed**, `test_gemini_duplex_and_routing.py` + `test_gemini_live.py` **8/8 passed**.
- Playwright: `conversation.spec.ts`, `gemini-conversation.spec.ts`, `conversation-experience-upgrade.spec.ts`, `camp.spec.ts` **54/54 passed**; `speaking.spec.ts` **7/7 passed**.
- Live production verification:
  - `GET /api/v1/health` -> `200 {"status": "ok", "version": "0.29.1"}`
  - `GET /` (`3046` bytes, SHA-256 `7f1b8b5f963fd943a39b1e4df05930c2618c10ca8c3cf57b9d15f2077b0510f6`) and `GET /sw.js` (`16415` bytes, SHA-256 `bcf945b3bdb241f2dbb0f47dae601c65985cfecdcee16bc8d97910f0fe798005`) matched `manifest.json`.
  - `GET /downloads/ota/easyspeak-ota-0.29.1.zip` -> `200`, SHA-256 matched `048ff8e6a8c1ee9e3a7c107a6ba43361ec825f0f86f0183f441f276341a186b5`.
  - `GET http://127.0.0.1:8000/api/v1/admin/conversation/config` -> `provider: "gemini"`, `providers.gemini = {"ready": true, "model": "gemini-live-1", "region": null}`, `providers.gemini_duplex = {"ready": true, "model": "gemini-live-duplex-1", "region": null}`.
  - `GET http://127.0.0.1:8000/api/v1/admin/conversation/user-lookup?q=8678` -> matched `sms:181****8678` (`override_provider: null`).

## Follow-up actions

1. **定向灰度配置（尾号 `8678`）**：登录 **Admin → 语音对话 → 按用户定向灰度覆盖**，搜索 **`8678`**，为 `sms:181****8678` 选择 **`Gemini Live Duplex 1（全双工）`** 并点击「**保存覆盖**」，即可仅对该体验号启用全双工实测（不影响其他线上用户）。
2. **OTA 发布**：登录 **Admin → 系统设置 → 热更新发布**，编辑 `0.29.1` 面向用户的更新说明、预览弹窗并点击「**正式发布热更新**」，再推送给移动端用户。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261221-153238
umask 022
python3 release_gemini_duplex_ux_v0291.py rollback \
  --release 20261221-153238 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
