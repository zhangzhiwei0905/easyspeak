# v0.28.13 - iOS Direct APNs Push, Feedback Reply Push & Remove iOS Local Notifications - 20261210-102159

Date: 2026-12-10 10:21:59 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.12"}`
- Version: **0.28.12 -> 0.28.13** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `7ed9e72` (`7ed9e72cdbdbc49670c7d5acd31c8b51832ab246`)
- Web release identity: `20261210-102159`; changelog label `2026-12-10 10:21:59` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-10T02:35:29.289796496Z` (`2026-12-10 10:35:29` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.13"}`
- iOS Xcode project version: `MARKETING_VERSION = 0.28.13`, `CURRENT_PROJECT_VERSION = 9` (ready for TestFlight archive)

## Shipped changes

- **Server-side direct Apple APNs HTTP/2 push (`backend/requirements.txt`, `backend/app/utils/apns.py`, `backend/app/utils/push_notifications.py`, `backend/app/main.py`, `backend/app/models/user.py`, `backend/app/routers/user.py`, `backend/app/schemas/user.py`, `backend/app/routers/admin.py`, `backend/app/schemas/checkin.py`, `backend/app/utils/reminder_plan.py`)**:
  - Added `h2==4.1.0` for `httpx.Client(http2=True)` direct delivery to Apple APNs (`api.push.apple.com` / `api.sandbox.push.apple.com`) using `.p8` ES256 JWT provider authentication (`50`-minute cache with `ExpiredProviderToken` retry and `410`/`400` invalid token deactivation).
  - Added `user_push_tokens` table (`UserPushToken`) and nullable `delivery_channel` + unique `dispatch_key` columns on `user_notification_logs` via idempotent startup migration (`_ensure_notification_push_columns()`).
  - Added `/api/v1/user/push-token`, `/api/v1/user/push-token/unregister`, and `/api/v1/user/push-token/test` endpoints, `UserPushToken` cleanup in `delete_user`, and 30-second background scheduler loop (`apns_reminder_loop`) evaluating real-time DB check-in and AI conversation state at `09:00` and each user's `evening_nudge_time`.
- **Real-time admin feedback reply APNs push (`backend/app/routers/feedback.py`, `backend/app/utils/push_notifications.py`)**:
  - Triggered `notify_user_feedback_reply` via FastAPI `BackgroundTasks` after `db.commit()` on admin reply, accept, and reject actions, deep-linking to `/settings?feedback=<id>` independently of daily reminder toggles.
- **iOS pure APNs shell & removal of iOS local notifications (`capacitor.config.ts`, `ios/App/*`, `web/src/lib/native.ts`, `web/src/lib/reminders.ts`, `web/src/lib/auth.ts`, `web/src/lib/nativeAudio.ts`, `web/src/pages/Settings.tsx`, `web/src/types/api.ts`)**:
  - Added `@capacitor/push-notifications@8.1.3` with `App.entitlements` (`aps-environment`), `AppDelegate.swift` token forwarding and startup `removeAllPendingNotificationRequests()` cleanup, and `NativeAudioPlugin.getApnsEnvironment`.
  - Restricted `ios.includePlugins` to exclude `@capacitor/local-notifications` (`Package.swift` / `capacitor.config.json`), removed all iOS `LocalNotifications` listeners, permissions, scheduling, and local fallback paths in the frontend, while leaving Android (`android/`, `android.includePlugins`, 7-day local scheduling) completely untouched.

## Guarded Web + Backend deployment

`deploy/release_v02813.py` deployed the 13-file backend patch (including `requirements.txt` for `h2==4.1.0`) alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261210-102159`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261210-102159/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261209-200624` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261209-200624`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261210-102159` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261210-102159`
- Candidate image: `sha256:fcb09dfa92a177f99ceba37c9a69e2824eebd6de1044d00ab5cb0dbe4016a705` (`easyspeak-api:achievements-20261210-102159`)
- Rollback image: `sha256:384c4801b57e9b574492384887ba9fc34cdd4046c07303bd494d69146b29bbcf` (`easyspeak-api:rollback-20261210-102159`)
- Database backup: `database.dump`, `3626326` bytes, SHA-256 `b5476f1874cc03e260d22d1091daed87b8e4bf54347651f84a5c95cbd4567dd7`
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink restored.

## Mobile OTA draft staging (`pending_ota` only)

The rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.12` until the administrator edits user-facing release notes and clicks「正式发布热更新」in Admin「系统设置 → 热更新发布」; iOS native APNs support also requires an Xcode Archive / TestFlight build of `0.28.13 (9)`):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.13.zip`
- Size: `4583120` bytes
- SHA-256: `80becb37b904b4efae67f3a857b0c510b5ef3ecad84070859b52094c5faebd82`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.12` (`pending_ota.version = "0.28.13"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`183` Workbox precache entries, `6670.66 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `62451` bytes) SHA-256: `d3fe49a3c9446f9d005fbbe51093041a6beab057ef8f42aabe4004eaeb15cf3c`
- Web archive (`web.tar.gz`, `4557116` bytes) SHA-256: `db429715e9427e1c4f2ca709d93b5d292040dbfaec6b4f97dedfa62279022c68`
- Release `manifest.json` (`21802` bytes) SHA-256: `047f9bc011f1b427006f3f47f0196742f1178a08cdc1a321fb517aa449bf7b44`
- Public `index.html` (`3044` bytes) SHA-256: `4d80360909be5d0df57d7e9c00272be30db0e1dec4be101225af738f8cc4a939`
- Public `sw.js` (`15172` bytes) SHA-256: `3bf4cc66c9d262c100227f30072b437c306cd62941a0e18a1718e80c896e590e`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote isolated `--network none` smoke (`release_v02813_smoke.py` inside `easyspeak-api:achievements-20261210-102159`): passed (`{"status": "ok", "version": "0.28.13", "h2_installed": true, "apns_verified": true, "feedback_push_verified": true}`).
- Backend pytest (`test_apns_push`, `test_reminder_plan`, `test_feedback`, `test_admin_users`, `test_publication_quality`): **68/68 passed**.
- Web lint (`npm --prefix web run lint`, 206 files, 0 errors, 6 pre-existing warnings), `npm run build:mobile && npx cap sync`, `npm --prefix web run build`, and `plutil -lint`: all passed; `android/` workspace clean (`ANDROID_CLEAN`).
- Playwright E2E (`tests/changelog.spec.ts`, `tests/checkin-reminder.spec.ts`, `tests/feedback.spec.ts`): **70/70 passed** (`13.2s`).
- Live container & PostgreSQL verification on `aliyun`:
  - `h2 == "4.1.0"`, `is_apns_configured() == True`, `user_push_tokens` table present, `user_notification_logs.delivery_channel` & `dispatch_key` present, clean Uvicorn startup logs.
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.13"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`15172` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.12"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261210-102159
umask 022
python3 release_v02813.py rollback \
  --release 20261210-102159 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
