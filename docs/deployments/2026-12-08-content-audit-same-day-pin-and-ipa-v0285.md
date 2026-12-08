# v0.28.5 - Same-Day Audit Target Pinning & UK/US IPA Prompt Relaxation - 20261208-111600

Date: 2026-12-08 11:16:00 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.4"}`
- Version: **0.28.4 -> 0.28.5** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: add `target_date` filter to the cross-model content audit queue, pin same-day scheduled runs in `scripts/content_audit_cli.py`, and accept both UK and US IPA in default content audit and daily content generation prompts).
- Work commit: `d2eb344`
- Web release identity: `20261208-111600`; changelog label `2026-12-08 11:16:00` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-08T03:56:40.995226947Z` (`2026-12-08 11:56:40` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.5"}`

## Shipped changes

- **Audit queue `target_date` filtering (`backend/app/routers/admin.py`, `backend/app/utils/content_audit.py`)**:
  - Added optional `target_date: Optional[date]` query parameter to `GET /api/v1/admin/content/revisions/audit-queue` and forwarded it into `build_audit_queue()` to filter pending `ContentRevision` rows by `ContentRevision.target_date == target_date`.
- **Same-day target pinning in local audit CLI (`scripts/content_audit_cli.py`)**:
  - Recorded `last_target_date` alongside `last_completed_date` on `cmd_submit` (and cleared it on `cmd_unlock --clear-done-today`).
  - Added `--target-date` on `fetch` and pinned subsequent same-day `--skip-if-done-today` runs to `last_target_date` so evening runs skip if that day's target has no manual edits/regenerations, while still re-auditing only that target day if edited.
- **UK/US IPA prompt relaxation (`backend/app/utils/content_audit.py`, `backend/app/utils/content_gen.py`)**:
  - Updated `DEFAULT_AUDIT_PROMPT` so both American IPA and British IPA are accepted without penalty or replacement/refinement solely for accent differences (still enforcing accuracy and part-of-speech stress alignment).
  - Updated `DEFAULT_DAILY_PROMPT` to explicitly allow standard British or American IPA for `words[*].phonetic`.

## Guarded Web + Backend deployment

`deploy/release_v0285.py` deployed the 4-file backend patch (`app/config.py`, `app/routers/admin.py`, `app/utils/content_audit.py`, `app/utils/content_gen.py`) alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261208-111600`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261208-111600/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261208-101000` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261208-101000`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261208-111600` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261208-111600`
- Candidate image: `sha256:6b56507f17737fcd6dcc759dcf4593611e533cd60ed7099cf4973796452d3be5` (`easyspeak-api:achievements-20261208-111600`)
- Rollback image: `sha256:1198c9e1652833004cd804bd1ed27d886c0449bea58ec4e440d33a946b0bb15a` (`easyspeak-api:rollback-20261208-111600`)
- Database backup: `database.dump`, `2665582` bytes, SHA-256 `63a5940402a98b6d5151aa6f0f3f4d1dd944f5e03163b74e2098becf0ce4cff0`
- Recovery note before activation: an external cleanup on `aliyun` around `Dec 8 11:23` removed `releases/backend-20261208-101000` and `releases/backend-20261208-111600` after `prepare/build/smoke` completed at `11:18`. Before activating, both directories and their `.env` files were losslessly reconstructed from the live `easyspeak-api-1` runtime environment (50/50 keys verified), Docker images (`1198c9e16528` / `6b56507f1773`, 116/116 `app/` files SHA-256 matched), `backend-20261204-184919` support files, and `backend-patch.tar.gz`, with `chmod 600` backups saved at `/home/zhangzhiwei/apps/easyspeak/env-backups/.env.20261208-101000` and `.env.20261208-111600`. Post-activation `easyspeak-api-1` runtime env parity verified 49/49 non-version keys unchanged and `APP_VERSION=0.28.5`.
- Verified `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.4` until the admin edits user-facing release notes and clicks 「正式发布热更新」 in Admin 「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.5.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.5.zip` (`chmod 644`)
- Size: `3748714` bytes
- SHA-256: `7da52bde770d785a12f8138e9ac7fe413fa422893b5bd05eafb79ca83e9c33db`
- Compatibility baseline: `min_native_version = "0.26.1"`, `min_native_build = 4`, `mandatory = false`
- Live OTA preserved untouched: `0.28.4` (`pending_ota.version = "0.28.5"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `cd web && npm run build`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `7dd4fc636107bb3708690a315c344910f76ac3a0631ca41ecbfc57bfacd72f49`
- Web archive (`web.tar.gz`) SHA-256: `4be6ce7289f4b7bbcdff979f66f950d41af86399d9bc0ef429009c9653334f6e`
- Release `manifest.json` SHA-256: `09930ed76f40b8570c0f6923e8bd7cd38275a52373a1ca4a9258a9ff82554dff`
- Public `index.html` (`3036` bytes) SHA-256: `75dddb4a132573ec5815234d191befda7f5cdf2157c75ecf5895937236eb3137`
- Public `sw.js` (`13248` bytes) SHA-256: `e6c5dafe7d57d845c4f17ec97971fed18c7c8dd6f667a4f8684005f6f806570f`

## Verification

- Pre-commit local & remote pre-activation checks (executed in audit conversation `babd0ff2-53f1-4388-a4ed-a902b278d53b` on commit `d2eb344`):
  - Backend unit tests (`tests.test_content_audit_cli`, `tests.test_content_audit`, `tests.test_admin_ai_providers_and_day_audit`, `tests.test_publication_quality`): 53 tests passed.
  - Local & server isolated `--network none` smoke (`release_v0285_smoke.py`): passed (`{"status": "ok", "version": "0.28.5", "health": {"status": "ok", "version": "0.28.5"}, "target_date_filter_verified": true, "ipa_prompt_relaxed_verified": true}`).
  - Web lint (`cd web && npm run lint`), Web build, and Playwright `tests/changelog.spec.ts` (51/51 passed).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.5"}`
  - `GET /` (`3036` bytes) and `GET /sw.js` (`13248` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /api/v1/admin/content/revisions/audit-queue?limit=1&target_date=2099-12-31` -> `200`, `items: []`
  - `GET /api/v1/admin/ai/config` -> `prompt.content_audit` and `prompt.daily_content` both report `is_default: false` (`source: "database"`), meaning custom DB prompt overrides are active in Admin「AI 模型与提示词」and should be reset/updated there if the new default UK/US IPA rule is desired
  - `HEAD /downloads/ota/easyspeak-ota-0.28.5.zip` -> `200` (`Content-Length: 3748714`)
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.4"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261208-111600
umask 022
python3 release_v0285.py rollback \
  --release 20261208-111600 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
