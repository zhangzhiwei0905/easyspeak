# v0.26.1 - self-hosted mobile OTA updater, Android APK installer & release check API - 20261203-210349

Date: 2026-12-03 21:03:49 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.26.0"}`.
- Version: **0.26.0 -> 0.26.1** (PATCH: self-hosted mobile OTA hot-update runtime, Android in-app APK updater, iOS native upgrade prompt, and `/api/v1/app/update-check` + `/api/v1/admin/app-release`).
- Work commit: `2ed1197`.
- Release metadata commit: `f7bc2e5`.
- Web release identity: `20261203-210349`; changelog label `2026-12-03 21:03:49` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-03 21:06:46` Asia/Shanghai (`2026-12-03T13:06:46.480575673Z`).
- Public health after activation: `{"status":"ok","version":"0.26.1"}`.

## Shipped behavior

- **Self-hosted mobile OTA updater (`@capgo/capacitor-updater@8.54.2`)** (`capacitor.config.ts`, `web/src/lib/mobileUpdater.ts`, `web/src/App.tsx`, `web/src/components/AppStatus.tsx`, `web/src/pages/Settings.tsx`):
  - Configured with `autoUpdate: false`, `resetWhenUpdate: true`, and `statsUrl: ""` (zero third-party telemetry).
  - Cold start invokes `CapacitorUpdater.notifyAppReady()` for rollback safety, checks `/api/v1/app/update-check` on launch & foreground resume (10-minute throttle), downloads & SHA-256 verifies zip bundles, stages with `next()`, prunes stale bundles, and offers immediate restart or settings manual check.
- **Native Android in-app APK installer** (`android/app/src/main/java/xyz/amazingzz/easyspeak/NativeUpdaterPlugin.java`, `MainActivity.java`, `AndroidManifest.xml`, `android/app/build.gradle`):
  - Bumped `versionCode` to `4` / `versionName` to `0.26.1`; added `REQUEST_INSTALL_PACKAGES` and `NativeUpdater.downloadAndInstallApk` with HTTPS redirect enforcement, SHA-256 verification, progress events, unknown-sources permission redirect, and `FileProvider` install Intent.
- **Backend release gating & publisher CLI** (`backend/app/schemas/app_release.py`, `backend/app/routers/app_release.py`, `backend/app/main.py`, `deploy/publish_ota.py`):
  - Added `GET /api/v1/app/update-check` (`Cache-Control: no-store`) and `GET/PUT /api/v1/admin/app-release` persisted in `app_settings` (`app.mobile_release`).
  - Created `deploy/publish_ota.py` (`npm run publish:ota`) to build, zip, SHA-256 verify, upload to `~/apps/easyspeak/downloads/ota/`, and publish release metadata.

## Guarded deployment

`deploy/release_mobile_ota_v0261.py` deployed a scoped 4-file backend patch alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261203-210349`
- Release state: `releases/achievement-20261203-210349/state.json`
- Previous backend/Web: `backend-20261203-202437` / `web-20261203-202437`
- Current backend/Web: `backend-20261203-210349` / `web-20261203-210349`
- Candidate image: `sha256:07a731ae584fe15255cca1bb37cc314ad63e7aab5288f31fd9c47c016b8d3f41`
- Previous/rollback image: `sha256:719da42d1b9be90117e31bad30460380e4dbbdefac97fa4889921f5ec3725a0c`
- Rollback tag: `easyspeak-api:rollback-20261203-210349`

## Artifact hashes

- Backend archive SHA-256: `33e58686b9b4cb910c6a209d94485558306cf2822df996f1d0f4769b66b91b4e`
- Web archive SHA-256: `61bfcf69ef37bbd6ee70194fb69b63d5cdfbef091128054d9020c5167fb01a5e`
- Public index SHA-256: `fe7faa6d63fe563b07da865a4c20a8236e12e0cd71fa250828e4bf0a4a692d5a`
- Public service worker SHA-256: `664393b3e99fd2bd4b746ffb160a8648f76f26e9062a1549248febcfb06df103`
- Public main JS (`assets/index-uTXz2VcT.js`) SHA-256: `ef38df43ee313285d8f01e57e0c6aac406605c5975181e318f1330574c095ea9`
- Public main CSS (`assets/index-SijNonh0.css`) SHA-256: `6b4d2da398f592b50a029e9b54915c007cdf9378254b9a8fc564dd30896dfc5b`
- Database backup: `database.dump`, 932264 bytes, SHA-256 `4f084bb42fcbc2bc7d1e84e7bee6242668278248158a90fca13858f37fe5fe31`.

## Verification

- Backend unit tests (`test_app_release`, `test_difficulty_content`, `test_email_auth`, `test_autofill`): 27/27 OK.
- Web lint/build (`cd web && npm run lint && npm run build`): 0 lint errors, clean build.
- Capacitor sync (`npm run sync`) + Android native compilation (`./gradlew compileDebugJavaWithJavac`): succeeded (`BUILD SUCCESSFUL`).
- Playwright (`tests/changelog.spec.ts`, `tests/audio-email-difficulty.spec.ts`): 30/30 + 28/28 passed.
- Isolated candidate-image smoke (`mobile_ota_v0261_release_smoke.py`) passed on server (`{"status": "ok", "version": "0.26.1"}`).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.26.1"}`.
  - `GET /api/v1/app/update-check?platform=ios&native_version=0.26.1&native_build=4` -> `200 {"action":"none","mandatory":false,"ota":null,"native":null}` with `Cache-Control: no-store`.
  - Public `/`, `/sw.js`, `/assets/index-uTXz2VcT.js`, and `/assets/index-SijNonh0.css` returned `200` and matched manifest SHA-256 byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261203-210349
umask 022
python3 release_mobile_ota_v0261.py rollback \
  --release 20261203-210349 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
