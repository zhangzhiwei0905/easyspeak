# v0.24.0 - admin direct adjustment of user AI conversation quota - 20261202-170034

Date: 2026-12-02 17:00:34 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.23.1"}`.
- Version: **0.23.1 -> 0.24.0** (MINOR, admin direct user AI conversation quota adjustment).
- Work commit: `2c8b1bb`.
- Release metadata commit: `050b4a0`.
- Web release identity: `20261202-170034`; changelog label
  `2026-12-02 17:00:34` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-02 17:05:14` Asia/Shanghai (`2026-12-02T09:05:14Z`).
- Public health after activation:
  `{"status":"ok","version":"0.24.0"}`.

## Shipped behavior

- Added `admin_adjust_quota` (`QuotaAdjustError`, `kind="admin_adjust"`) in
  `backend/app/utils/quota.py`, supporting both `delta` (increase/decrease in
  seconds) and `set` (exact target balance in seconds) with row-level quota
  locking (`lock_quota`), overdraft/cap validation, and rollback on failed
  validation so uninitialized accounts do not retain an empty `UserQuota` row or
  receive an unintended double 15-minute lazy grant.
- Enriched `GET /api/v1/admin/users` with `quota_initialized` and added
  `POST /api/v1/admin/users/{user_id}/quota` in `backend/app/routers/admin.py`
  and `backend/app/schemas/admin.py`.
- Added `UserQuotaDialog` and `调额` / `调整额度` entry points in the Admin
  Users table and detail dialog (`web/src/pages/Admin.tsx`, `web/src/styles/admin.css`),
  supporting minute presets, live balance preview, optional notes, and lazy-grant
  notices for uninitialized users, plus `admin_adjust` ledger label support in
  `web/src/lib/quota.ts` and `web/src/types/api.ts`.

## Guarded deployment

`deploy/release_admin_quota.py` deployed a scoped 4-file backend patch
(`app/config.py`, `app/routers/admin.py`, `app/schemas/admin.py`,
`app/utils/quota.py`) alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261202-170034`
- Release state: `releases/achievement-20261202-170034/state.json`
- Previous backend/Web: `backend-20261201-094000` / `web-20261201-103300`
- Current backend/Web: `backend-20261202-170034` / `web-20261202-170034`
- Candidate image:
  `sha256:d7de1792764602927e68eb552ae88f7cdf2539b3a40cfeee0d8f637b8df53b97`
- Previous/rollback image:
  `sha256:62c28c7258536ca2c6def3c9edef3b67138038a3dacc721da9c9ae48f4a88472`
- Rollback tag: `easyspeak-api:rollback-20261202-170034`

## Artifact hashes

- Backend archive SHA-256:
  `33897b8a8d3ea9e5ff4bf0695fe76630d532cd75aab027dd7877708716954753`
- Web archive SHA-256:
  `3ceff07637d146a83d344e034dac7d09144595c5d5f3be19cb7d1fa48c3ebb88`
- Public index SHA-256:
  `6cf9c48924a77e503657d769d806fc602e0fdb2c95139553782ea3d015a1467e`
- Public service worker SHA-256:
  `e754a145d2edb80d820c5a7433506b4e35532ca73010bfe6d11e57f76f23f784`
- Public main JS (`assets/index-1Hrdm5ZD.js`) SHA-256:
  `7012fa5bcdae6dc22e18d1399a481c6e5721530689e5e3f36edbaf3d7423b210`
- Database backup: `database.dump`, 711502 bytes, SHA-256
  `cd554b9949be16ab54155806959f03adff6479d9fcaec06c9aa4d88f4e1ced42`.

## Verification

- Backend unittest (`tests/test_admin_users.py`, `tests/test_quota.py`): 35/35 passed.
- Web lint/build (`npm run lint && npm run build`): 0 lint errors, build succeeded.
- Playwright (`tests/admin.spec.ts`, `tests/changelog.spec.ts`): 33/33 passed.
- Isolated candidate-image smoke passed with production database untouched.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` → `200 {"status":"ok","version":"0.24.0"}`.
  - Public `/`, `/sw.js`, and `/assets/index-1Hrdm5ZD.js` returned `200` and matched manifest SHA-256 byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261202-170034
umask 022
python3 release_admin_quota.py rollback \
  --release 20261202-170034 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
