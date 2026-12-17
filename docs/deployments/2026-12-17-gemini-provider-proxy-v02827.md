# v0.28.27 - Official Gemini Provider Proxy Routing via GEMINI_PROXY - 20261217-114342

Date: 2026-12-17 11:43:42 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.26"}`
- Version: **0.28.26 -> 0.28.27** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `e990db3` (`e990db33ecb62de09700a741babf6af171df7927`)
- Web release identity: `20261217-114342`; changelog label `2026-12-17 11:43:42` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-17T03:49:07.315288533Z` (`2026-12-17 11:49:07` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.27"}`

## Shipped changes

- **Official Gemini provider proxy routing (`backend/app/utils/provider.py`, `backend/app/config.py`)**:
  - Added `_resolve_request_proxy`, `_build_async_client`, and `_redact_sensitive` in `backend/app/utils/provider.py` and wired them across `fetch_provider_models`, `chat_completion`, and `chat_completion_stream`.
  - When targeting official Google Gemini REST host `generativelanguage.googleapis.com` and `GEMINI_PROXY` is configured with a supported scheme (`http`, `https`, `socks5`, `socks5h`), requests automatically route through `GEMINI_PROXY` (verified on production `aliyun`: `http://host.docker.internal:7890` → mihomo `PROXY` → `LA-FALLBACK` → `Jack`, Los Angeles egress), while domestic/custom relay providers stay direct.
  - Applied `[redacted]` masking for both provider API keys and proxy credentials in provider HTTP/stream error messages.
  - Updated `GEMINI_PROXY` comment in `backend/app/config.py`.
- **Reasoning-model hint budget (`backend/app/utils/conversation_hints.py`)**:
  - Raised `generate_hints` `max_tokens` from `350` to `1200` so reasoning models that consume thinking tokens do not exhaust output budget before emitting final text.
- **Release metadata, tests & guarded deploy tooling (`backend/tests/test_admin_ai_providers_and_day_audit.py`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `deploy/release_v02827.py`, `deploy/release_v02827_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.27`, prepended `0.28.27` changelog entry & Playwright test coverage, added `test_gemini_proxy_applied_only_to_official_gemini_host`, and created the 3-file guarded release wrapper and `--network none` offline SQLite smoke check.

## Guarded Web + Backend deployment

`deploy/release_v02827.py` deployed the 3-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving server `.env`, database data (`ai_providers` intentionally untouched per admin request), and unrelated runtime files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261217-114342`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-110637` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-110637`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-114342` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-114342`
- Candidate image: `sha256:ac8ebb09fbabc7be92466499f8958f0097b997fc36cefbab83a91e3e2b083c58` (`easyspeak-api:achievements-20261217-114342`)
- Rollback image: `sha256:ca14f9176b74249f9ef1ab8991e6b94ecaf72be9b02acd7b5c8b1172d8d0947e` (`easyspeak-api:rollback-20261217-114342`)
- Database backup: `5796273` bytes, SHA-256 `a8d4910867e31553860db86ef265905007147759005d363615f78b40ab819843`
- Verified staged Web permissions (`BAD_DIRS=0`, `BAD_FILES=0`) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.26`, published by admin at `2026-12-17T03:16:52.474349+00:00`, until the administrator fills user-facing release notes and publishes `0.28.27` in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.27.zip`
- Upload via `python3 deploy/publish_ota.py ota --version 0.28.27 --min-native-version 0.28.2 --min-native-build 8 --skip-build`
- Size: `4633353` bytes
- SHA-256: `a9073f244fba0d19ff64c52c3eb996066aafc94d1a1e4f7b6736d98abdd74a0e`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.26` (`pending_ota.version = "0.28.27"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`187` precache entries, `6861.58 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `17686` bytes) SHA-256: `53e25513e8da08ca13e07c1d8333e3ed333f0f82ef7398534671e474f79b345e`
- Web archive (`web.tar.gz`, `4608287` bytes) SHA-256: `b564f4954e31a67c8ffcee9091aa392e9a982fc7cdb2b9fe3dc5567f44cc4a42`
- Release `manifest.json` (`21311` bytes) SHA-256: `91da628b98471be3b526edef01f6c30cd380d3deb1cb98278ef3c5636218dd13`
- Public `index.html` (`3052` bytes) SHA-256: `27baf237a764a5d13563c7d34abeb5384b60866ed4af7e31f746bcb167b6d0ca`
- Public `sw.js` (`15421` bytes) SHA-256: `ecf69127681f77473c3d46565eb240295b7c6e046479d30220bdae6f11cbe233`
- Staged OTA archive (`easyspeak-ota-0.28.27.zip`, `4633353` bytes) SHA-256: `a9073f244fba0d19ff64c52c3eb996066aafc94d1a1e4f7b6736d98abdd74a0e`

## Verification

- Backend unit suites (`tests/test_admin_ai_providers_and_day_audit.py`, `tests/test_conversation_experience.py`, `tests/test_admin_content_ai.py`, `tests/test_publication_quality.py`): **107 passed** (`9.494s`).
- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99 passed** (`1.514s`).
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02827_smoke.py`): passed (`{"status": "ok", "version": "0.28.27", "gemini_proxy_ok": true, "hints_budget_ok": true, "production_database_touched": false}`).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): passed (`0` errors; `187` Workbox precache entries).
- Playwright E2E (`tests/changelog.spec.ts`): **73 passed** (`5.3s`, `0` failed).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.27"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`15421` bytes) -> `200`, SHA-256 matched local `web/dist`
  - `GET /downloads/ota/easyspeak-ota-0.28.27.zip` -> `200`, `4633353` bytes, SHA-256 `a9073f244fba0d19ff64c52c3eb996066aafc94d1a1e4f7b6736d98abdd74a0e` matched `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.26"` preserved untouched until admin publishes draft
- Live in-container `provider.py` verification (`easyspeak-api-1`, read-only, DB `ai_providers` count preserved at `3`):
  - `fetch_provider_models("https://generativelanguage.googleapis.com/v1beta", ..., "gemini")` -> **73** models returned via `GEMINI_PROXY`
  - `chat_completion` on `gemini-3.8-flash` -> `'pong'`
  - `chat_completion_stream` on `gemini-3.8-flash` -> `'pong-stream'`

## Follow-up Admin Console action

1. Open **Admin → AI 模型与提示词** (`https://easyspeak.amazingzz.xyz/admin`) and add the Gemini provider manually:
   - 协议: `Gemini (:generateContent)`
   - Base URL: `https://generativelanguage.googleapis.com/v1beta`
   - API Key: server `.env` `GEMINI_API_KEY`
2. If you choose to publish mobile OTA `0.28.27`, open **Admin → 系统设置 → 热更新发布**, enter user-facing release notes for `0.28.27`, preview the update dialog, and click **正式发布热更新**.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261217-114342
umask 022
python3 release_v02827.py rollback \
  --release 20261217-114342 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
