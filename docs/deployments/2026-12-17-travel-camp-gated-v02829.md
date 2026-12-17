# v0.28.29 - Gated 7-Day Travel Camp - 20261217-151056

Date: 2026-12-17 15:10:56 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.28"}`
- Version: **0.28.28 -> 0.28.29** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Feature commits merged (`--ff-only` from `feat/travel-camp`): `2e9dd2a`, `fc502ca`, `50d4c98`
- Release commit: `fc0dae0` (`feat(release): ship v0.28.29 gated 7-day travel camp (allowlist 8678)`)
- Web release identity: `20261217-151056`; changelog label `2026-12-17 15:10:56` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-17T07:16:44.477267756Z` (`2026-12-17 15:16:44` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.29"}`

## Shipped changes

- **Gated 7-day travel camp backend (`backend/app/models/camp.py`, `app/camp/travel_content.py`, `app/utils/camp.py`, `app/utils/camp_ai.py`, `app/routers/camp.py`, `app/routers/admin_camp.py`, `app/routers/quota.py`, `app/schemas/learning_funnel.py`, `app/utils/learning_funnel.py`)**:
  - Added 6 camp tables (`camp_orders`, `camp_enrollments`, `camp_redeem_codes`, `camp_day_progress`, `camp_attempts`, `camp_roleplay_sessions`), created cleanly at startup by `Base.metadata.create_all`.
  - Default feature gate in `camp.travel.*`: `enabled = true`, `public = false`, `allowlist = "8678"` (`sms:` phone suffix `8678` matches; hidden users get `{"visible": false, "camps": []}` on `/api/v1/camp/me` and HTTP `404` on `/api/v1/camp/travel*`).
  - Implemented Day 0–7 curriculum (`travel-v1`), 0-yuan (`price_cents=0`, `original_price_cents=990`) and `CAMP-*` redeem enrollment (also bridged into `/api/v1/quota/redeem` with `response_model_exclude_none=True`), 10-day window + 3-day makeup, turn-based AI roleplay (zero conversation quota consumed), idempotent `+600s` completion reward (`note="camp:travel:complete"`), 14 `camp_*` funnel events, and Admin camp analytics/student/code/settings APIs.
- **Travel camp frontend & admin workspace (`web/src/components/CampEntryCard.tsx`, `Camp*` pages/components, `AdminCampPanel.tsx`, `Admin.tsx`)**:
  - Displays the Home entry/ad card (`¥0` / crossed-out `¥9.9`) only to visible users, provides full Day 0–7 learning & phrasebook/report flows, and adds the「训练营」admin tab for funnel analytics, student detail/test actions, `CAMP-*` code batch generation, and live feature-gate controls.
- **Release metadata & guarded deploy tooling (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `deploy/release_v02829.py`, `deploy/release_v02829_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.29`, kept changelog notes neutral without exposing unreleased camp details, and created the 14-file guarded release wrapper and isolated SQLite smoke script.

## Guarded Web + Backend deployment

`deploy/release_v02829.py` deployed the 14-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving live `.env`, database data, and unrelated runtime files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261217-151056`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-140328` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-140328`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-151056` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-151056`
- Candidate image: `sha256:c9089fba2b9f2a5ae6e554f0645f19f6478658ae9404c944d0d756b29111d78b` (`easyspeak-api:achievements-20261217-151056`)
- Rollback image: `sha256:232b0537832ae5756964f7293624c3a2be172f0a8a3b9821dd7c52b9e6a33515` (`easyspeak-api:rollback-20261217-151056`)
- Database backup: `5901497` bytes, SHA-256 `710be91c1ffc2ce942d20c3a395334c782bbb269c97b90c5c8ad378f9f02fae9`
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` immediately after `activate-web`.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.28`, published at `2026-12-17T06:11:55.298138+00:00`, until the administrator fills user-facing release notes and publishes `0.28.29` in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.29.zip`
- Upload via `EASYSPEAK_ADMIN_KEY=... python3 deploy/publish_ota.py ota --version 0.28.29 --min-native-version 0.28.2 --min-native-build 8`
- Size: `4673942` bytes
- SHA-256: `9ee80443a0c5acc279eabfebbb534544d2808bc4ed434b79a9d452ca67e964f0`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.28` (`pending_ota.version = "0.28.29"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`204` precache entries, `6978.01 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `71863` bytes) SHA-256: `504629af23de3c29aafd0cdd60c44f57ecf282bd7540945e1c8b25d6a74d3f0e`
- Web archive (`web.tar.gz`, `4639558` bytes) SHA-256: `f641f1cbb39f9d0b6b774233990b8a881bb0aa2c4461d34cae3155d541781bb9`
- Release `manifest.json` (`24164` bytes) SHA-256: `287d616f0649de051481540d1133013d0807fe7388617cb01d0c505ac115e3f1`
- Public `index.html` (`3052` bytes) SHA-256: `366f57e44a294550e9560287837e65bbc0ed1bc4de0995c13c1cc7c2bd88849d`
- Public `sw.js` (`16314` bytes) SHA-256: `846c662b16fba6dfffa65de9953a9d4471ade93e74e43367d486302ede6c9410`
- Staged OTA archive (`easyspeak-ota-0.28.29.zip`, `4673942` bytes) SHA-256: `9ee80443a0c5acc279eabfebbb534544d2808bc4ed434b79a9d452ca67e964f0`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99 passed** (`1.723s`).
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02829_smoke.py`): passed (`{"status": "ok", "version": "0.28.29", "camp_gate": "allowlist-8678", "production_database_touched": false}`).
- Pre-release backend targeted tests (`tests.test_camp`, `tests.test_quota`, `tests.test_learning_funnel`): **39 passed** (`5.766s`, `0` failed).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): **0 errors** (9 warnings); built in `574ms` (`204` precache entries, `6978.01 KiB`).
- Changelog Playwright E2E (`npm --prefix web test -- tests/changelog.spec.ts`): **75 passed** (`5.0s`, `0` failed).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.29"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`16314` bytes) -> `200`, SHA-256 matched local `web/dist`
  - `GET /api/v1/camp/me` -> `422` without `Authorization` header, `401` with invalid Bearer token (`Bearer invalid`).
  - `GET /downloads/ota/easyspeak-ota-0.28.29.zip` -> `200`, `4673942` bytes, SHA-256 `9ee80443a0c5acc279eabfebbb534544d2808bc4ed434b79a9d452ca67e964f0` verified in `pending_ota`.
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.28"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

1. The `0.28.29` mobile OTA draft package is already staged in `pending_ota`. Open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), fill user-facing release notes for `0.28.29`, preview the update dialog, and click **正式发布热更新** so mobile clients receive `0.28.29`.
2. Verify in **Admin → 训练营 → 设置** that `allowlist` is `8678` and public toggle is OFF; generate `CAMP-*` codes in **兑换码** or update the allowlist whenever ready to widen internal testing.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261217-151056
umask 022
python3 release_v02829.py rollback \
  --release 20261217-151056 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
