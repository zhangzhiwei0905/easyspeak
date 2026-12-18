# v0.28.34 - Gemini & OpenAI Dual Image Generation + JSON Mode Hardening - 20261218-104454

Date: 2026-12-18 10:44:54 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.33"}`
- Version: **0.28.33 -> 0.28.34** (`PATCH +1`)
- Work commit: `029e48c` (`fix(ai): support Gemini native & OpenAI image gen and harden JSON mode`)
- Release commit: `7443e14` (`feat(release): ship v0.28.34 Gemini/OpenAI image generation & JSON stability`)
- Web release identity: `20261218-104454`; changelog label `2026-12-18 10:44:54` Asia/Shanghai
- Public health after activation: `{"status":"ok","version":"0.28.34"}`

## Shipped changes

- **Dual-protocol image generation (`backend/app/utils/image_gen.py`, `app/utils/provider.py`, `app/schemas/admin.py`, `app/routers/admin.py`)**:
  - Added `protocol` tracking on `ImageProviderConfig`, `AIImageConfigOut`, and `resolve_image_provider`, supporting explicit Gemini providers and inherited default Gemini credentials without breaking OpenAI-compatible (`/images/generations`) or DashScope native providers.
  - Implemented `_generate_gemini`: calls `x-goog-api-key` + `models/{model}:generateContent` (`responseModalities: ["TEXT", "IMAGE"]`, aspectRatio/imageSize mapping, skipping `thought: true` image parts) for `gemini-nano-banana-3` / `gemini-*-image*`, and `:predict` for `imagen-*`.
  - Applied `_resolve_request_proxy` (`GEMINI_PROXY`) inside `image_gen._generate` so Google API hosts route over the configured proxy with `connect=15s` / `read=120s` timeouts, while NewAPI (`newapi.amazingzz.xyz`) and domestic providers stay direct.
- **Admin UI standalone config preservation (`web/src/components/AdminAISettingsPanel.tsx`, `web/src/types/admin.ts`)**:
  - Added `banana` to `IMAGE_MODEL_HINT_RE`, preserved custom image model names across provider switches, and fixed `testImage()` / `saveAllConfig()` so standalone DB image configs (`newapi.amazingzz.xyz`) are not silently overridden by the default text provider (`Gemini`).
- **`glm-5.3-flash` structured JSON hardening (`backend/app/utils/provider.py`, `camp_ai.py`, `speaking_evaluator.py`, `conversation_hints.py`, `conversation_recap.py`, `conversation_translations.py`)**:
  - Added `json_mode=True` in `chat_completion` (`response_format={"type": "json_object"}` for OpenAI-compatible, `responseMimeType="application/json"` for Gemini) with automatic HTTP 400 fallback if an endpoint rejects the parameter.
  - Formatted prior turns inside a single `user` transcript block in `camp_ai.roleplay_turn` to prevent multi-turn plain-text format drift.
  - Added lossless `_normalize_evaluation_raw` and structured `ValidationError` feedback into repair prompts in `speaking_evaluator.py` while preserving audio-claim rejection and required `contrast` checks.
- **Nginx repo template (`deploy/nginx-easyspeak.conf`)**:
  - Increased `location /api/` `proxy_read_timeout` and `proxy_send_timeout` to `180s` (keeping `/api/v1/conversation/relay` at `45s`). Note: live `/etc/nginx/conf.d/easyspeak.conf` still uses default `60s` until reloaded with `sudo`.

## Guarded Web + Backend deployment

- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261218-090552` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261218-090552`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261218-104454` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261218-104454`
- Previous image: `sha256:225870f8dd790ca56fa6239f7c17ce28e16a7bffc2ce1135b160da0f0798c5e7`
- Candidate image: `sha256:fd5df90bfa23dbf03c3b0596bc24eb8c30ea8341a0bb028d9c1344a9291c9b72` (`easyspeak-api:achievements-20261218-104454`)
- Rollback image: `easyspeak-api:rollback-20261218-104454`
- Database backup: `6329776` bytes, SHA-256 `f34ae7e696846c02fa89dbb39a147ac753a2efb2285f0f9f4796b537a5787dfe`
- Restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Mobile OTA draft staging (`pending_ota` only)

Live mobile OTA remains at `0.28.33`; `0.28.34` is staged in `pending_ota`:

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.34.zip`
- Size: `4683256` bytes
- SHA-256: `adb3a1ad66a91cd49b64a76c49efc211fe817b959670b70717ce9a3496ec6c5a`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`

## Live production verification

- `Gemini` (`f833c1966a424a1e`, `gemini-nano-banana-3`, `protocol=gemini`): `ok=true`, `latency_ms=9736`, `reply="497KB image/jpeg"` (`ai_call_logs #267`, `protocol=image_gemini`)
- Standalone DB NewAPI (`gpt-image-2.5-sunburst`, `protocol=openai_compatible`): `ok=true`, `latency_ms=12347`, `reply="1850KB image/png"` (`ai_call_logs #268`, `protocol=image_openai`)
- `Amazingzz` (`762b98c8f606408c`, `gpt-image-2.5-sunburst`, `protocol=openai_compatible`): `ok=true`, `latency_ms=10384`, `reply="1859KB image/png"` (`ai_call_logs #269`, `protocol=image_openai`)
- Camp settings check (`GET /api/v1/admin/camp/settings`): `enabled=true`, `public=true` preserved.

## Artifact hashes

- `backend-patch.tar.gz` (`94985` bytes): `21b00b7601aacb3ee7fa90812da5f71d45a036c3ed91e804ef8956469d9fa2f4`
- `web.tar.gz` (`4648449` bytes): `105d6fd4d051df21c028994a167ed3321c88820826407e47991d08130b6c3d95`
- `manifest.json` (`23922` bytes): `90c154d294e7b450bcc02f6b122606eab915f8a51ef6e725579b1b05ac931d0a`
- Public `index.html` (`3052` bytes): `8b713da15e7a6c149b364327ffbc5726621cd9adc36ba636016b5becb909c100`
- Public `sw.js` (`16364` bytes): `12f6063943e96b0c199269cc1add3e0a224c42841fbc1fa24c2f81820504dc2c`
