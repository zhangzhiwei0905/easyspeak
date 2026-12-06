# v0.27.12 - User Platform Tracking & AI Conversation Duration in Admin Users - 20261206-213832

Date: 2026-12-06 21:38:32 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.11"}`.
- Version: **0.27.11 -> 0.27.12** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: track user registration platform and study platform usage via `X-Client-Platform` + Capacitor `Origin`/UA fallback, aggregate AI conversation consumed duration & settled sessions per user, and surface platform distribution/filters + AI conversation duration in Admin 「用户管理」).
- Work commit: `5b78e68`.
- Web release identity: `20261206-213832`; changelog label `2026-12-06 21:38:32` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-06 21:43:28` Asia/Shanghai (`2026-12-06T13:43:28.050442367Z`).
- Public health after activation: `{"status":"ok","version":"0.27.12"}`.

## Shipped changes

- **Client platform detection & study tracking (`backend/app/utils/client_platform.py`, `backend/app/models/user.py`, `backend/app/main.py`, `backend/app/routers/auth.py`, `backend/app/routers/sms_auth.py`, `backend/app/routers/email_auth.py`, `web/src/lib/api.ts`)**:
  - Injected `X-Client-Platform` (`ios` / `android` / `web`) across all frontend `authorizedRequest` calls in `web/src/lib/api.ts`.
  - Added backend fallback detection for older mobile app builds without `X-Client-Platform` using `Origin` (`capacitor://localhost` -> `ios`, `https://localhost`/`http://localhost` + Android/iOS UA tokens) and browser `User-Agent`.
  - Added nullable columns `register_platform`, `last_study_platform`, and `study_platforms` to `users` via idempotent startup migration (backfilling `web_owner` to `web`; leaving other historical accounts as `NULL` -> 「历史未知」).
  - Recorded `register_platform` on user creation across `sms_login`, `email_login`, `web_login`, and `wx_login`, and idempotently recorded `last_study_platform` + ordered `study_platforms` in `get_current_user` for study `POST` actions (`learn`, `review`, `quiz`, `memory/checkpoint`, `speaking`, `conversation`) without writing on read-only `GET` endpoints.
- **Admin 「用户管理」 platform & AI conversation analytics (`backend/app/schemas/admin.py`, `backend/app/routers/admin.py`, `web/src/types/admin.ts`, `web/src/components/AdminUsersDashboard.tsx`, `web/src/pages/Admin.tsx`, `web/src/styles/admin.css`)**:
  - Extended `GET /api/v1/admin/users` (reusing `UserQuota.consumed_seconds` + one grouped `ConversationSession` count query to stay O(1)) to return per-user `register_platform`, `last_study_platform`, `study_platforms`, `conversation_seconds`, and `conversation_sessions`, plus dashboard totals (`register_platform_counts`, `study_platform_counts`, `total_conversation_seconds`, `conversation_users`).
  - Added the 「端来源与 AI 对话统计」 strip in `AdminUsersDashboard.tsx`, platform & AI usage columns in the Users table, quick filter chips (`iOS`, `Android`, `Web`, `用过 AI 对话`), and detail dialog KPIs while keeping 360px mobile layout free of horizontal overflow.

## Guarded Web + Backend deployment

