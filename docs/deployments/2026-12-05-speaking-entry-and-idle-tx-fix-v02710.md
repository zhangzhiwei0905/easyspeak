# v0.27.10 - Speaking Practice Default Enablement & Idle-Transaction Timeout Fix - 20261205-121240

Date: 2026-12-05 12:12:40 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.9"}`.
- Version: **0.27.9 -> 0.27.10** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: enable Speaking Practice entry by default in Web/OTA builds via `vite.config.ts` and prevent PostgreSQL 25s `idle_in_transaction_session_timeout` kills during LLM/image generation waits).
- Work commit: `0431298`.
- Release metadata commit: `bb148d9`.
- Web release identity: `20261205-121240`; changelog label `2026-12-05 12:12:40` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-05 12:16:15` Asia/Shanghai (`2026-12-05T04:16:15.416211504Z`).
- Public health after activation: `{"status":"ok","version":"0.27.10"}`.

## Shipped changes

- **Speaking Practice default enablement (`web/vite.config.ts`)**:
  - Updated `__SPEAKING_ENABLED__` from opt-in (`=== '1'`) to enabled by default (`!== '0'`), so standard Web and Capacitor mobile OTA builds expose 「口语翻译」 in `PracticeTabs` and navigate to `/practice/speaking` without requiring an extra build flag.
  - Preserved `navigateFallbackDenylist: [/^\/privacy/, /^\/downloads\//, /^\/api\//]`.
- **PostgreSQL `idle_in_transaction_session_timeout` fix for AI generators (`backend/app/utils/content_gen.py`, `backend/app/utils/speaking_gen_jobs.py`, `backend/app/utils/image_gen.py`, `backend/app/utils/autofill.py`)**:
  - Called `db.rollback()` immediately after loading provider settings from PostgreSQL before awaiting external LLM / image generation requests in `generate_day_content`, `_generate_questions`, and `generate_category_image`, preventing 25s `idle in transaction` session kills.
  - Guarded advisory unlock cleanup in `autofill.py` `finally` blocks after connection errors.

## Guarded Web + Backend deployment

`deploy/release_v02710.py` deployed the 5-file backend patch (`app/config.py`, `app/utils/autofill.py`, `app/utils/content_gen.py`, `app/utils/image_gen.py`, `app/utils/speaking_gen_jobs.py`) alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261205-121240`
- Candidate image: `sha256:0ccffc16e2e8e530507efdc992e234604af5fb14a1b6d5a0e2d33e137ce08ae2` (`easyspeak-api:achievements-20261205-121240`)
- Previous/rollback image: `sha256:888f0bf0e317c197b81380e5d26d432dedcc2d0705910ddf2f1164fd2eff76de`
- Database backup: `database.dump`, `1640250` bytes, SHA-256 `ed6521bc6c0909d875bb10f84d393adee2be80dc99c03359c67a6d72b95975cc`.
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` immediately after `activate-web`.

## Staged Mobile OTA Draft (`pending_ota` for `v0.27.10`)

Built via `npm run build:mobile` and staged as `pending_ota` (keeping live `ota` at `v0.27.9`):

- Bundle URL: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.10.zip`
- Bundle size: `3711630` bytes
- Bundle SHA-256: `fe4336f71251bb9ea5f1d8350f498a7efe997c9e8ed8ba672c450bf903d8b0ff`
- Live active `ota` preserved at `v0.27.9`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `3a9c0cef54471b1e5118b91ef8c675622f58e1aa9972ddb363b59033ecd94cb0`
- Web archive (`web.tar.gz`) SHA-256: `81d696578c11f2ea8633f4055791dd8953836cf58a215293bbae53b441d92656`
- Release `manifest.json` SHA-256: `946c68a87d1ff15e477d9118751b6c585f4949e83dc1168360c488d78714ced8`
- Public `index.html` SHA-256: `8ac9c82df45a2c2ec0d0bad7e5e11295ff04402eb4801d49cd0e63ed2191520c`
- Public `sw.js` SHA-256: `409cb73e6f3db3b3371096239c6db721412576c1d10e6b9ec6cf11e6b0705c1f`
- Public main JS (`assets/index-mI7uAvzl.js`) SHA-256: `184254c64d4c263876f210774986cbe5a89525acdc9d760954774872270d0fef`
- Public main CSS (`assets/index-BtM-VH9Q.css`) SHA-256: `8dd3a81b58fab06dcb4220247853769df928b73f7ed2a0dda3ecb8090906d5be`

## Verification

- Backend unit tests (`test_admin_content_ai.py`, `test_autofill.py`, `test_admin_speaking.py`, `test_app_release.py`): 75/75 passed.
- Web lint (`cd web && npm run lint`) & Web build (`cd web && npm run build`): passed cleanly.
- Playwright pre-release suites (`tests/changelog.spec.ts`, `tests/admin.spec.ts`, `tests/speaking.spec.ts`, `tests/mobile-update-modal.spec.ts`): 60/60 passed.
- Local & server isolated `--network none` smoke (`release_v02710_smoke.py`): passed.
- Staged Web release permission audit: `[]`.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.10"}`.
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.27.9"`, `items: ["0.27.9", "0.27.7"]`.
  - All 21 referenced public Web assets matched `manifest.json` SHA-256 byte-for-byte; live JS includes `/practice/speaking`.
  - **`2026-12-09` scheduled content generation**: after restart, `missing: []`, `beginner` (`6b0dba431f96471d81988c7525e35d8e`, `pending`, job `d283c32ceaff` `done`) and `advanced` (`7acb0d204c8e49ed807bf8159f3ecc3a`, `pending`, job `da6f4793465a` `done`) both generated cleanly alongside `intermediate` (`approved`).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261205-121240
umask 022
python3 release_v02710.py rollback \
  --release 20261205-121240 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
