# v0.28.3 - Admin 3-Tier Daily Review Focus, Parallel AI Audit & Active Draft Deduplication - 20261207-174000

Date: 2026-12-07 17:40:00 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.2"}`
- Version: **0.28.2 -> 0.28.3** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: redesign Admin 「每日课程 / 内容审核」 for 3-tier daily content + AI score/opinion focus, parallelize day-level AI audit with streaming thinking/step progress, and enforce single canonical active revision per `(target_date, difficulty)`).
- Work commit: `1975c2e`
- Web release identity: `20261207-174000`; changelog label `2026-12-07 17:40:00` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-07T09:48:58.399571211Z` (`2026-12-07 17:48:58` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.3"}`

## Shipped changes

- **Single canonical active revision per `(target_date, difficulty)` (`backend/app/utils/publication.py`, `backend/app/utils/content_audit.py`, `backend/app/utils/gen_jobs.py`, `backend/app/routers/admin.py`, `.trellis/spec/backend/publication.md`)**:
  - Added `supersede_sibling_active_revisions()` and `consolidate_duplicate_active_revisions()` so at most one active (`pending|approved`) revision exists per `(target_date, difficulty)`, inheriting cover `image_path` and releasing `scheduled_date` on superseded siblings to eliminate duplicate cards and approval `409` conflicts.
  - Distinguished unreleased `approved_revision` from publicly released `published_content` in `_resolve_day_tiers()` / `run_day_ai_audit()`: `pass` keeps `approved` with fresh audit metadata, while `revised`/`flag` reopens that exact revision in-place to `pending` (preserving `id`, cover image, generation metadata, and `can_revert`).
  - Automatically consolidates pre-existing duplicate active rows on `GET /api/v1/admin/content/revisions?status=active` and retires older active siblings on manual regenerate/preview/apply.
- **Fast concurrent 3-tier AI audit & live 4-step progress (`backend/app/utils/content_audit.py`, `backend/app/utils/provider.py`, `backend/app/utils/gen_jobs.py`, `web/src/components/AdminDayAuditModal.tsx`, `web/src/types/admin.ts`)**:
  - Parallelized same-day tier auditing via `asyncio.gather` over a shared `httpx.AsyncClient` with preloaded in-memory history validation (zero concurrent DB I/O) and isolated single-tier repair retries.
  - Compacted audit prompt output rules to omit clean `keep` entries (`score >= 82`) and capped prompt `recent_phrases` to 30 days / max 120 items while retaining full-history validation in Python.
  - Added 4-protocol streaming thinking delta extraction (`_extract_sse_thinking_piece` / `on_thinking`), job `stage`/`stage_label`/`tier_progress` tracking, and a 4-step stepper + per-tier live progress cards in `AdminDayAuditModal`.
- **Day-focused 3-tier content + AI score/opinion review workbench (`backend/app/utils/publication.py`, `web/src/components/ContentReviewQueue.tsx`, `web/src/styles/admin.css`, `web/src/lib/changelog.ts`)**:
  - Added `introduction`, `practice_tips`, `phrases_preview`, and `words_preview` to `revision_out()` list responses.
  - Grouped daily review cards into shared Day Containers with a single shared cover/theme header, a 3-tier difficulty focus bar (`三档全览 / 初级 / 中级 / 高级`), and a two-column review layout (left: inline final push phrases & words with AI replacement highlights; right: color-coded AI score ring, 5-dimension scores, editorial summary, cross-tier note, and clickable diff chips) with zero horizontal overflow at `375px`.
- **Guarded release scripts (`deploy/release_v0283.py`, `deploy/release_v0283_smoke.py`)**:
  - Added narrow 6-file guarded release tooling (`app/config.py`, `app/routers/admin.py`, `app/utils/content_audit.py`, `app/utils/gen_jobs.py`, `app/utils/provider.py`, `app/utils/publication.py`) and isolated SQLite `--network none` smoke verification.

## Guarded Web + Backend deployment

`deploy/release_v0283.py` deployed the 6-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261207-174000`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261207-174000/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261207-161600` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261207-161600`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261207-174000` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261207-174000`
- Candidate image: `sha256:a434dcbfa30eec00b521b50addc28ef317a8ea1eab8e7c25a167cdf86a22c6df` (`easyspeak-api:achievements-20261207-174000`)
- Previous/rollback image: `sha256:6df9d9c980183db47612284e27b574f72e1c8017a9dc550d028282eec7f4d2af` (`easyspeak-api:rollback-20261207-174000`)
- Database backup: `database.dump`, `2290332` bytes, SHA-256 `3aeec09ef9d9f1058d437f395c8d405aeae8c821488048b059b4560f86180c4f`
- Verified `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.2` until the admin edits user-facing release notes and clicks 「正式发布热更新」 in Admin 「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.3.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.3.zip` (`chmod 644`)
- Size: `3742158` bytes
- SHA-256: `bc99683b9bdeae2db5eddf58ee7ffc39fdbb6167eea7b5f7f3bfe3d539177b5b`
- Compatibility baseline: `min_native_version = "0.26.1"`, `min_native_build = 4`, `mandatory = false`
- Live OTA preserved untouched: `0.28.2` (`pending_ota.version = "0.28.3"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `cd web && npm run build`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `d440279d6b9ebb8052fe2282cb6f3f0ffa9f18dda52601189f14fd1dd5d8dce0`
- Web archive (`web.tar.gz`) SHA-256: `c0019030744e12aef6bf37a6d3b52364b32dd0953851d0d08c88699e0022b61a`
- Release `manifest.json` SHA-256: `22da6aaf251983da42b8f9d9c9114a7cd68386f9058e9a17b48fcb66ddf891b0`
- Public `index.html` (`3036` bytes) SHA-256: `3c6f29468a4357d61df6081f1a91b751a15f0bf504103bc218166862d945f2c9`
- Public `sw.js` (`13248` bytes) SHA-256: `08b4e84341b31e5dfe32477b49532cf581284eac1f18f3a19e6413329203d46b`

## Verification

- Backend unit & audit tests (`test_admin_ai_providers_and_day_audit.py`, `test_content_audit.py`, `test_content_audit_cli.py`, `test_publication_quality.py`, `test_batch_revision_review.py`, `test_difficulty_content.py`, `test_admin_content_ai.py`, `test_conversation_scenario.py`): all passed.
- Local & server isolated `--network none` smoke (`release_v0283_smoke.py`): passed (`{"status": "ok", "version": "0.28.3", "health": {"status": "ok", "version": "0.28.3"}, "parallel_three_tier_audit_verified": true, "approved_inplace_reopen_verified": true, "active_consolidation_and_previews_verified": true, "thinking_extractors_verified": true}`).
- Web lint (`cd web && npm run lint`) & Web/Mobile builds (`npm run build`, `npm run build:mobile`): 0 errors.
- Playwright E2E regression suite (`tests/changelog.spec.ts`, `tests/admin.spec.ts`, including 375px mobile overflow, 3-tier focus/deduplication, and 4-step AI audit progress checks): **65/65 passed**.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.3"}`
  - `GET /` and `GET /sw.js` -> `200`, SHA-256 matched `manifest.json`
  - `HEAD /downloads/ota/easyspeak-ota-0.28.3.zip` -> `200`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.2"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261207-174000
umask 022
python3 release_v0283.py rollback \
  --release 20261207-174000 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
