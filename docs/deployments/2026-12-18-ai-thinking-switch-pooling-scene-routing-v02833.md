# v0.28.33 - AI Thinking Switch, httpx Pooling & Scene Model Routing - 20261218-090552

Date: 2026-12-18 09:05:52 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.32"}`
- Version: **0.28.32 -> 0.28.33** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `73d42f6` (`feat(ai): add provider thinking switch, httpx pooling, and per-scene model routing`)
- Release commit: `7f11868` (`feat(release): ship v0.28.33 AI thinking switch, connection pooling & scene routing`)
- Web release identity: `20261218-090552`; changelog label `2026-12-18 09:05:52` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-18T01:13:59.526881391Z` (`2026-12-18 09:13:59` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.33"}`

## Shipped changes

- **Provider deep-thinking switch (`backend/app/models/ai_provider.py`, `app/main.py`, `app/utils/provider.py`, `app/schemas/admin.py`, `app/routers/admin.py`, `web/src/components/AdminAISettingsPanel.tsx`, `web/src/types/admin.ts`, `web/src/styles/admin.css`)**:
  - Added `ai_providers.thinking_enabled` (`BOOLEAN NOT NULL DEFAULT TRUE`) with idempotent startup migration (`_ensure_ai_provider_thinking_column`).
  - When `thinking_enabled=False`, `_build_protocol_request` injects `thinkingConfig.thinkingBudget = 0` for `gemini`, `thinking: {"type": "disabled"}` for Zhipu (`bigmodel.cn` / `glm*`), and `enable_thinking: False` for DashScope (`dashscope` / `qwen*`), without altering unrelated OpenAI relays.
  - Added provider card quick toggle, modal switch, badge, and test passthrough in Admin「AI 模型与提示词」.
- **`httpx.AsyncClient` connection pooling & timeout error visibility (`backend/app/utils/provider.py`, `app/main.py`)**:
  - Pooled `httpx.AsyncClient` instances per `(event_loop, proxy)` in `_build_async_client` (closed cleanly on shutdown via `close_pooled_clients()`) while preserving test compatibility when `httpx.AsyncClient` is mocked.
  - Added `_format_http_error` so empty-string exceptions such as `httpx.ReadTimeout("")` log `ReadTimeout` instead of blank strings.
- **Per-scene model routing (`backend/app/utils/provider.py`, caller utils/routers, `web/src/components/AdminAISettingsPanel.tsx`)**:
  - Registered `SCENE_ROUTING_SPECS` (9 scenes across efficiency vs quality groups) under `app_settings["ai.scene_models"]` with priority `explicit provider_id > scene_key > prompt_key > default provider > legacy`, wired across `conversation_hints` (timeout `4.0s -> 8.0s`), `conversation_translation` (`6.0s -> 10.0s`), `conversation_recap`, `camp_roleplay_turn`, `camp_checkin_eval`, `camp_roleplay_eval`, `speaking_eval`, `speaking_summary`, and `speaking_question_gen`.
  - Added Admin「场景模型路由」tab with per-scene provider/model/thinking overrides and a one-click preset targeting domestic `glm-5.3-flash` with thinking disabled.
