# v0.28.24 - Simplified Settings Page and Check-In Reminder Modal - 20261216-203100

Date: 2026-12-16 20:31:00 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.23"}`
- Version: **0.28.23 -> 0.28.24** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `5a342d8` (`5a342d8630417e4d5b15b29194663ae86f3fe552`)
- Web release identity: `20261216-203100`; changelog label `2026-12-16 20:31:00` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-16T12:39:10.944600246Z` (`2026-12-16 20:39:10` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.24"}`

## Shipped changes

- **Settings page visual & copy cleanup (`web/src/pages/Settings.tsx`, `web/src/components/ReminderSettingsModal.tsx`, `web/src/styles/experience.css`)**:
  - Removed `AI 对话纠错方式` and `对话页显示「AI 译文」开关` from `/settings`, keeping correction mode selection on the pre-call setup panel.
  - Collapsed inline check-in reminder controls into a single compact `打卡提醒` status row opening `ReminderSettingsModal` (portal dialog handling master switch, 09:00 / daily streak / AI practice switches, preset + custom times, denied-permission link, and test notification delivery).
  - Removed static placeholder hints on `推送难度` and `意见反馈`, aligned 16px leading icons across rows, and moved `退出登录` into `.settings-footer` at the bottom of `/settings` above `.version-info`.
- **Unconditional `AI 译文` toggle (`web/src/pages/Conversation.tsx`, `web/src/pages/ConversationHistory.tsx`)**:
  - Always render the top-right `AI 译文` toggle on live conversation and history detail views so users who previously hid it via Settings remain able to toggle translations.
- **Release metadata, tests & guarded deploy tooling (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/{changelog,checkin-reminder,conversation-experience-upgrade}.spec.ts`, `deploy/release_v02824.py`, `deploy/release_v02824_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.24`, prepended `0.28.24` changelog entry, updated Playwright specs (including light/dark 360px/390px/1440px overflow, button-clipping, and contrast checks for `/settings` and `ReminderSettingsModal`), and added the single-file guarded release wrapper and `--network none` offline SQLite smoke check.

## Guarded Web + Backend deployment

`deploy/release_v02824.py` deployed the `app/config.py` version patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving server `.env`, database data, and unrelated local files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261216-203100`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261216-193759` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261216-193759`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261216-203100` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261216-203100`
- Candidate image: `sha256:733c9ae864fc5f827264aff2140943aea1a38093796e4c96ab4269f890d3c08f` (`easyspeak-api:achievements-20261216-203100`)
- Rollback image: `sha256:1996f865de55702db5b80a97d65ee6a2979267be1b00d98bcc83d6e407c66b81` (`easyspeak-api:rollback-20261216-203100`)
- Database backup: `5508952` bytes, SHA-256 `10bc7c0433d763a53e951ae6800bc158bb4ff9d51f75726e7501a6571010fa55`
- Verified staged Web permissions (`BAD_DIRS=0`, `BAD_FILES=0`) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.23`, published by admin at `2026-12-16T12:04:17.790786+00:00`, until the administrator fills user-facing release notes and publishes `0.28.24` in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.24.zip`
- Remote upload via `deploy/publish_ota.py ota --version 0.28.24 --min-native-version 0.28.2 --min-native-build 8 --skip-build`
- Size: `4628145` bytes
- SHA-256: `3c1863b587205ff9383b7131c074f169cbe2631cae155f130131fa1b1c7ec086`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.23` (`pending_ota.version = "0.28.24"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`186` precache entries, `6840.37 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `3749` bytes) SHA-256: `23bc5f1fc524b1871e112022226b7cbb6e69ec91afa9a5d1e3c04a4bfb1ce5a8`
- Web archive (`web.tar.gz`, `4603924` bytes) SHA-256: `90d310657de11f72f3cc1d315761d72492ef1ad3b63be4e7b470bc64cde4cb49`
- Release `manifest.json` (`20997` bytes) SHA-256: `df22d96eb0753a16fe0a35f0581947d2160c55689a498db16b0afc677dc850e9`
- Public `index.html` (`3052` bytes) SHA-256: `4a6a14c9212f6bffd5e0fb8d6d651efbfb142005108909a654d47b8e326e6903`
- Public `sw.js` (`15364` bytes) SHA-256: `6b6702475c68a3b6de605d52e170fdddfcecf4ea401637317058949d436e7905`
- Staged OTA archive (`easyspeak-ota-0.28.24.zip`, `4628145` bytes) SHA-256: `3c1863b587205ff9383b7131c074f169cbe2631cae155f130131fa1b1c7ec086`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99 passed** (`1.616s`).
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02824_smoke.py`): passed (`{"status": "ok", "version": "0.28.24", "health": {"status": "ok", "version": "0.28.24"}, "reminder_settings_ok": true, "conversation_preferences_ok": true, "production_database_touched": false}`).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): passed (`0` errors, `7` pre-existing warnings; `186` Workbox precache entries, `6840.37 KiB`).
- Playwright E2E (`tests/checkin-reminder.spec.ts`, `tests/conversation-experience-upgrade.spec.ts`, `tests/feedback.spec.ts`, `tests/audio-email-difficulty.spec.ts`, `tests/mobile-update-modal.spec.ts`, `tests/learn-flow-enhancements.spec.ts`, `tests/changelog.spec.ts`): **108 passed** (`1.0m`, `0` failed), including 6 light/dark 360px/390px/1440px responsive overflow, button-clipping, and contrast checks on `/settings` and open `ReminderSettingsModal`.
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.24"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`15364` bytes) -> `200`, SHA-256 matched local `web/dist`
  - `GET /downloads/ota/easyspeak-ota-0.28.24.zip` -> `200`, `4628145` bytes, SHA-256 `3c1863b587205ff9383b7131c074f169cbe2631cae155f130131fa1b1c7ec086` matched `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.23"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

1. Verify Web behavior on `https://easyspeak.amazingzz.xyz` (`/settings`, `/conversation`, `/conversation/history`).
2. When ready to roll out to mobile users, open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), enter user-facing release notes for `0.28.24`, preview the update dialog, and click **正式发布热更新**.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261216-203100
umask 022
python3 release_v02824.py rollback \
  --release 20261216-203100 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
