# v0.28.9 - Friendly Theme Intro Notifications, Cross-Platform Delivery Dedupe & Client Version Tracking - 20261209-103906

Date: 2026-12-09 10:39:06 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.8"}`
- Version: **0.28.8 -> 0.28.9** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `caa6948` (`caa6948f104354f6f339a193c1ccebb1b2a93da9`)
- Web release identity: `20261209-103906`; changelog label `2026-12-09 10:39:06` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-09T02:46:35.181749764Z` (`2026-12-09 10:46:35` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.9"}`

## Shipped changes

- **Friendly theme-intro notification copy (`backend/app/schemas/checkin.py`, `backend/app/utils/reminder_plan.py`, `web/src/types/api.ts`, `web/src/lib/reminders.ts`)**:
  - Exposed each planned day's `introduction` on `/api/v1/checkin/reminder-plan` (`ReminderDayPlan.introduction`) using canonical theme introductions without fixed item counts (`5 个`).
  - Updated morning theme, evening un-checked-in nudge, and AI practice notification copy to warmly introduce today's theme rather than hardcoding expression counts.
- **Cross-platform delivery dedupe (`backend/app/utils/reminder_plan.py`, `web/src/lib/reminders.ts`)**:
  - Normalized delivered notification backfill (`sent_at=None` from Android `getDeliveredNotifications()` omitting `extra`, plus pre-`0.28.8` notifications or delayed iOS notification taps) to deduplicate against existing `delivered` logs by Shanghai calendar date + normalized `title` (and `slot_id` when timestamps are adjacent) instead of stamping a new `now` entry at every reopen.
  - Added same-day + normalized-title display deduplication in `load_recent_received_notifications` for Admin inspection, and removed synthetic `new Date().toISOString()` fallback in Web/Capacitor `delivered_items` reporting.
- **Per-user base/OTA/Web version tracking & Admin filters (`backend/app/models/user.py`, `backend/app/main.py`, `backend/app/utils/client_platform.py`, `backend/app/routers/{auth,app_release,admin}.py`, `backend/app/schemas/admin.py`, `web/src/lib/{api,mobileUpdater}.ts`, `web/src/types/admin.ts`, `web/src/components/AdminUsersDashboard.tsx`, `web/src/pages/Admin.tsx`, `web/src/styles/admin.css`)**:
  - Added 7 nullable client version columns on `users` (`last_client_platform`, `client_native_platform`, `client_native_version`, `client_native_build`, `client_ota_version`, `client_web_version`, `client_version_updated_at`) with idempotent startup DDL migration.
  - Reported client headers (`X-Client-Platform`, `X-Client-Native-Version`, `X-Client-Native-Build`, `X-Client-Ota-Version`, `X-Client-App-Version`) on authenticated API calls and `/api/v1/app/update-check` with platform isolation (Web requests never overwrite native/OTA fields).
  - Exposed per-user `client_version` badges (`最新` / `待更新`) and quick summary/filter chips (`底座待更新`, `OTA 待更新`) in Admin「用户管理」.

## Guarded Web + Backend deployment

`deploy/release_v0289.py` deployed the 10-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261209-103906`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261209-103906/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261208-211215` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261208-211215`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261209-103906` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261209-103906`
- Candidate image: `sha256:8a868eef830963b12c73e2bb1373a5e3934cd90d9c37ea022378891bc0a4b830` (`easyspeak-api:achievements-20261209-103906`)
- Rollback image: `sha256:dd487032e42a0f6e7ce77705b5b810af3642dd92bb30a20b83e76b53ff38bdf5` (`easyspeak-api:rollback-20261209-103906`)
- Database backup: `database.dump`, `3228856` bytes, SHA-256 `bfd7a0415d1675264b9a42f8e676f8289de122a4045a9bf8434c724326198ec0`
- PostgreSQL schema verified on `easyspeak-db-1`: `users` table contains `last_client_platform`, `client_native_platform`, `client_native_version`, `client_native_build`, `client_ota_version`, `client_web_version`, `client_version_updated_at`.
- Live duplicate log cleanup on `easyspeak-db-1`: deleted `id = 606` (`openid = 'sms:19903888274'`, `slot_id = 1001`, `title = '今日新主题：邻里相处'`); verified `id = 468` (`2026-12-09 01:00:00` UTC / `09:00:00` Asia/Shanghai, `status = 'delivered'`, `platform = 'android'`) remains the sole `2026-12-09` morning delivered record for `sms:19903888274`.
- Verified `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.8` until the admin edits user-facing release notes and clicks 「正式发布热更新」 in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.9.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.9.zip` (`644`)
- Size: `3762880` bytes
- SHA-256: `b765ecf68a25ea82f6e61a62f6ffa958070ef9d9c2366851b024a4e08df8b260`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.8` (`pending_ota.version = "0.28.9"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `38f50797b5e2cd84786e97141aea789b89ee0013cb5575f4fe06acc1e17038c3`
- Web archive (`web.tar.gz`) SHA-256: `6f98c3749fc8c490135aa404404b92cd2a81f193de8590882637573a3a1bb7fa`
- Release `manifest.json` SHA-256: `94e2576a08cc6dbbad6888d173a0b6ac16f6577d1b4fa462298205f5186b73bf`
- Public `index.html` (`3044` bytes) SHA-256: `757274f6df007c1579c3f2fefc99f903e1f6de15f6a53f5cdc167d42c6ab2adf`
- Public `sw.js` (`13251` bytes) SHA-256: `72655385a32d653a215fb05e9f2b03e003a222876c9af5cfe3d3ece41bde4c1e`

## Verification

- Backend unit suites (`test_reminder_plan`, `test_client_version_tracking`, `test_learn_draft_sync`, `test_admin_users`, `test_admin_users_dashboard`, `test_app_release`, `test_checkin`, `test_memory_activity`, `test_publication_quality`): **108/108 passed**.
- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -v`): **99/99 passed**.
- Local & server isolated `--network none` smoke (`release_v0289_smoke.py`): passed (`{"status": "ok", "version": "0.28.9", "health": {"status": "ok", "version": "0.28.9"}, "theme_intro_verified": true, "delivery_dedupe_verified": true, "client_version_tracking_verified": true}`).
- Web lint (`npm --prefix web run lint`, 0 errors) & Web/Mobile builds (`npm --prefix web run build`, `npm run build:mobile` with `easyspeak.amazingzz.xyz/api/v1` verified in bundle).
- Playwright E2E: `tests/changelog.spec.ts` **55/55 passed** (post-bump `v0.28.9`); `tests/checkin-reminder.spec.ts` + `tests/admin.spec.ts` **28/28 passed**, plus `learn-flow-enhancements.spec.ts` and `experience.spec.ts`.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.9"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`13251` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /downloads/ota/easyspeak-ota-0.28.9.zip` -> `200` (`3762880` bytes), HTTPS SHA-256 `b765ecf68a25ea82f6e61a62f6ffa958070ef9d9c2366851b024a4e08df8b260`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.8"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261209-103906
umask 022
python3 release_v0289.py rollback \
  --release 20261209-103906 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
