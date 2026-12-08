# v0.28.7 - Priority Check-In Reminders, Minimal Preference Guide & Admin Notification Insights - 20261208-190830

Date: 2026-12-08 19:08:30 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.6"}`
- Version: **0.28.6 -> 0.28.7** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `91032e0`
- Web release identity: `20261208-190830`; changelog label `2026-12-08 19:08:30` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-08T11:13:05.384040669Z` (`2026-12-08 19:13:05` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.7"}`

## Shipped changes

- **Minimal user-controlled notification preference guide & OS settings bridge (`web/src/components/NotificationGuideModal.tsx`, `web/src/components/CheckInReminderCard.tsx`, `web/src/App.tsx`, `web/src/pages/Settings.tsx`, `web/src/lib/nativeAudio.ts`, `ios/App/App/SceneDelegate.swift`, `android/app/src/main/java/xyz/amazingzz/easyspeak/NativeAudioPlugin.java`)**:
  - Removed the cold-launch 600ms naked OS notification auto-prompt; native apps now present a minimal two-control preference guide (`接收通知提醒` on/off + `通知打卡时间` presets/custom `HH:MM`) after authentication and onboarding without overriding explicit user opt-outs.
  - Added `NativeAudio.openNotificationSettings` across iOS and Android (with `app-settings:` / Android intent fallback for existing `0.28.2 (8)` shells) so users can jump directly to system notification settings whenever OS permission is denied.
- **Fixed 09:00 uniform daily theme push & priority-based personal check-in / AI practice reminders (`backend/app/utils/reminder_plan.py`, `web/src/lib/reminders.ts`)**:
  - Decoupled the fixed `09:00` daily theme notification (shared canonical day theme across all tiers, uniform copy without per-user reward numbers) from the user's personal reminder time (`evening_nudge_time`).
  - Replaced static 7-day evening streak duplication and colliding 20:00 comeback alerts with priority-ordered personal reminders at the user's configured time: (1) post-check-in AI Scenario Practice invitation (`/conversation`) when today is checked in and AI conversation has not yet been practiced today; (2) multi-day offline / missed-streak gentle comeback nudges scaled by actual missed days; (3) true cross-week consecutive check-in streak protection unaffected by Monday weekly reward resets; (4) standard daily check-in reminder.
- **Device schedule sync & Admin User Management notification visibility (`backend/app/models/user.py`, `backend/app/main.py`, `backend/app/routers/{checkin,user,admin}.py`, `backend/app/schemas/{checkin,user,admin}.py`, `web/src/pages/Admin.tsx`, `web/src/components/AdminUsersDashboard.tsx`)**:
  - Added `user_notification_logs` and additive `users` columns (`morning_reminder_enabled`, `ai_practice_reminder_enabled`, `reminder_prompted_at`, `reminder_permission`) plus `POST /api/v1/checkin/reminder-sync` and child cascade cleanup in `DELETE /api/v1/admin/users/{user_id}`.
  - Added `开启学习通知` dashboard counter, `已开通知` quick filter, and per-user notification preference tags plus the **2 most recent delivered notifications** (timestamp, type tag, title, and body) in both the Admin Users table and User Detail modal, hiding all notification content whenever a user has disabled notifications.

## Guarded Web + Backend deployment

`deploy/release_v0287.py` deployed the 11-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261208-190830`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261208-190830/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261208-144930` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261208-144930`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261208-190830` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261208-190830`
- Candidate image: `sha256:210202b9e832857452777c7ac520531557ba1c994d52fdf1603d1d156010e257` (`easyspeak-api:achievements-20261208-190830`)
- Rollback image: `sha256:4c0a5f06d4fd42a51d6ff054a71a167871533758fd9cdc967a15c1e2e8777277` (`easyspeak-api:rollback-20261208-190830`)
- Database backup: `database.dump`, `2840602` bytes, SHA-256 `10c8cb8d54fdb71c250a225934b2298bb47e5c942dfd296f5dd293a7ec164eb0`
- PostgreSQL schema verified on `easyspeak-db-1`: `user_notification_logs` table present and all 4 new `users` columns (`morning_reminder_enabled`, `ai_practice_reminder_enabled`, `reminder_prompted_at`, `reminder_permission`) confirmed.
- Verified `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.6` until the admin edits user-facing release notes and clicks 「正式发布热更新」 in Admin 「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.7.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.7.zip` (`chmod 644`)
- Size: `3758303` bytes
- SHA-256: `3e077f43dec2c399a80e794a8ac178c2858c94088c75f5005eab073efd15117a`
- Compatibility baseline: `min_native_version = "0.26.1"`, `min_native_build = 4`, `mandatory = false`
- Live OTA preserved untouched: `0.28.6` (`pending_ota.version = "0.28.7"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `435590fc57cb237070296532645a35398904ba776b80f5841af95802c9d41f17`
- Web archive (`web.tar.gz`) SHA-256: `c8812af674e7f3eef0ea76d43d5f68af4cebb1099ef8178311d85cd1e80933a0`
- Release `manifest.json` SHA-256: `3e0a8506b54f3013f44c0cef66133152a529cc2d9cb472c1075ab7f986a71ff7`
- Public `index.html` (`3044` bytes) SHA-256: `268d14d0f079fa3c720ecd372cbc7289afc53fc20de9c5a1ba4048b7422e8969`
- Public `sw.js` (`13256` bytes) SHA-256: `f5b6c39db6e3361fe3181e97843c60157709e82b6d329977a47a6d6be71d95d6`

## Verification

- Backend unit suites (`test_reminder_plan`, `test_admin_users`, `test_admin_users_dashboard`, `test_checkin`, `test_admin_new_users`, `test_publication_quality`, `test_app_release`): **75/75 passed**.
- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -v`): **99/99 passed**.
- Local & server isolated `--network none` smoke (`release_v0287_smoke.py`): passed (`{"status": "ok", "version": "0.28.7", "health": {"status": "ok", "version": "0.28.7"}, "reminder_plan_and_sync_verified": true, "admin_recent_two_and_disabled_hide_verified": true}`).
- Web lint (`cd web && npm run lint`) & Web/Mobile builds (`npm run build`, `npm run build:mobile`): 0 errors.
- Playwright E2E suites (`tests/changelog.spec.ts`, `tests/checkin-reminder.spec.ts`, `tests/admin.spec.ts`, including 375px mobile overflow verification): **75/75 passed**.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.7"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`13256` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /downloads/ota/easyspeak-ota-0.28.7.zip` -> `200` (`3758303` bytes, SHA-256 matched `pending_ota`)
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.6"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261208-190830
umask 022
python3 release_v0287.py rollback \
  --release 20261208-190830 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
