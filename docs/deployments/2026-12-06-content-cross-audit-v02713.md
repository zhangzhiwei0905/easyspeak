# v0.27.13 - Cross-Model Content Audit Workflow & Admin Review UI - 20261206-221832

Date: 2026-12-06 22:18:32 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.12"}`.
- Version: **0.27.12 -> 0.27.13** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: add cross-model content audit queue, deterministic validation/replacement persistence, revert flow, editable `prompt.content_audit`, and Admin 「内容审核」 cross-model report + diff UI).
- Work commit: `30def09`.
- Web release identity: `20261206-221832`; changelog label `2026-12-06 22:18:32` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-06 22:22:11` Asia/Shanghai (`2026-12-06T14:22:11.526595665Z`).
- Public health after activation: `{"status":"ok","version":"0.27.13"}`.

## Shipped changes

- **Backend audit persistence & validation (`backend/app/models/content_revision.py`, `backend/app/models/__init__.py`, `backend/app/utils/content_audit.py`, `backend/app/utils/provider.py`, `backend/app/utils/publication.py`, `backend/app/schemas/admin.py`, `backend/app/routers/admin.py`)**:
  - Added `ContentRevisionAudit` (`content_revision_audits`) created automatically on startup via `Base.metadata.create_all`, storing `auditor_model`, `generator_model`, `verdict` (`pass | revised | flag | reverted`), `overall_score`, `post_revision_score`, 5-dimension scores, `summary`, `cross_tier_note`, per-item review/diff report JSON, and `payload_before_json`.
  - Registered `prompt.content_audit` in `prompt_defaults()` so it is configurable and resettable in Admin 「AI 模型与提示词」, injecting active per-tier difficulty guides at runtime.
  - Added `GET /api/v1/admin/content/revisions/audit-queue` (blind queue grouped by earliest target date), `POST /api/v1/admin/content/revisions/{revision_id}/audit` (optimistic hash lock + fill-blank quiz readiness + deduplication + referenced-item guard + atomic draft update), `POST /api/v1/admin/content/revisions/{revision_id}/audit/revert`, and `audit_state` filtering on `GET /api/v1/admin/content/revisions`.
  - Updated `revision_outputs()` to batch-load latest audit summaries with zero N+1 queries.
- **Admin UI (`web/src/components/ContentReviewQueue.tsx`, `web/src/pages/Admin.tsx`, `web/src/types/admin.ts`, `web/src/styles/admin.css`)**:
  - Added 「AI 审计筛选」 and audit status/score badges to the 「内容审核」 list while preserving direct admin approval authority.
  - Added the 「跨模型交叉审计报告」 card, 5-dimension bars, generator vs. auditor model attribution, replaced-item filter, per-item comments, expandable before/after diff, and one-click 「恢复替换前原稿」 in the review detail dialog, plus `prompt.content_audit` editing in 「AI 模型与提示词」.

## Guarded Web + Backend deployment

`deploy/release_v02713.py` deployed the 8-file backend patch (`app/config.py`, `app/models/__init__.py`, `app/models/content_revision.py`, `app/routers/admin.py`, `app/schemas/admin.py`, `app/utils/content_audit.py`, `app/utils/provider.py`, `app/utils/publication.py`) alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261206-221832`
- Release state: `releases/achievement-20261206-221832/state.json`
- Previous backend/Web: `backend-20261206-213832` / `web-20261206-213832`
- Current backend/Web: `backend-20261206-221832` / `web-20261206-221832`
- Candidate image: `sha256:93fed22d76163640d5064ec93ce187bf46c1cefa1958b869681100b845770ed2` (`easyspeak-api:achievements-20261206-221832`)
- Previous/rollback image: `sha256:46e54a057e6380e3c0cc1691859df1172d36a6055ac2c3f0df84ec00f13a0b42` (`easyspeak-api:rollback-20261206-221832`)
- Database backup: `database.dump`, `2060584` bytes, SHA-256 `e5846c3af60b557e2ca3e84536cefd424d044e78c10a5ddab4574d74240a2d63`.
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `213d89600be2e60d4b359a3bb175ac07b0114b02f54402d213ba384417831d9d`
- Web archive (`web.tar.gz`) SHA-256: `9178a48c80cf2c041682f28e2c0ce5b541c484b8c0c62c5f7122fbaca6a75f1a`
- Release `manifest.json` SHA-256: `56a095be83a59ea9cd01b0e9a3f44661897f71f4a2e0d56345c37bf0bdfcc75e`
- Public `index.html` SHA-256: `6c6fa9967e7635e3cbfe81bcb36ad1d6388e6ffa5673696fdf266cc245709c86`
- Public `sw.js` SHA-256: `59f5ae3becee2f6b1ec0658cf87e0af2b22be5fb2903f5323373ab607551a7bb`

## Verification

- Backend unit & CLI tests (`test_content_audit.py`, `test_content_audit_cli.py`, `test_publication_quality.py`, `test_difficulty_content.py`, `test_admin_content_ai.py`, `test_batch_revision_review.py`): 102/102 passed.
- Web lint (`cd web && npm run lint`) & Web build (`cd web && npm run build`): passed cleanly.
- Playwright suites (`tests/changelog.spec.ts`, `tests/admin.spec.ts`): 57/57 passed.
- Local & server isolated `--network none` smoke (`release_v02713_smoke.py`): passed.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.13"}`.
  - `GET /` and `GET /sw.js` -> `200`, SHA-256 matched `manifest.json`.
  - `HEAD /downloads/easyspeak-latest.apk` -> `200` (`8373388` bytes).
  - PostgreSQL table `content_revision_audits` verified present (`public|content_revision_audits|table|easyspeak`).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261206-221832
umask 022
python3 release_v02713.py rollback \
  --release 20261206-221832 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
