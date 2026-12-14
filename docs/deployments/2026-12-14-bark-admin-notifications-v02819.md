# v0.28.19 - Bark Admin Notifications for Registrations & Check-Ins - 20261214-140650

Date: 2026-12-14 14:06:50 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.18"}`
- Version: **0.28.18 -> 0.28.19** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `586c157` (`586c1575cc17dd487b5dc16c83dd7d4965ece373`)
- Web release identity: `20261214-140650`; changelog label `2026-12-14 14:06:50` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-14T06:12:01.60691124Z` (`2026-12-14 14:12:01` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.19"}`

## Shipped changes

- **Bark core utility & env fallback (`backend/app/utils/bark.py`, `backend/app/config.py`, `backend/.env.example`)**:
  - Added Bark settings (`BARK_URL`, `BARK_ENABLED`, `BARK_NOTIFY_REGISTER`, `BARK_NOTIFY_CHECKIN`, `BARK_GROUP`, `BARK_PROXY`) with runtime resolution precedence `database (app_settings bark.*) > env > defaults`.
  - Implemented `validate_bark_url`, `mask_bark_url`, `resolve_bark_config`, `save_bark_config`, `serialize_bark_config`, `is_review_test_openid`, `format_masked_account`, `format_platform_label`, `send_bark_notification`, `schedule_bark_registration_notification`, and `schedule_bark_checkin_notification`.
- **Registration & daily check-in hooks (`backend/app/routers/sms_auth.py`, `backend/app/routers/email_auth.py`, `backend/app/routers/auth.py`, `backend/app/routers/learn.py`)**:
  - Dispatched async Bark background notifications after `db.commit()` when `is_new` is `True` on `sms_login`, `email_login`, `wx_login`, and `web_login`, with masked account identifiers and terminal platform labels while excluding `REVIEW_TEST_PHONE`.
  - Dispatched async Bark background notifications after `db.commit()` in `submit_learn_report` when `grant_learning_checkin` returns a newly created daily check-in (`new_checkin is not None`), reporting masked account, platform, lesson theme/type, streak/reward details, and skipping duplicate same-day completions or review test accounts.
- **Admin Bark API & Console UI (`backend/app/routers/admin.py`, `web/src/components/AdminBarkSettingsPanel.tsx`, `web/src/pages/Admin.tsx`, `web/src/types/admin.ts`, `web/src/styles/admin.css`)**:
  - Added `GET /api/v1/admin/bark/config`, `PUT /api/v1/admin/bark/config`, and `POST /api/v1/admin/bark/test` with masked URL preview (`url_preview`) and draft-URL test push support.
  - Added Admin Console section 「系统配置 → Bark 通知」 for visual Bark URL setup, global/register/check-in toggles, group customization, and one-click test push.
- **Release changelog & guarded deploy tooling (`web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `backend/tests/test_bark.py`, `web/tests/admin.spec.ts`, `deploy/release_v02819.py`, `deploy/release_v02819_smoke.py`)**:
  - Added Bark backend unit/integration tests, Admin Bark Playwright coverage, v0.28.19 changelog entry/assertions, and guarded 7-file release script + isolated `--network none` smoke suite.

## Guarded Web + Backend deployment

`deploy/release_v02819.py` deployed the 7-file backend patch (`app/config.py`, `app/utils/bark.py`, `app/routers/sms_auth.py`, `app/routers/email_auth.py`, `app/routers/auth.py`, `app/routers/learn.py`, `app/routers/admin.py`) alongside the rebuilt Web/PWA bundle (`umask 022`), preserving server environment configuration and database state.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261214-140650`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261214-101906` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261214-101906`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261214-140650` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261214-140650`
- Candidate image: `sha256:bc839170c1b74021ae964a4cde32f13a9c703cfdacd5beced0baa3a17c8ffe4c` (`easyspeak-api:achievements-20261214-140650`)
- Rollback image: `sha256:c7e1b59ffd474ab9e1f4db80a8dab1f9d86c8a0964d0e08b7b9b522a8c928660` (`easyspeak-api:rollback-20261214-140650`)
- Database backup: `4806087` bytes, SHA-256 `c2fa0abb4e010fd717b5bcc17d23c58b4648dd8e40c6d60349e357ada5607a83`
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty -> `WEB_PERMS_OK`) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.18` until the administrator fills user-facing release notes and publishes in Admin 「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.19.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.19.zip` (`chmod 644`)
- Size: `4597951` bytes
- SHA-256: `cc3374df5f7e3c2b48b08ba65289791b2d04bd5e2a381fe2b3cb7c69a31260bd`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.18` (`pending_ota.version = "0.28.19"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`184` Workbox precache entries, `6733.65 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `58941` bytes) SHA-256: `9fc182dbcad3e53961d83a74e45171d7ba8f6b4173d559d68ad639b8f2e0bbe6`
- Web archive (`web.tar.gz`, `4572361` bytes) SHA-256: `55ee1404651be10f3e6c7aeb6bb0a41b441f4a46100731b48224dad745474e64`
- Release `manifest.json` (`21333` bytes) SHA-256: `91893d8b2232e21101367a2f59b50894b6c14329f1c949b21403f534967d18f1`
- Public `index.html` (`3044` bytes) SHA-256: `6536a6f8ed85d067edb2fd0e20f619f24e6a65974e77b18995b53910eebf8e8d`
- Public `sw.js` (`15226` bytes) SHA-256: `c1ffea0538ad8d57b5f170c1f137565f2ed10bb626b0b48ea98df1017ef58c4e`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02819_smoke.py`): passed (`{"status": "ok", "version": "0.28.19", "health": {"status": "ok", "version": "0.28.19"}, "bark_admin_api_verified": true, "bark_registration_push_verified": true, "bark_review_test_skip_verified": true, "bark_checkin_push_verified": true, "bark_duplicate_checkin_skip_verified": true}`).
- Backend pytest suite (`backend/.venv/bin/pytest -q backend/tests/test_bark.py backend/tests/test_checkin.py backend/tests/test_sms_auth.py backend/tests/test_email_auth.py backend/tests/test_auth_web_login.py backend/tests/test_publication_quality.py`): **77 passed** (`8` warnings).
- Web lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): passed (`0` errors, `7` warnings; `184` precache entries, `6733.65 KiB`).
- Playwright E2E (`npm --prefix web test -- tests/changelog.spec.ts tests/admin.spec.ts`): **89/89 passed** (`35.9s`).
- Live public & server-local verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.19"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`15226` bytes) -> `200`, SHA-256 matched `manifest.json`
  - Server-local `GET http://127.0.0.1:8000/api/v1/admin/bark/config` -> `200 {"enabled": false, "url_set": false, "url_preview": "", "notify_register": true, "notify_checkin": true, "group": "EasySpeak", "source": "default"}`
  - `GET /downloads/ota/easyspeak-ota-0.28.19.zip` -> `200`, `4597951` bytes, SHA-256 `cc3374df5f7e3c2b48b08ba65289791b2d04bd5e2a381fe2b3cb7c69a31260bd` matched `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.18"` (live OTA preserved untouched until admin publishes draft)

## Follow-up Admin Console actions

1. Open **Admin → 系统配置 → Bark 通知** (`https://easyspeak.amazingzz.xyz/admin`), enter your Bark device push URL, verify switches, click **测试推送**, and save configuration.
2. Open **Admin → 系统设置 → 热更新发布**, enter user-facing release notes for `0.28.19`, and publish the staged `pending_ota` bundle when ready.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261214-140650
umask 022
python3 release_v02819.py rollback \
  --release 20261214-140650 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
