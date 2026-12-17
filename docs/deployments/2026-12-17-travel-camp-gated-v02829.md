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

## Mobile OTA draft staging (`pending_ota`)

Not staged in this run because `EASYSPEAK_ADMIN_KEY` was `UNSET` in the environment. Web/PWA serves `0.28.29` immediately; mobile OTA staging remains pending until the admin provides `EASYSPEAK_ADMIN_KEY` and runs:

```bash
python3 deploy/publish_ota.py ota --version 0.28.29 --min-native-version 0.28.2 --min-native-build 8
npm --prefix web run build
```

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `71863` bytes) SHA-256: `504629af23de3c29aafd0cdd60c44f57ecf282bd7540945e1c8b25d6a74d3f0e`
- Web archive (`web.tar.gz`, `4639558` bytes) SHA-256: `f641f1cbb39f9d0b6b774233990b8a881bb0aa2c4461d34cae3155d541781bb9`
- Release `manifest.json` (`24164` bytes) SHA-256: `287d616f0649de051481540d1133013d0807fe7388617cb01d0c505ac115e3f1`
- Public `index.html` (`3052` bytes) SHA-256: `366f57e44a294550e9560287837e65bbc0ed1bc4de0995c13c1cc7c2bd88849d`
- Public `sw.js` (`16314` bytes) SHA-256: `846c662b16fba6dfffa65de9953a9d4471ade93e74e43367d486302ede6c9410`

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

## Follow-up Admin Console action

1. Provide `EASYSPEAK_ADMIN_KEY` if you want to stage the `0.28.29` mobile OTA draft package (`pending_ota`), then open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), fill user-facing release notes, and click **正式发布热更新**.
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
