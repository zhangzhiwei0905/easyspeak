# v0.27.15 - Admin Multi-Provider AI, Per-Prompt Model Binding, Day-Level AI Audit & Staged OTA - 20261207-093848

Date: 2026-12-07 09:38:48 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.14"}`.
- Version: **0.27.14 -> 0.27.15** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: add multi-protocol AI provider management, per-prompt model bindings, and admin day-level 3-tier joint AI audit, with mobile OTA staged into `pending_ota`).
- Work commits: `e71b098` (audit CLI lease lock + Strategy A daily skip), `0c2c7d6` (v0.27.15 feature, changelog, and release scripts).
- Web release identity: `20261207-093848`; changelog label `2026-12-07 09:38:48` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-07T01:44:25.235223591Z` (`2026-12-07 09:44:25` Asia/Shanghai).
- Public health after activation: `{"status":"ok","version":"0.27.15"}`.

## Shipped changes

- **Multi-protocol AI providers & per-prompt model binding (`backend/app/models/ai_provider.py`, `backend/app/models/__init__.py`, `backend/app/utils/provider.py`, `backend/app/utils/content_gen.py`, `backend/app/utils/ai_client.py`, `backend/app/utils/autofill.py`, `backend/app/schemas/admin.py`, `backend/app/routers/admin.py`)**:
  - Added the `ai_providers` PostgreSQL table and `/admin/ai/providers` CRUD + `/admin/ai/providers/test` connectivity endpoints supporting 4 protocols (`openai_compatible`, `openai_responses`, `anthropic`, `gemini`, both non-streaming and SSE streaming).
  - Extended `/admin/ai/config` with `ai.prompt_models` bindings so each prompt key (content generation, difficulty overrides, cross-model audit `prompt.content_audit`, quiz distractors, etc.) can bind its own provider and model independently without affecting the local Antigravity scheduled audit task.
  - Redacted provider secret keys across serialization and `/admin/generate/issues`.
- **Admin day-level 3-tier joint AI audit (`backend/app/utils/content_audit.py`, `backend/app/utils/gen_jobs.py`, `backend/app/routers/admin.py`)**:
  - Added `GET /api/v1/admin/content/day/{target}/audit-preview` and async `POST /api/v1/admin/content/day/{target}/ai-audit` (`kind="content_audit"`, `difficulty="all"`) with 1-turn JSON/validation repair retry.
  - Releases database read transactions (`db.rollback()`) prior to LLM network waits to prevent PostgreSQL idle-in-transaction timeouts; keeps published live lessons untouched and stages `revised` replacement verdicts as `pending` review drafts.
- **Admin UI & changelog (`web/src/components/AdminAISettingsPanel.tsx`, `web/src/components/AdminDayAuditModal.tsx`, `web/src/components/AdminContentWorkspace.tsx`, `web/src/components/ContentReviewQueue.tsx`, `web/src/pages/Admin.tsx`, `web/src/styles/admin.css`, `web/src/types/admin.ts`, `web/src/lib/changelog.ts`)**:
  - Upgraded 「AI 模型与提示词」 to manage multi-protocol providers, test models inline, and bind provider+model per prompt.
  - Added 「AI 审核某一天」 in 「每日课程」 and per-day quick triggers to preview, choose/override model, launch background 3-tier audits, and jump into review/diff results.
- **Local audit CLI hardening (`scripts/content_audit_cli.py`, `backend/tests/test_content_audit_cli.py`)**:
  - Added workspace runtime directory `logs/content-audit/`, 20-minute session lease lock, and Strategy A `--skip-if-done-today` (marks today complete only once the audit queue drains).
- **Guarded release scripts (`deploy/release_v02715.py`, `deploy/release_v02715_smoke.py`)**:
  - Added narrow 11-file guarded patch release tooling and isolated SQLite `--network none` smoke verification.

## Guarded Web + Backend deployment

`deploy/release_v02715.py` deployed the 11-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261207-093848`
- Release state: `releases/achievement-20261207-093848/state.json`
- Previous backend/Web: `backend-20261207-084010` / `web-20261207-084010`
- Current backend/Web: `backend-20261207-093848` / `web-20261207-093848`
- Candidate image: `sha256:c00da7f10164bb9a81af0c235aabb81aecec207a5149a86197411c4e870092b1` (`easyspeak-api:achievements-20261207-093848`)
- Previous/rollback image: `sha256:440eb47ef8f9d9daadd800c2ef9e3f1603f2cadceadabae95fabc04467c49699` (`easyspeak-api:rollback-20261207-093848`)
- Database backup: `database.dump`, `2134376` bytes, SHA-256 `05ac9b78b84c45a7c9f327af2a31db1c1afd3c4adbe00ebb60f6768e3bc357b8`.
- Database schema verified on `easyspeak-db-1`: `to_regclass('public.ai_providers')` -> `ai_providers`.
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.27.14` until the admin edits release notes and clicks 「正式发布热更新」 in Admin 「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.15.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.27.15.zip` (`chmod 644`)
- Size: `3725388` bytes
- SHA-256: `0a18fd01939fb36e12c6ce5525578ba316ad93e0fd6fe15af4bcab7fcdee8ce0`
- Compatibility baseline: `min_native_version = "0.26.1"`, `min_native_build = 4`, `mandatory = false`
- Live OTA preserved untouched: `0.27.14` (`pending_ota.version = "0.27.15"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `cd web && npm run build`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `608d5522e48f5269587cf9b14ec0ca1fa825447dd662b65fd3639313d08e1a17`
- Web archive (`web.tar.gz`, `3702093` bytes) SHA-256: `ddab49dcea80c9231a42c3141bc38d66cdf65beaf87f6b8b4d2ae2aea88f89ac`
- Release `manifest.json` SHA-256: `a4baa6a311ac31448555b6b93a873d3bd4bfe5663fa700df0986c5c8a13522ca`
- Public `index.html` SHA-256: `c180b341286c7d65841759afb1414fd06f01b1645ce2ff6f03534cf04ec7c4d6`
- Public `sw.js` SHA-256: `2a37d2b60c61865695c05a8e295f371a40dfc6fc764487de09e1f56705ff9d1d`

## Verification

- Backend unit & provider/audit tests (`test_admin_ai_providers_and_day_audit.py`, `test_content_audit.py`, `test_admin_content_ai.py`, `test_difficulty_content.py`, `test_publication_quality.py`): 102/102 passed.
- Local audit CLI tests (`test_content_audit_cli.py`): 7/7 passed.
- Web lint (`cd web && npm run lint`) & Web build (`cd web && npm run build`): passed cleanly (0 errors).
- Playwright suites (`tests/changelog.spec.ts`, `tests/admin.spec.ts`): 60/60 passed.
- Local & server isolated `--network none` smoke (`release_v02715_smoke.py`): passed (`{"status": "ok", "version": "0.27.15", "health": {"status": "ok", "version": "0.27.15"}, "ai_providers_table_verified": true, "prompt_binding_verified": true, "day_audit_verified": true}`).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.15"}`.
  - `GET /` and `GET /sw.js` -> `200`, SHA-256 matched `manifest.json`.
  - `HEAD /downloads/ota/easyspeak-ota-0.27.15.zip` -> `200` (`3725388` bytes).
  - `HEAD /downloads/easyspeak-latest.apk` -> `200` (`8373388` bytes).
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.27.14"` (unchanged while OTA is in draft).
  - Authenticated `GET /api/v1/admin/ai/providers` -> `200` (`0` initial providers, table ready).
  - Authenticated `GET /api/v1/admin/ai/config` -> `200` (`6` prompts with `model_binding` + `providers`).
  - Authenticated `GET /api/v1/admin/app-release` -> `200` (`pending_ota.version == "0.27.15"`, `ota.version == "0.27.14"`).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261207-093848
umask 022
python3 release_v02715.py rollback \
  --release 20261207-093848 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
