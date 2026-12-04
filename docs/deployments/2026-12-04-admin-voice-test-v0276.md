# v0.27.6 - Admin isolated voice test sandbox and editable Gemini Live system prompt - 20261204-170113

Date: 2026-12-04 17:01:13 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.5"}`.
- Version: **0.27.5 -> 0.27.6** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: add Admin-only isolated voice test sandbox across all ready conversation providers with zero impact on online users, quotas, or conversation records, plus editable/draft-testable Gemini Live system prompt).
- Work commit: `dfe352a`.
- Release metadata commit: `4253c01`.
- Web release identity: `20261204-170113`; changelog label `2026-12-04 17:01:13` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-04 17:06:17` Asia/Shanghai (`2026-12-04T09:06:17.35640313Z`).
- Public health after activation: `{"status":"ok","version":"0.27.6"}`.

## Shipped changes

- **Backend Admin test sandbox & Gemini system prompt persistence (`backend/app/routers/admin.py`, `backend/app/utils/admin_voice_test.py`, `backend/app/utils/conversation_provider.py`, `backend/app/utils/gemini_relay.py`, `backend/app/utils/qwen_relay.py`)**:
  - Added in-memory Admin test ticket store (`admin_voice_test.py`, SHA-256 hashed 256-bit single-use tickets with 30s TTL, 180s test session limit) and Fish upstream admin session tracking so test calls never touch `ConversationSession`, `UserQuota`, or transcript tables.
  - Extended `relay_socket`, `run_relay`, and `run_gemini_relay` to accept `admin_test=...` sessions while retaining `request_stop` and graceful shutdown registration.
  - Added `GET /api/v1/admin/conversation/config` additive fields (`gemini_system_prompt`, `gemini_system_prompt_default`, `gemini_system_prompt_is_custom`), `PUT /api/v1/admin/conversation/gemini-prompt` (save custom prompt up to 8000 chars or reset via `null`/empty), `POST /api/v1/admin/conversation/test-sessions` (supports `elevenlabs`, `fish_audio`, `qwen`, `gemini`, optional draft `system_prompt`, `no-store`, rate-limited 20/min), and `POST /api/v1/admin/conversation/test-sessions/{session_id}/end`.
- **Frontend Admin Voice Test Studio & prompt editor (`web/src/components/AdminVoiceTestStudio.tsx`, `web/src/components/ConversationSettingsPanel.tsx`, `web/src/styles/admin.css`, `web/src/types/api.ts`)**:
  - Added lazy-loaded `<AdminVoiceTestStudio />` (`6.34 kB` split chunk) in `/admin` -> 「语音对话」 wrapping `<ConversationProvider>` with 3-minute countdown, mute toggle, live transcript preview, auto-cleanup on unmount/`pagehide`/provider-switch, and zero interference with global learner provider selection.
  - Added 「Gemini Live 系统提示词」 panel supporting view, edit, draft-prompt live test before saving, save, and one-click reset to default.

## Guarded Web + Backend deployment

`deploy/release_admin_voice_test_v0276.py` deployed the 6-file backend patch (`app/config.py`, `app/routers/admin.py`, `app/utils/admin_voice_test.py`, `app/utils/conversation_provider.py`, `app/utils/gemini_relay.py`, `app/utils/qwen_relay.py`) alongside the rebuilt Web/PWA bundle. Live `backend/.env` required no edits; active DB provider policy was preserved as `elevenlabs`.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261204-170113`
- Release state: `releases/achievement-20261204-170113/state.json`
- Previous backend/Web: `backend-20261204-161210` / `web-20261204-161210`
- Current backend/Web: `backend-20261204-170113` / `web-20261204-170113`
- Candidate image: `sha256:8d9c15f67dd046204a48309ed91881ac41e1cc61f22494f305eed711b9ad82f1` (`easyspeak-api:achievements-20261204-170113`)
- Previous/rollback image: `sha256:6b78e93ae95dfbaed30e98449e712fb08ef0195784e9c9f7dd72d630c0dc78d1` (`easyspeak-api:rollback-20261204-170113`)
- Database backup: `database.dump`, `1338228` bytes, SHA-256 `c766e59e5cde3c57ca06fa500c15828884fd92bc4e8350c4a76faaf5d719b2b6`.
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` immediately after `activate-web`.

## Self-hosted Mobile OTA (`v0.27.6`)

- Built via `npm run build:mobile` (`163` files, `sw.js` omitted as expected) and published to self-hosted downloads:
  - Bundle URL: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.6.zip`
  - Bundle size: `3702781` bytes
  - Bundle SHA-256: `a13239146ae9cc636761c5b958ebea32c5044dded00f2c974386dadf64c03094`
  - Gate: `min_native_version = 0.26.1`, `min_native_build = 4`, `mandatory = false`
  - Published timestamp: `2026-12-04T09:17:48.924341+00:00` (existing `ios` TestFlight metadata preserved)

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `23217b4f9f97581933a938a71fa883562a8640d8f2b4301f1503e942b82f0c2c`
- Web archive (`web.tar.gz`) SHA-256: `358a6d9cc27c4c508acf2818fc0b8c7ffb823d9881799f76cea4c85a0cad1339`
- Release `manifest.json` SHA-256: `c03b71bb2f5ce1572d179211ecaa911f95d4279af6225d5898235b0364b7f668`
- Public `index.html` SHA-256: `d43287c8359f3f8198fc5858fa0e8e47f509454972080567946745bb94b721aa`
- Public `sw.js` SHA-256: `93aba43304f5feb9b9027e349267e8f31768eaf0d627e98ed21f017fcfa0cad4`
- Public main JS (`assets/index-Bh95joZR.js`) SHA-256: `0350bdf3b50aea641195e3eae38f1677e2b49373adb8d7a90ebb9f1f0b3e00d5`
- Public main CSS (`assets/index-Cl90QuAL.css`) SHA-256: `8443578c905d0985d64e6d3b16e145adea0c79000b1fd665e9eae634d7af34b1`