- **Release metadata & guarded deploy tooling (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `deploy/release_v02833.py`, `deploy/release_v02833_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.33`, prepended changelog entry and assertions, and added the 13-file guarded release wrapper and isolated SQLite smoke script.

## Live production AI configuration applied

Applied and verified via Admin REST API immediately after `v0.28.33` activation:

- **`Gemini` (`f833c1966a424a1e`, `gemini-3.8-flash`, default)**: `thinking_enabled = false`. Live provider test: `ok = true`, `latency_ms = 1700`, `reply = "pong"`.
- **`智谱 coding plan` (`6c69e77bf9954cba`)**: updated enabled models to `["glm-5.4", "glm-5.3-flash"]` (keeping `default_model = "glm-5.4"` and `prompt.content_audit` untouched on `glm-5.4`). Live provider test on `glm-5.3-flash` (`thinking_enabled = false`): `ok = true`, `latency_ms = 1152`, `reply = "pong"`.
- **8 efficiency-critical scenes routed to `智谱 coding plan · glm-5.3-flash` (`thinking_enabled = false`)**:
  - `conversation_hints`, `conversation_translation`, `camp_roleplay_turn`, `camp_checkin_eval`, `camp_roleplay_eval`, `speaking_eval`, `speaking_summary`, `conversation_recap`.
- **Quality scene preserved on default**: `speaking_question_gen` remains unbound (`None`, following global default `Gemini`).

## Guarded Web + Backend deployment

`deploy/release_v02833.py` deployed the 13-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving live `.env`, database data, and unrelated runtime files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261218-090552`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-190224` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-190224`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261218-090552` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261218-090552`
- Candidate image: `sha256:225870f8dd790ca56fa6239f7c17ce28e16a7bffc2ce1135b160da0f0798c5e7` (`easyspeak-api:achievements-20261218-090552`)
- Rollback image: `sha256:7a3262d9235f3999c9ad92a97ffc849e53fafb30d3c0957a8cad6fb6b8fde802` (`easyspeak-api:rollback-20261218-090552`)
- Database backup: `6285860` bytes, SHA-256 `ea7f4fc9d860e05c122efb90881f60271dbfde5bd811a061cbf1e116ae58e616`
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` immediately after `activate-web`.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.32`, published at `2026-12-17T11:30:05.961627+00:00`, until the administrator fills user-facing release notes and publishes `0.28.33` in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.33.zip`
- Upload via `EASYSPEAK_ADMIN_KEY=... python3 deploy/publish_ota.py ota --version 0.28.33 --min-native-version 0.28.2 --min-native-build 8`
- Size: `4682901` bytes
- SHA-256: `76cd6fa401edb0a965a33a6df9f06dee59c4ef64fe471068cf96ed2067984820`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.32` (`pending_ota.version = "0.28.33"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`205` precache entries, `7012.91 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `98763` bytes) SHA-256: `f314d21db300bd13a091a2d5a4052733477e57ac61105e045aeb203ffe320f19`
- Web archive (`web.tar.gz`, `4647378` bytes) SHA-256: `3f66c7c3ce54c2b92a45f53446052b695b950d76c4229df6ff72bfd9d11f0a66`
- Release `manifest.json` (`24217` bytes) SHA-256: `2c483ca05a73bf5189d2360bbc409943364be7a1f630f74e768b97c703676ef7`
- Public `index.html` (`3052` bytes) SHA-256: `581b8bd4a56fd78416b355e8fdd7314e4645049efcd52ead4dc720761ef6f6de`
- Public `sw.js` (`16364` bytes) SHA-256: `9d45cf2bf9ee97086662668edc1de4fe237a6f7169b5f32baee631482d351a12`
- Staged OTA archive (`easyspeak-ota-0.28.33.zip`, `4682901` bytes) SHA-256: `76cd6fa401edb0a965a33a6df9f06dee59c4ef64fe471068cf96ed2067984820`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99 passed** (`1.837s`).
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02833_smoke.py`): passed (`{"status": "ok", "version": "0.28.33", "thinking_switch": "verified", "scene_routing": 9, "production_database_touched": false}`).
- Pre-release backend unit tests (`tests.test_admin_ai_providers_and_day_audit`, `tests.test_admin_ai_call_logs`, `tests.test_camp`, `tests.test_speaking`, `tests.test_conversation_scenario`, `tests.test_conversation_experience`): **62 passed** (`10.137s`, `0` failed).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): **0 errors** (9 warnings); built in `505ms` (`205` precache entries, `7012.91 KiB`); restored post-OTA in `394ms` (`205` precache entries, `7012.91 KiB`).
- Playwright E2E (`tests/changelog.spec.ts`, `tests/camp.spec.ts`): **85 passed** (`15.6s`, `0` failed).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.33"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`16364` bytes) -> `200`, SHA-256 matched local `web/dist`
  - `GET /api/v1/camp/me` -> `422` without `Authorization` header, `401` with `Authorization: Bearer invalid`
  - `POST /api/v1/admin/ai/providers/test` (`Gemini · gemini-3.8-flash · thinking=false`) -> `200`, `1700ms`, `reply="pong"`
  - `POST /api/v1/admin/ai/providers/test` (`智谱 coding plan · glm-5.3-flash · thinking=false`) -> `200`, `1152ms`, `reply="pong"`
  - `GET /downloads/ota/easyspeak-ota-0.28.33.zip` -> `200`, `4682901` bytes, SHA-256 `76cd6fa401edb0a965a33a6df9f06dee59c4ef64fe471068cf96ed2067984820` verified in `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.32"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

Open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), fill user-facing release notes for `0.28.33`, preview the update dialog, and click **正式发布热更新** when ready to roll out the OTA bundle to mobile App users.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261218-090552
umask 022
python3 release_v02833.py rollback \
  --release 20261218-090552 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
