# v0.28.31 - Camp Slot Chinese Sync, Roleplay 502 Fix & Optimistic Chat UX - 20261217-172237

Date: 2026-12-17 17:22:37 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.30"}`
- Version: **0.28.30 -> 0.28.31** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `bdc501f` (`fix(camp): sync Chinese slot translation, fix roleplay 502 and improve chat UX`)
- Release commit: `fc5b901` (`fix(release): ship v0.28.31 camp slot zh sync, roleplay 502 fix & optimistic chat UX`)
- Web release identity: `20261217-172237`; changelog label `2026-12-17 17:22:37` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-17T09:27:26.904445077Z` (`2026-12-17 17:27:26` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.31"}`

## Shipped changes

- **Expression card dynamic Chinese slot translation (`backend/app/camp/travel_content.py`, `app/routers/camp.py`, `app/utils/camp.py`, `web/src/components/camp/ExpressionStep.tsx`, `web/src/types/api.ts`, `web/src/styles/camp.css`)**:
  - Added `[[...]]` Chinese slot markers and matching `slot.options_zh` arrays to all 48 core expressions across Days 1–6.
  - Updated `ExpressionStep` to swap and highlight the matching Chinese slot segment live when switching English slot chips, and stripped `[[` / `]]` markers in `get_travel_phrasebook`, `build_review_items`, and `compute_final_summary`.
- **Camp AI & evaluator 502 stability fixes (`backend/app/utils/camp_ai.py`, `app/utils/speaking_evaluator.py`)**:
  - Raised `roleplay_turn` `max_tokens` from `400` to `2048` and `roleplay_evaluate` from `900` to `2400` so reasoning/thinking models (such as `gemini-3.8-flash`) do not exhaust `maxOutputTokens` on internal thinking tokens and truncate JSON responses.
  - Replaced strict fence stripping with `_extract_json_dict` / `raw_decode` extraction, added single-retry recovery with `max_tokens >= 2400` on transient/empty `ProviderError`, hardened `speaking_evaluator._parse_payload` against markdown fences/prose, and added privacy-safe failure diagnostics.
- **Roleplay Step 5 optimistic chat UX & audio playback (`web/src/components/camp/RoleplayStep.tsx`, `web/src/lib/audio.ts`, `web/src/lib/camp.ts`, `web/src/styles/camp.css`)**:
  - Clears input and appends the user's message bubble (or voice recognition placeholder) immediately on send, shows an inline AI waiting bubble underneath, updates voice placeholders with `res.transcript` on completion, avoids duplicating user bubbles on retry, and prepares/plays AI reply audio automatically on response.
- **Release metadata & guarded deploy tooling (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `deploy/release_v02831.py`, `deploy/release_v02831_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.31`, updated changelog/spec with neutral notes, and added the 6-file guarded release wrapper and isolated SQLite smoke script.

## Guarded Web + Backend deployment

`deploy/release_v02831.py` deployed the 6-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving live `.env`, database data, and unrelated runtime files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261217-172237`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-162609` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-162609`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-172237` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-172237`
- Candidate image: `sha256:0389fb72adef74f7be5d898b9ae2408b4753d04c0b1adfa65c4901c6936d17b6` (`easyspeak-api:achievements-20261217-172237`)
- Rollback image: `sha256:e0abf320c7177817e01df79385f7a20fa86a7f4cef063cac3c15cf3e0e0ddd36` (`easyspeak-api:rollback-20261217-172237`)
- Database backup: `6094231` bytes, SHA-256 `a1e13407af3216e665c85c13164882820e0e26a72f964b2b4adf51c7981e626f`
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` immediately after `activate-web`.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.30`, published at `2026-12-17T08:53:13.084900+00:00`, until the administrator fills user-facing release notes and publishes `0.28.31` in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.31.zip`
- Upload via `EASYSPEAK_ADMIN_KEY=... python3 deploy/publish_ota.py ota --version 0.28.31 --min-native-version 0.28.2 --min-native-build 8`
- Size: `4675846` bytes
- SHA-256: `bc1fe3a75b8c785592c0cd4b49e38984cc969263829d72958976571f7a4dc40a`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.30` (`pending_ota.version = "0.28.31"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`204` precache entries, `6982.68 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `59024` bytes) SHA-256: `02f28969bd5b5a2ca5a44791159c3acb92694a8d2f84ec55a1a70b396375c2be`
- Web archive (`web.tar.gz`, `4641449` bytes) SHA-256: `f0ca02bdfca8b097d2796c060564addda2442ff9e94f436e591b8efcab86047f`
- Release `manifest.json` (`23394` bytes) SHA-256: `7f0f58f517fe8c7b37620ebc0d40c25b3052ad3b93a1d1bfafebe5d62bec8d7b`
- Public `index.html` (`3052` bytes) SHA-256: `013bb4e2f1cb76b7ece03dd33daf5c99a867d42d26a05b649a2432dcab00a85e`
- Public `sw.js` (`16314` bytes) SHA-256: `7c6df1811d84bbc23b80b6506e15e30ba53a83d7af1ca7db460634d16d6fb7c0`
- Staged OTA archive (`easyspeak-ota-0.28.31.zip`, `4675846` bytes) SHA-256: `bc1fe3a75b8c785592c0cd4b49e38984cc969263829d72958976571f7a4dc40a`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99 passed** (`1.688s`).
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02831_smoke.py`): passed (`{"status": "ok", "version": "0.28.31", "camp_gate": "allowlist-8678", "production_database_touched": false}`).
- Pre-release backend unit tests (`tests.test_camp`, `tests.test_speaking`): **30 passed** (`5.785s`, `0` failed).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): **0 errors** (9 warnings); built in `516ms` (`204` precache entries, `6982.68 KiB`).
- Playwright E2E (`tests/changelog.spec.ts`, `tests/camp.spec.ts`): **82 passed** (`15.1s`, `0` failed).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.31"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`16314` bytes) -> `200`, SHA-256 matched local `web/dist`
  - `GET /api/v1/camp/me` -> `422` without `Authorization` header, `401` with `Authorization: Bearer invalid`.
  - `GET /downloads/ota/easyspeak-ota-0.28.31.zip` -> `200`, `4675846` bytes, SHA-256 `bc1fe3a75b8c785592c0cd4b49e38984cc969263829d72958976571f7a4dc40a` verified in `pending_ota`.
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.30"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

Open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), fill user-facing release notes for `0.28.31`, preview the update dialog, and click **正式发布热更新** so mobile App users receive the stability and chat UX updates.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261217-172237
umask 022
python3 release_v02831.py rollback \
  --release 20261217-172237 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