## Verification

- Backend unit tests (`test_admin_voice_test.py`, `test_gemini_live.py`, `test_qwen_realtime.py`, `test_fish_audio.py`, `test_conversation.py`, `test_quota.py`): 111/111 passed.
- Web lint (`cd web && npm run lint`): 0 errors (2 pre-existing warnings in `Admin.tsx`).
- Web build (`cd web && npm run build`): clean Vite production build (`AdminVoiceTestStudio` code-split into `6.34 kB` chunk; `dist/sw.js` places `/api/v1/conversation/` `NetworkOnly` before `NetworkFirst`).
- Playwright suites (`tests/changelog.spec.ts`, `tests/gemini-conversation.spec.ts`, `tests/admin.spec.ts`): 48/48 passed prior to packing.
- Local & server isolated `--network none` smoke (`admin_voice_test_v0276_release_smoke.py`): passed (`{"status": "ok", "version": "0.27.6", "health": {"status": "ok", "version": "0.27.6"}, "admin_voice_test": true}`).
- Staged Web release permission audit (`find ... ! -perm -0001` / `! -perm -0004`): clean empty output.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.6"}`.
  - Public `/`, `/sw.js`, and all 20 referenced JS/CSS assets matched `manifest.json` SHA-256 byte-for-byte.
  - Inside `easyspeak-api-1`: `provider_config(db)` reports all 4 providers ready (`elevenlabs`, `qwen`, `fish_audio`, `gemini` / `gemini-4-live`), `gemini_system_prompt_is_custom: false` (`len = 945`), and active `provider` preserved as `"elevenlabs"`.
  - Live `POST /api/v1/admin/conversation/test-sessions` (`provider: "gemini"` with draft `system_prompt`) -> `200` (`gemini_relay`, `session_limit_seconds: 180`), `POST .../end` -> `200 {"ended": true, ...}`, with `ConversationSession` count unchanged (`85 -> 85`).
  - Verified `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.
  - Public OTA zip `GET https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.6.zip` -> `200`, `3702781` bytes matching SHA-256 `a13239146ae9cc636761c5b958ebea32c5044dded00f2c974386dadf64c03094`.
  - `GET /api/v1/app/update-check?platform=ios&native_version=0.26.1&native_build=5&bundle_version=0.27.4` -> `200` returning `action: "ota_update"` (`version: "0.27.6"`, SHA-256 matched).
  - `GET /api/v1/app/update-check?platform=android&native_version=0.26.1&native_build=4&bundle_version=0.27.4` -> `200` returning `action: "ota_update"` (`version: "0.27.6"`, SHA-256 matched).
  - `GET /api/v1/app/update-check?platform=ios&native_version=0.26.1&native_build=5&bundle_version=0.27.6` -> `200` returning `action: "none"`.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261204-170113
umask 022
python3 release_admin_voice_test_v0276.py rollback \
  --release 20261204-170113 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```

To roll back mobile OTA independently, `PUT /api/v1/admin/app-release` with `ota` pointing back to `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.4.zip` (SHA-256 `59aaa144b406aacf65376f1ed112dd0113742c09ab3923936d0c73933d11f82d`).
