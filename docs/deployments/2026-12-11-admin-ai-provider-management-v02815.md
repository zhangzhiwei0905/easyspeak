# v0.28.15 - Admin AI Provider Management, Model Discovery & Retry Model Resolution - 20261211-085609

Date: 2026-12-11 08:56:09 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.14"}`
- Version: **0.28.14 -> 0.28.15** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `08663e9` (`08663e9b4a03505e459c139f340c2681770aeda1`)
- Web release identity: `20261211-085609`; changelog label `2026-12-11 08:56:09` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-11T00:59:54.954111251Z` (`2026-12-11 08:59:54` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.15"}`

## Shipped changes

- **Multi-protocol model discovery, default model persistence & provider-bound image/text selection (`backend/app/utils/provider.py`, `backend/app/schemas/admin.py`, `backend/app/routers/admin.py`, `web/src/components/AdminAISettingsPanel.tsx`, `web/src/styles/admin.css`, `web/src/types/admin.ts`)**:
  - Added `POST /api/v1/admin/ai/providers/models` (`fetch_provider_models`) supporting OpenAI compatible / OpenAI Responses (with `/v1/models` 404 fallback), Anthropic (`/v1/models`), and Gemini (`models/` prefix normalization), reusing saved provider credentials and redacting secrets from upstream errors.
  - Fixed default model updates so replacing a provider's model list or editing `default_model` in the modal (or promoting via card action / `PUT /api/v1/admin/ai/config` `text_provider_id` + `text_model`) takes effect immediately without resurrecting the old default model, and cleans stale `provider_id="default"` prompt bindings.
  - Added iPhone-style sliding toggle switches (`.admin-ios-switch`) on provider cards, provider modal, and image generation enablement; disabling the active default provider automatically promotes the next enabled provider.
  - Added `image.provider_id` (`IMAGE_PROVIDER_ID_KEY`) binding in `resolve_image_provider`, `PUT /api/v1/admin/ai/config`, and `POST /api/v1/admin/ai/image-test`, replacing redundant Base URL / API Key inputs in the bottom 「默认文本模型」 and 「图像模型（主题封面）」 cards with direct provider + model selectors and an override cleanup banner when content prompts are individually bound.
- **Generation failure retry model resolution (`backend/app/utils/gen_jobs.py`, `backend/app/routers/admin.py`, `web/src/components/AdminContentWorkspace.tsx`)**:
  - `gen_jobs.start_regenerate_job` resolves and persists the currently saved provider & model before executing regeneration, `GET /api/v1/admin/generate/issues` surfaces `active_provider_name` / `active_model` / per-item `provider_name`, and retrying a failed task (such as `2026-12-15`) adopts and reports the newly saved provider and model.

## Guarded Web + Backend deployment

`deploy/release_v02815.py` deployed the 5-file backend patch (`app/config.py`, `app/routers/admin.py`, `app/schemas/admin.py`, `app/utils/gen_jobs.py`, `app/utils/provider.py`) alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261211-085609`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261211-085609/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261210-162254` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261210-163618`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261211-085609` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261211-085609`
- Candidate image: `sha256:2e516cc9a6b9e137b0e72b947c84c6d4fc8920a09b865f443af1115281a24f58` (`easyspeak-api:achievements-20261211-085609`)
- Rollback image: `sha256:d78172c816cc78017d1690a4d1b64bb78e77312cb30a9c4ee34abc37176423fc` (`easyspeak-api:rollback-20261211-085609`)
- Database backup: `database.dump`, `3982480` bytes, SHA-256 `2abd3652138517d774c2182c53e717f7128ddf422500bc261990dc8c7779648c`
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink restored.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.14` until the administrator edits user-facing release notes and clicks「正式发布热更新」in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.15.zip`
- Size: `4590219` bytes
- SHA-256: `d4e331d9c38e9dbbcec76765d373e9be2831b7733f15103169707ec46dd2816c`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.14` (`pending_ota.version = "0.28.15"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `cd web && npm run build` (`183` Workbox precache entries, `6705.72 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `59280` bytes) SHA-256: `f6fe0a2dc9cb4be32d8d505ffbab528378c538f666381ed5ff6655e50c21b1b1`
- Web archive (`web.tar.gz`, `4565840` bytes) SHA-256: `bcc83495a1014709d318296fddaf8b62fd376ac03594246472c6c4a71685fd40`
- Release `manifest.json` (`21032` bytes) SHA-256: `1cc7bfbff6fb212508048e2d6f48609e65ef590608670c87f36aeef2fb044dd4`
- Public `index.html` (`3044` bytes) SHA-256: `b82184230278e4aa53de163f69f1590526930363ea89f7388395723048e54970`
- Public `sw.js` (`15172` bytes) SHA-256: `5f958ddfee887c6e6c834ebc54a1b0942708479a0701477a5b791e55d2d3167b`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote isolated `--network none` smoke (`release_v02815_smoke.py` inside `easyspeak-api:achievements-20261211-085609`): passed (`{"status": "ok", "version": "0.28.15", "health": {"status": "ok", "version": "0.28.15"}, "provider_management_verified": true, "image_provider_binding_verified": true, "issues_active_model_verified": true}`).
- Backend unit tests (`test_admin_ai_providers_and_day_audit.py`: **8/8 passed**; `test_admin_content_ai.py`: **49/49 passed**; `test_publication_quality.py`: **38/38 passed**; `test_content_audit.py`: **4/4 passed**).
- Web lint (`cd web && npm run lint`: 208 files, 0 errors, 7 pre-existing warnings) & builds (`npm run build:mobile`, `cd web && npm run build`): all passed.
- Playwright E2E (`tests/changelog.spec.ts`: **61/61 passed**; `tests/admin.spec.ts` + `tests/admin-workspace.spec.ts`: **38/38 passed**).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.15"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`15172` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /downloads/ota/easyspeak-ota-0.28.15.zip` -> `200`, `4590219` bytes, SHA-256 matched
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.14"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261211-085609
umask 022
python3 release_v02815.py rollback \
  --release 20261211-085609 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
