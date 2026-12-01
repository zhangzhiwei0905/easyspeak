# v0.23.1 - admin new registered user count badge & highlight - 20261201-094000

Date: 2026-12-01 09:40:00 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.23.0 -> 0.23.1** (PATCH, admin new-user counter badge and highlight).
- Work commit: `ef7044c`.
- Release metadata commit: `fe88d1e`.
- Web release identity: `20261201-094000`; changelog label
  `2026-12-01 09:40:00` Asia/Shanghai.
- Public health after activation:
  `{"status":"ok","version":"0.23.1"}`.

## Shipped behavior

- Persisted admin seen watermark in `app_settings` (`admin.users.last_seen_at`;
  defaults to today 00:00 Asia/Shanghai before the first admin visit).
- Added `GET /api/v1/admin/users/new-summary` and `POST /api/v1/admin/users/mark-seen`,
  and enriched `GET /api/v1/admin/users` with `new_count`, `today_count`,
  `last_seen_at`, and per-user `is_new`.
- Added `+N` badge on the sidebar `用户管理` tab, an in-page new-user highlight
  banner with a one-click `只看新注册` filter, green `新注册` pills on newly
  registered users, and automatic `mark-seen` upon opening the Users tab.

## Guarded deployment

`deploy/release_admin_new_users.py` deployed a scoped 3-file backend patch
(`app/config.py`, `app/routers/admin.py`, `app/schemas/admin.py`) alongside the
rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261201-094000`
- Release state: `releases/achievement-20261201-094000/state.json`
- Previous backend/Web: `backend-20261130-210000` / `web-20261130-210000`
- Current backend/Web: `backend-20261201-094000` / `web-20261201-094000`
- Candidate image:
  `sha256:62c28c7258536ca2c6def3c9edef3b67138038a3dacc721da9c9ae48f4a88472`
- Previous/rollback image:
  `sha256:7d2f82fdfb59c55d2586e4901dd3db710fd5fe82ee8fdad0ac90e0af49d90f7a`
- Rollback tag: `easyspeak-api:rollback-20261201-094000`

## Artifact hashes

- Backend archive SHA-256:
  `39712dc52bc8ea93980f34f3ba33dac2f05906d9086504012844393de60b3bb2`
- Web archive SHA-256:
  `5292d471660981c79e3886c82c5baa1c4dc9e241a95b8febfdcf6c80c8f1dd9c`
- Public index SHA-256:
  `c65876c9fcd64424095af2d785b0277fcb8683be0ea69fedb7a5ff451ebee3b3`
- Public service worker SHA-256:
  `25bb8528a5e2a27a9815d7d278eb066df0c22d2e29e5de3a2ec714999a280987`
- Public main JS (`assets/index-Bc7w4X2x.js`) SHA-256:
  `c30c104eb142788596465b56e75ee4cbbee762ece0e5bb1cf2f9a143a274efc4`
- Database backup: `database.dump`, 682413 bytes, SHA-256
  `1b012fc7a5fc7a7be56beacfa802d1128588c8de569bf281fd9f97796db5f40d`.

## Verification

- Backend pytest (`tests/test_admin_new_users.py`, `tests/test_batch_revision_review.py`): 3/3 passed.
- Playwright (`tests/admin.spec.ts` 7/7 passed, `tests/changelog.spec.ts` 24/24 passed).
- Isolated candidate-image smoke passed with production database untouched.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` → `{"status":"ok","version":"0.23.1"}`.
  - Public `/`, `/sw.js`, and `/assets/index-Bc7w4X2x.js` matched manifest SHA-256 byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261201-094000
umask 022
python3 release_admin_new_users.py rollback \
  --release 20261201-094000 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
