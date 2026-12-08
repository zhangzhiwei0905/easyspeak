# v0.28.8 - Cross-Platform Reminder Isolation, Delivered Backfill, AI Practice Suppression & Cross-Device Draft Sync - 20261208-211215

Date: 2026-12-08 21:12:15 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.7"}`
- Version: **0.28.7 -> 0.28.8** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `ac81ca8`
- Web release identity: `20261208-211215`; changelog label `2026-12-08 21:12:15` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-08T13:15:11.396707157Z` (`2026-12-08 21:15:11` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.8"}`

## Shipped changes

- **Platform-isolated reminder scheduling (`backend/app/utils/reminder_plan.py`, `web/src/lib/reminders.ts`, `web/src/App.tsx`)**:
  - Scoped `cancel_future_user_notifications(..., platform=None)` by platform and skipped empty Web `reminder-sync` overwrites so opening Web or `/admin` on the same account never wipes iOS/Android future `scheduled` rows or `reminder_permission = "granted"`.
  - Skipped `syncReminderSchedule()` during `/admin` startup and visibility resume.
- **Pop-up delivered notification recording & Admin timeline polish (`backend/app/schemas/checkin.py`, `backend/app/routers/checkin.py`, `web/src/lib/native.ts`, `web/src/lib/reminders.ts`, `web/src/pages/Admin.tsx`, `web/src/styles/admin.css`)**:
  - Added `delivered_items` and `preserve_schedule` on `POST /api/v1/checkin/reminder-sync` with ±15-minute deduplication to immediately record popped/delivered notifications (`delivered`) without disturbing future schedules.
  - Added `localNotificationReceived` listener alongside `localNotificationActionPerformed` and `getDeliveredNotifications` backfill in Capacitor native builds.
  - Enhanced Admin Users table & Detail dialog with permission-aware empty-state hints (`系统权限未开启` / `暂无已送达通知` / `待客户端更新同步`), kind-colored left accent bars, 「最新」/「上一条」 sequence badges, 2-line clamping, and full hover tooltips.
- **Same-day AI conversation suppression (`backend/app/utils/reminder_plan.py`, `web/src/pages/Conversation.tsx`)**:
  - Computed `practiced_ai_today` from same-day `ConversationSession` records to omit tonight's `ai_practice` notification, and triggered `syncReminderSchedule({ force: true })` right after conversation settlement or `keepalive` teardown.
- **Cross-device in-progress learning draft sync (`backend/app/models/learn_session.py`, `backend/app/routers/{learn,daily,admin}.py`, `backend/app/schemas/{learn,daily}.py`, `web/src/lib/{learningPersistence,memoryActivity,api}.ts`, `web/src/pages/LearnSession.tsx`)**:
  - Added `learn_session_drafts` table and `GET`/`PUT`/`DELETE /api/v1/learn/draft` with monotonic `client_saved_at_ms`, `memoryDraft` preservation via `hydrateMemoryActivity`, automatic cleanup on lesson completion or admin user deletion, and conditional `active_draft_type` / `active_draft_updated_at` in `GET /api/v1/daily/today` (`ProgressInfo` `@model_serializer` omits `None` draft keys for backward compatibility).
  - Synced active drafts in `LearnSession.tsx` on 600ms debounce, `pagehide`, `visibilitychange`, and exit confirmation (`keepalive`).
- **Sticky 「已掌握」 button fix (`web/src/pages/LearnSession.tsx`, `web/src/styles/experience.css`)**:
  - Added a 60ms `lastKnownTapRef` guard, item-unique `key`s, and `.blur()` on click, scoped hover styling to `@media (hover: hover) and (pointer: fine)`, and removed mobile tap highlight bleed across consecutive items.

## Guarded Web + Backend deployment

`deploy/release_v0288.py` deployed the 11-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261208-211215`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261208-211215/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261208-190830` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261208-190830`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261208-211215` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261208-211215`
- Candidate image: `sha256:dd487032e42a0f6e7ce77705b5b810af3642dd92bb30a20b83e76b53ff38bdf5` (`easyspeak-api:achievements-20261208-211215`)
- Rollback image: `sha256:210202b9e832857452777c7ac520531557ba1c994d52fdf1603d1d156010e257` (`easyspeak-api:rollback-20261208-211215`)
- Database backup: `database.dump`, `2901680` bytes, SHA-256 `2ac2d5a1eb7e960a7d76910abdbaf0f94cf4e47459b94060671adf5a6fce143f`
- PostgreSQL schema verified on `easyspeak-db-1`: `learn_session_drafts` table present (`client_saved_at_ms bigint NOT NULL`, `uq_learn_draft_owner_content_type` unique constraint).
- Verified `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.7` until the admin edits user-facing release notes and clicks 「正式发布热更新」 in Admin 「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.8.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.8.zip` (`chmod 644`)
- Size: `3760553` bytes
- SHA-256: `6534bab0c4aca7b9aac7e87b3aceeca704556420db473cfc8ea8bf49560c7547`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.7` (`pending_ota.version = "0.28.8"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `0f56c7254d04da305d0a6b60b8a4aceb581df6154272568487fe9f0a63d7a8ae`
- Web archive (`web.tar.gz`) SHA-256: `5acca4d08d21d0c20a08770af694f6e696f2dba0f5af6568da7aa9f604219247`
- Release `manifest.json` SHA-256: `2f7cac8a854551cb76857c3575f531ada51e74433defbfee2cbf4bfba4b4024c`
- Public `index.html` (`3044` bytes) SHA-256: `ccc91e95c1a7e8d31f7454de5d9fbbeca9db718a40619cf346c871cfee6db863`
- Public `sw.js` (`13256` bytes) SHA-256: `8be08c65d85ff226ec23b35364fffda487532c2dbfd3d90c2765db4bc61b709d`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -v`): **99/99 passed**.
- Local & server isolated `--network none` smoke (`release_v0288_smoke.py`): passed (`{"status": "ok", "version": "0.28.8", "reminder_isolation_and_backfill_verified": true, "ai_practice_suppression_verified": true, "cross_device_draft_sync_verified": true}`).
- Web lint (`npm --prefix web run lint`) & Web/Mobile builds (`npm --prefix web run build`, `npm run build:mobile`): 0 errors.
- Playwright E2E `tests/changelog.spec.ts` (post-bump `v0.28.8`): **54/54 passed**; pre-bump functional suites (`test_reminder_plan`, `test_learn_draft_sync`, `test_admin_users`, `test_admin_users_dashboard`, `test_checkin`, `test_memory_activity`, `test_publication_quality`: **99/99 passed**; Playwright `checkin-reminder`, `admin`, `learn-flow-enhancements`, `feedback-and-nav`, `experience`, `conversation`, `achievement-feedback` all passed).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.8"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`13256` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /downloads/ota/easyspeak-ota-0.28.8.zip` -> uploaded and HTTPS SHA-256 verified against `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.7"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261208-211215
umask 022
python3 release_v0288.py rollback \
  --release 20261208-211215 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
