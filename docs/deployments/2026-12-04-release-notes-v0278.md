# v0.27.8 - Clickable Settings Version & Public OTA Release Notes - 20261204-184919

Date: 2026-12-04 18:49:19 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.7"}`.
- Version: **0.27.7 -> 0.27.8** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: make Settings 「当前版本」 clickable to view admin-authored OTA release notes starting from `v0.27.7` via `GET /api/v1/app/release-notes`).
- Work commit: `873909c`.
- Release metadata commit: `e39d82d`.
- Web release identity: `20261204-184919`; changelog label `2026-12-04 18:49:19` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-04 18:52:31` Asia/Shanghai (`2026-12-04T10:52:31.253834888Z`).
- Public health after activation: `{"status":"ok","version":"0.27.8"}`.

## Shipped changes

- **Backend public OTA release notes API (`backend/app/schemas/app_release.py`, `backend/app/routers/app_release.py`)**:
  - Added `MIN_PUBLIC_RELEASE_NOTE_VERSION = "0.27.7"`, `OtaReleaseNoteEntry`, `AppReleaseNotesResponse`, and optional `release_notes_history` on `AppReleaseConfig`.
  - Added public read-only `GET /api/v1/app/release-notes` (`Cache-Control: no-store`), filtering out versions `< 0.27.7` and unpublished `pending_ota` drafts, ordered newest first, with backward compatibility for live configs that do not yet carry `release_notes_history`.
  - Updated `publish_pending_ota`, `update_admin_app_release`, and `rollback_ota_release` to synchronize `release_notes_history` on publish, live note edits (preserving history when `PUT` omits `release_notes_history`), and rollback.
- **Settings clickable version & modal (`web/src/components/ReleaseNotesSheet.tsx`, `web/src/lib/releaseNotes.ts`, `web/src/components/MobileUpdateModal.tsx`, `web/src/pages/Settings.tsx`, `web/src/styles/experience.css`, `web/src/types/api.ts`)**:
  - Shared `parseReleaseNoteLines` helper between `MobileUpdateModal` and `ReleaseNotesSheet`.
  - Converted Settings 「当前版本」 row into a clickable button opening `<ReleaseNotesSheet />`（「版本更新记录」）, displaying published OTA notes from `v0.27.7` onward, publish timestamps, mandatory tags, and an empty state if no notes >= `v0.27.7` exist.

## Guarded Web + Backend deployment

`deploy/release_notes_v0278.py` deployed the 3-file backend patch (`app/config.py`, `app/routers/app_release.py`, `app/schemas/app_release.py`) alongside the rebuilt Web/PWA bundle while preserving live PostgreSQL `app.mobile_release` intact.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261204-184919`
- Release state: `releases/achievement-20261204-184919/state.json`
- Previous backend/Web: `backend-20261204-180909` / `web-20261204-180909`
- Current backend/Web: `backend-20261204-184919` / `web-20261204-184919`
- Candidate image: `sha256:b62a419818953bc7a73aa00c38c9f488bb7590c5830bc8accb4b5447e1753162` (`easyspeak-api:achievements-20261204-184919`)
- Previous/rollback image: `sha256:2af9633e487d37edc277596f1669af1b365f4f0135367f553a284ea701fc5172` (`easyspeak-api:rollback-20261204-184919`)
- Database backup: `database.dump`, `1391092` bytes, SHA-256 `cba875a5040ad3216632fdaf068344a0398b7994d12f04f4ddd1dc2c367cf98d`.
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` immediately after `activate-web`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `6fa9cc43f49602e72c6dddca7b0d0870752ace457671b452f5e184693e7d18a8`
- Web archive (`web.tar.gz`) SHA-256: `2293ddf26b5fdeb0d0bf9ae58885a1d11425af06368e566594bdffe5d2c87a42`
- Release `manifest.json` SHA-256: `2b721715b2bbce74353848e8977542398dd83cfc4d72e38f85b7fbc46f231f8d`
- Public `index.html` SHA-256: `a6b7d6555d5a8cb469e4ee332d16f63d829e5f33206a07142caebdffe5908580`
- Public `sw.js` SHA-256: `db6eda77d96b92ef2aadd366bca2980288fbefa12de6607ad0bca25fba4cecdf`
- Public main JS (`assets/index-s7__6qcc.js`) SHA-256: `fb714d408347158e1b90a81d030b0ae14f0941f72fdae9020bdc4438d96e27b6`
- Public main CSS (`assets/index-BtM-VH9Q.css`) SHA-256: `8dd3a81b58fab06dcb4220247853769df928b73f7ed2a0dda3ecb8090906d5be`

## Verification

- Backend unit tests (`test_app_release.py`, `test_feedback.py`): 11/11 passed.
- Web lint (`cd web && npm run lint`) & Web build (`cd web && npm run build`): passed cleanly.
- Playwright pre-release suites (`tests/changelog.spec.ts`, `tests/mobile-update-modal.spec.ts`, `tests/admin.spec.ts`): 52/52 passed.
- Local & server isolated `--network none` smoke (`release_notes_v0278_smoke.py`): passed (`{"status": "ok", "version": "0.27.8", "health": {"status": "ok", "version": "0.27.8"}, "release_notes_flow": true}`).
- Staged Web release permission audit: clean empty output.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status": "ok", "version": "0.27.8"}`.
  - `GET /api/v1/app/release-notes` -> `200` (`Cache-Control: no-store`), `min_version: "0.27.7"`, returning live published `v0.27.7` OTA notes (`published_at: 2026-12-04T10:39:33.483106+00:00`) with zero pre-`0.27.7` leakage.
  - `GET /api/v1/app/update-check?platform=ios&native_version=0.26.1&native_build=5&bundle_version=0.27.6` -> `200`, `action: "ota_update"`.
  - `GET /downloads/ota/easyspeak-ota-0.27.7.zip` -> `200`, `3709301` bytes matching SHA-256 `6e99349259caaab838fab4c1664a0b9c458dd2162717c93339c2598e66c28a67`.
  - Public `/`, `/sw.js`, and all 22 referenced assets matched `manifest.json` SHA-256 byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261204-184919
umask 022
python3 release_notes_v0278.py rollback \
  --release 20261204-184919 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
