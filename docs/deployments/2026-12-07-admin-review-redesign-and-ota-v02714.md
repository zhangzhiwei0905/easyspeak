# v0.27.14 - Admin Review Redesign, Mobile Overflow Fix & Live OTA - 20261207-084010

Date: 2026-12-07 08:40:10 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.13"}`.
- Version: **0.27.13 -> 0.27.14** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: enforce Mobile OTA publication per deployment, redesign Admin 「内容审核」 cards with inline accordion drawers, fix 375px mobile horizontal overflow in Admin 「每日课程」, and return `replacements_preview` in backend audit serialization).
- Work commit: `c336de4`.
- Web release identity: `20261207-084010`; changelog label `2026-12-07 08:40:10` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-07T00:48:59.335457875Z` (`2026-12-07 08:48:59` Asia/Shanghai).
- Public health after activation: `{"status":"ok","version":"0.27.14"}`.

## Shipped changes

- **Release governance (`.trellis/spec/backend/release-versioning.md`)**:
  - Added the mandatory rule requiring every production deployment to bump `APP_VERSION`, build the Capacitor mobile bundle, upload `easyspeak-ota-<APP_VERSION>.zip`, and publish live OTA metadata so `/api/v1/app/release-notes` and 「版本日志」 stay aligned on every deployed version.
- **Backend audit preview & version bump (`backend/app/config.py`, `backend/app/utils/content_audit.py`, `backend/tests/test_content_audit.py`)**:
  - Bumped `APP_VERSION` from `"0.27.13"` to `"0.27.14"`.
  - Added `replacements_preview` (`[{kind, index, before, after}]`, empty when `verdict == "reverted"`) to `audit_out()` so Admin review cards can display direct replacement previews without opening a modal.
- **Admin 「每日课程」 redesign & mobile layout fix (`web/src/components/ContentReviewQueue.tsx`, `web/src/styles/admin.css`, `web/src/types/admin.ts`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `web/tests/admin.spec.ts`)**:
  - Removed the blocking `<dialog>` review modal in `ContentReviewQueue.tsx`; each item card now renders phrase/word counts, generation time/model, audit time/model, full AI summary, 5-dimension mini chips, and clickable `before -> after` replacement chips directly inline, backed by an inline accordion drawer (`替换对比` / `短语` / `单词` tabs) and inline `恢复替换前原稿` / `驳回` / `通过并发布` actions.
  - Made the AI audit filter pills horizontally scrollable, added a shared release-time date bar, fixed `auditState` reset on revert so cards remain visible, and resolved 375px mobile horizontal overflow in Admin 「每日课程」 (`内容审核` and `内容库`).
- **Guarded release scripts (`deploy/release_v02714.py`, `deploy/release_v02714_smoke.py`)**:
  - Added narrow 2-file guarded release tooling (`app/config.py`, `app/utils/content_audit.py`) and an isolated SQLite `--network none` smoke script.

## Guarded Web + Backend deployment

`deploy/release_v02714.py` deployed the 2-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261207-084010`
- Release state: `releases/achievement-20261207-084010/state.json`
- Previous backend/Web: `backend-20261206-221832` / `web-20261206-221832`
- Current backend/Web: `backend-20261207-084010` / `web-20261207-084010`
- Candidate image: `sha256:440eb47ef8f9d9daadd800c2ef9e3f1603f2cadceadabae95fabc04467c49699` (`easyspeak-api:achievements-20261207-084010`)
- Previous/rollback image: `sha256:93fed22d76163640d5064ec93ce187bf46c1cefa1958b869681100b845770ed2` (`easyspeak-api:rollback-20261207-084010`)
- Database backup: `database.dump`, `2117469` bytes, SHA-256 `51e1bf3a2cb25bbd159cd8719ac432ab3108aa73a1f6c13e32defe084d07869c`.
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Mobile OTA publication

- OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.14.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.27.14.zip` (`chmod 644`)
- Size: `3718400` bytes
- SHA-256: `01c64314a3e452640e4bb6920caf52fea47e0319a3b023cfd9cc922b3b441be8`
- Compatibility baseline: `min_native_version = "0.26.1"`, `min_native_build = 4`, `mandatory = false`
- Previous live OTA preserved in `previous_ota`: `0.27.12` (`pending_ota = null`)
- Published at: `2026-12-07T00:51:33.240000+00:00`

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `d1202f98eeec7fcd2ef24762618e76bf16dadd4cb56abcabcf78b6d660ce428e`
- Web archive (`web.tar.gz`, `3694555` bytes) SHA-256: `b7412bc75482f162bddee89879be5ca3eb2c6fbf790c256c57007281eb6e17fa`
- Release `manifest.json` SHA-256: `1b8fceca5fe92e51dd75867193f102cfd20e88b848ebed1f7dcec3b903a221a6`
- Public `index.html` SHA-256: `6906f2d986195f15af48dcfb6e3d30efb72cd456a957cb13512e80aecb31cf29`
- Public `sw.js` SHA-256: `bddadef36f31bcfd54c38bd5e30d47a78ede00e7efc94480dc4acec93d940bfe`

## Verification

- Backend unit & audit tests (`test_content_audit.py`, `test_content_audit_cli.py`, `test_publication_quality.py`, `test_difficulty_content.py`, `test_admin_content_ai.py`, `test_batch_revision_review.py`): 102/102 passed.
- Web lint (`cd web && npm run lint`) & Web build (`cd web && npm run build`): passed cleanly (0 errors).
- Playwright suites (`tests/changelog.spec.ts`, `tests/admin.spec.ts`, including 375px mobile overflow checks): 59/59 passed.
- Local & server isolated `--network none` smoke (`release_v02714_smoke.py`): passed (`{"status": "ok", "version": "0.27.14", "health": {"status": "ok", "version": "0.27.14"}, "replacements_preview_verified": true}`).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.14"}`.
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.27.14"` with `0.27.14` as the newest item.
  - `GET /` and `GET /sw.js` -> `200`, SHA-256 matched `manifest.json`.
  - `HEAD /downloads/ota/easyspeak-ota-0.27.14.zip` -> `200` (`3718400` bytes).
  - `HEAD /downloads/easyspeak-latest.apk` -> `200` (`8373388` bytes).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261207-084010
umask 022
python3 release_v02714.py rollback \
  --release 20261207-084010 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
