# v0.27.0 - Admin Users operational dashboard - 20261204-093357

Date: 2026-12-04 09:33:57 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.26.2"}`.
- Version: **0.26.2 -> 0.27.0** (MINOR: add operational KPI cards, 14-day interactive trend bar chart, live active streaks, daily check-in completion, and quick filter controls to Admin Users Management).
- Work commit: `8f1e56f`.
- Release metadata commit: `264f437`.
- Web release identity: `20261204-093357`; changelog label `2026-12-04 09:33:57` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-04 09:38:34` Asia/Shanghai (`2026-12-04T01:38:34.440537797Z`).
- Public health after activation: `{"status":"ok","version":"0.27.0"}`.

## Shipped changes

- **Backend (`backend/app/schemas/admin.py`, `backend/app/routers/admin.py`)**:
  - Extended `GET /api/v1/admin/users` with additive `dashboard: AdminUsersDashboard` and per-user `checked_in_today`, `checkin_days`, `active_streak_days`, `active_today`, `active_7d`, and `registered_today` fields.
  - Aggregated registrations (`new_today`, `new_yesterday`, `new_7d`, `new_30d`, `total_users`), daily check-ins aligned with `visible_before()` 09:00 Asia/Shanghai business day (`checked_in_today`, `checked_in_yesterday`, `checked_in_7d_users`, `total_checkin_users`), live active learning streaks via `_calculate_active_streak_days()` (`streak_2_plus_users`, `streak_3_plus_users`, `streak_7_plus_users`, `max_active_streak`), DAU/WAU (`active_today`, `active_yesterday`, `active_7d`), and a 14-day `daily_trend` series in bulk without N+1 queries.
- **Frontend (`web/src/components/AdminUsersDashboard.tsx`, `web/src/pages/Admin.tsx`, `web/src/styles/admin.css`, `web/src/types/admin.ts`)**:
  - Added 4 interactive KPI cards (`新增注册`, `完成打卡`, `连续在学习`, `活跃学习`) and a switchable 14-day trend bar chart (`新增注册` / `完成打卡` / `活跃学习`), responsive down to `360px` in light and dark themes.
  - Added toolbar quick-filter chips, `今日已打卡` row badges, live `active_streak_days` display, and check-in status fields in `UserDetailDialog`.

## Guarded deployment

`deploy/release_admin_users_dashboard_v027.py` deployed the scoped 3-file backend patch alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261204-093357`
- Release state: `releases/achievement-20261204-093357/state.json`
- Previous backend/Web: `backend-20261204-090025` / `web-20261204-090025`
- Current backend/Web: `backend-20261204-093357` / `web-20261204-093357`
- Candidate image: `sha256:764805fc561984613373cf4d9a703f70bc28c80f8eac2bbc07fccd88e4c32531` (`easyspeak-api:achievements-20261204-093357`)
- Previous/rollback image: `sha256:45ad5b50fadfca2de11928f2dc2c1ab08e38820a944deb694c08f84f94aa14c5` (`easyspeak-api:rollback-20261204-093357`)
- Database backup: `database.dump`, `1053510` bytes, SHA-256 `cd717e4d71126b3b83e13c1209215b1f01052614fc1a85f0f96d0d826393808a`

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `148b25178434124e1bdba37fb5f61cf895d45bc2a88f463e487d4521e8ef8451`
- Web archive (`web.tar.gz`) SHA-256: `4cb9a0a03b97b69f961330f768726b6bd6264796efeb5488aa86fd1202c4af3c`
- Public `index.html` SHA-256: `e93ddec42eafa99618b19126cfa42e540b71d7b7c8e101990fb32d88a491e888`
- Public `sw.js` SHA-256: `dc9a1eddba3a1b292e0d9f82000213d87802c7dfebe0581924101292db04e318`
- Public main JS (`assets/index-FVGsYzDg.js`) SHA-256: `a342fae7f5b0556aa247f37fe0045842db763660e796c04a52fca5a628cb4058`
- Public main CSS (`assets/index-Cn4DLixB.css`) SHA-256: `9404cc73259fdc2b5ffcb22f4093a32c2dccda31650f7038a20b5648249aa962`

## Verification

- Backend unit tests (`test_admin_users_dashboard`, `test_difficulty_content`): 10/10 OK.
- Web lint/build (`cd web && npm run lint && npm run build`): 0 lint errors, clean build.
- Playwright (`tests/changelog.spec.ts`, `tests/admin.spec.ts`, `tests/admin-workspace.spec.ts`): 54/54 passed.
- Isolated candidate-image smoke (`admin_users_dashboard_v027_release_smoke.py`) passed on server (`{"status": "ok", "version": "0.27.0"}`).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.0"}`.
  - Public `/`, `/sw.js`, `/assets/index-FVGsYzDg.js`, and `/assets/index-Cn4DLixB.css` returned `200` and matched manifest SHA-256 byte-for-byte.
  - Live `GET /api/v1/admin/users` returned `200` with `dashboard` (`total_users=155`, `new_today=23`, `new_7d=151`, `checked_in_today=0`, `checked_in_yesterday=3`, `total_checkin_users=4`, `active_today=1`, `active_7d=19`, `trend_days=14`).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261204-093357
umask 022
python3 release_admin_users_dashboard_v027.py rollback \
  --release 20261204-093357 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