`deploy/release_v02712.py` deployed the 9-file backend patch (`app/config.py`, `app/main.py`, `app/models/user.py`, `app/routers/admin.py`, `app/routers/auth.py`, `app/routers/email_auth.py`, `app/routers/sms_auth.py`, `app/schemas/admin.py`, `app/utils/client_platform.py`) alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261206-213832`
- Release state: `releases/achievement-20261206-213832/state.json`
- Previous backend/Web: `backend-20261205-123836` / `web-20261205-123836`
- Current backend/Web: `backend-20261206-213832` / `web-20261206-213832`
- Candidate image: `sha256:46e54a057e6380e3c0cc1691859df1172d36a6055ac2c3f0df84ec00f13a0b42` (`easyspeak-api:achievements-20261206-213832`)
- Previous/rollback image: `sha256:27e9aacc73026a689537b6a3a28434461316fbd75e87200237c8df717d977792` (`easyspeak-api:rollback-20261206-213832`)
- Database backup: `database.dump`, `2057400` bytes, SHA-256 `455dd29e51048e1e7800829df0a31c51316f6cbed651e2678ac7cb8364b31470`.
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Staged Mobile OTA Draft (`pending_ota` for `v0.27.12`)

- Built via `npm run build:mobile` and staged as `pending_ota` (live `ota` preserved at `v0.27.11`):
  - Bundle URL: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.12.zip`
  - Size: `3714510` bytes
  - Bundle SHA-256: `d3375be046f15c092d180a56ef7a06d8c71cc6552f1d633b5f557a8ed3440ebc`
  - Gate: `min_native_version = 0.26.1`, `min_native_build = 4`, `mandatory = false`
- Live Android APK link preserved at `v0.27.11` (`https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk`, `8373388` bytes, SHA-256 `6d9f774cadb6a4de290a56376703c8e6399a3e0ca7c04f9418f071383d16dd6d`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `d6ed29d3f495db2f49e0217d9dc4d10938dbd9a109d1808e812b16b35e5e585d`
- Web archive (`web.tar.gz`) SHA-256: `8101a932712f6f4273b2c539d69ae8cd0af13882d9e83bccc82488e16a20c115`
- Release `manifest.json` SHA-256: `e605bebee6124c8a31ad39a8ca17f821b770cfd037f439612277438c5d74d2ad`
- Public `index.html` SHA-256: `14338d08bafb415b8cc41aed85df4a890480c6d17560bbaebf9e0abe4ce1b716`
- Public `sw.js` SHA-256: `4be2543bbdc845cd1d4c068d057445f60f46f0320ffc3a3e6c28b1d5a755fe0c`
- Public main JS (`assets/index-jo6rFJGM.js`) SHA-256: `5f25585c53b2cd7e1b3ee2f0fccc573c0034a443a8c3e337d553e681ebc4d71c`
- Public main CSS (`assets/index-BtM-VH9Q.css`) SHA-256: `8dd3a81b58fab06dcb4220247853769df928b73f7ed2a0dda3ecb8090906d5be`

## Verification

- Backend unit tests (`test_admin_users.py` 12, `test_admin_users_dashboard.py` 4, `test_admin_new_users.py` 1, `test_auth_web_login.py` 4, `test_difficulty_content.py` 8, `test_speaking.py` 17): 46/46 passed.
- Web lint (`cd web && npm run lint`) & Web build (`cd web && npm run build`): passed cleanly.
- Playwright suites (`tests/changelog.spec.ts`, `tests/admin.spec.ts`): 55/55 passed.
- Local & server isolated `--network none` smoke (`release_v02712_smoke.py`): passed.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.12"}`.
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.27.11"`, returning `['0.27.11', '0.27.10', '0.27.9', '0.27.7']` (draft `0.27.12` remains hidden until admin publication).
  - `GET /downloads/ota/easyspeak-ota-0.27.12.zip` -> `200`, `3714510` bytes matching SHA-256 `d3375be046f15c092d180a56ef7a06d8c71cc6552f1d633b5f557a8ed3440ebc`.
  - `GET /downloads/easyspeak-latest.apk` -> `200`, `8373388` bytes matching SHA-256 `6d9f774cadb6a4de290a56376703c8e6399a3e0ca7c04f9418f071383d16dd6d`.
  - Public Web assets (`163` files from `manifest.json`) verified byte-for-byte; server permission audit clean (`[]`).
  - PostgreSQL `users` columns (`register_platform`, `last_study_platform`, `study_platforms`), `web_owner` backfill (`web`), and `admin.list_users` aggregates verified (`total = 315`, `register_platform_counts = {'ios': 0, 'android': 0, 'web': 1, 'unknown': 314}`, `total_conversation_seconds = 12631`, `conversation_users = 33`).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261206-213832
umask 022
python3 release_v02712.py rollback \
  --release 20261206-213832 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
