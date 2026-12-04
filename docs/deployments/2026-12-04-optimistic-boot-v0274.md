# v0.27.4 - Optimistic auth boot, today snapshot cache, weak-network UX + Mobile OTA - 20261204-150959

Date: 2026-12-04 15:09:59 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.3"}`.
- Version: **0.27.3 -> 0.27.4** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: eliminate Phone OTP login flash on startup via optimistic 0ms Home entry, add per-account Today & check-in localStorage snapshot cache + Home skeleton, weak-network non-blocking sync & offline retry UX, and clean 401 expiry recovery, plus matching mobile OTA `v0.27.4`).
- Work commit: `4635370`.
- Release metadata commit: `d0e8844`.
- Web release identity: `20261204-150959`; changelog label `2026-12-04 15:09:59` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-04 15:15:52` Asia/Shanghai (`2026-12-04T07:15:52.694298535Z`).
- Public health after activation: `{"status":"ok","version":"0.27.4"}`.

## Shipped changes

- **Optimistic auth boot (`web/src/lib/auth.ts`, `web/src/App.tsx`, `web/src/components/AccessGate.tsx`)**:
  - Users with a stored `easyspeak_token` enter the Home shell at `0ms` (`hasOptimisticSession()`) instead of rendering `<AccessGate />` first while `/auth/me` resolves; `/auth/me` and `/daily/today` run in parallel.
  - Added cached non-sensitive `AuthProfile` persistence (`needsOnboarding` excluded from cache), `onGateChange(..., { emitInitial: false })`, `0ms` short-circuit in `ensureAuth()` when neither token nor access code exists, and `<BootSplash />` for legacy access-code-only startup.
  - Deferred background fetches (favorites / feedback unread) until `!gate && authReady && !authValidating`.
  - On real HTTP `401`, clears cached auth/home snapshots and opens `<AccessGate />` with a dismissible expiration notice banner (`notice`). Removed a redundant `requestAnimationFrame` OTP focus race in `<AccessGate />`.
- **Today & Check-In Snapshot Cache + Weak-Network UX (`web/src/lib/homeCache.ts`, `web/src/hooks/useApi.ts`, `web/src/pages/Home.tsx`, `web/src/styles/experience.css`)**:
  - Added per-JWT-subject localStorage snapshots (`readTodaySnapshot`, `writeTodaySnapshot`, `readCheckInSnapshot`, `writeCheckInSnapshot`, `clearHomeSnapshots`).
  - Extended `useApi` with `{ initialData }`, `revalidating`, and cached-data preservation across `refresh()` failures.
  - Cold cache + pending request renders `<HomeSkeleton />`; requests exceeding 1s render a non-blocking `.home-sync-banner`; network failures keep cached Today content (or render offline retry card `.home-sync-banner.is-offline`) and auto-refresh on `window` `online`.

## Guarded Web + Backend deployment

`deploy/release_optimistic_boot_v0274.py` deployed `app/config.py` (`APP_VERSION = "0.27.4"`) alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261204-150959`
- Release state: `releases/achievement-20261204-150959/state.json`
- Previous backend/Web: `backend-20261204-143042` / `web-20261204-143042`
- Current backend/Web: `backend-20261204-150959` / `web-20261204-150959`
- Candidate image: `sha256:85ff547530c872c5cb7df7325bffec6073ff0238f38051492233c4dffd3bc0dc` (`easyspeak-api:achievements-20261204-150959`)
- Previous/rollback image: `sha256:fd0600948c5d16d12e0d78899224a26072bf60642f03781b844dc591fb9fcabe` (`easyspeak-api:rollback-20261204-150959`)
- Database backup: `database.dump`, `1310950` bytes, SHA-256 `5b74f01553a7ffd2154f16480069d4fdd4c7b76548bdacaa0d7570e4170c35a8`
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` immediately after `activate-web`.

## Self-hosted Mobile OTA (`v0.27.4`)

- Built via `npm run build:mobile` and published after live Web/API verification:
  - Bundle URL: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.4.zip`
  - Bundle size: `3697417` bytes
  - Bundle SHA-256: `59aaa144b406aacf65376f1ed112dd0113742c09ab3923936d0c73933d11f82d`
  - Gate: `min_native_version = 0.26.1`, `min_native_build = 4`
  - Published timestamp: `2026-12-04T07:22:21.374689+00:00`

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `37271efc7a303a23c7971fe2ace68bf4d1d69bb68a0955ae3e072269d90c0f37`
- Web archive (`web.tar.gz`) SHA-256: `1570c083c59ea6b97fade9e4b871dec0b3aa75665c1311dc3bf6cf083c77c974`
- Public `index.html` SHA-256: `d2aec8338c81ae22d8325fbfb8e10ff1ad51ecc435729026e94fd190a6fa0539`
- Public `sw.js` SHA-256: `17d1e48236d86ee18db20e19e43f6e4fe5effaa545ceefb8118831a1a6bf6a33`
- Public main JS (`assets/index-CNi31Ebh.js`) SHA-256: `bf93f86fcd5cc874c31a99100e0b584511c18ad79c4394a1b116925ee30bbdfe`
- Public main CSS (`assets/index-Cl90QuAL.css`) SHA-256: `8443578c905d0985d64e6d3b616e145adea0c79000b1fd665e9eae634d7af34b1`

## Verification

- Web lint (`cd web && npm run lint`): 0 errors (2 pre-existing warnings in `Admin.tsx`).
- Web build (`cd web && npm run build`): clean Vite production build (`dist/sw.js` generated).
- Playwright suites:
  - Feature suite (`tests/optimistic-boot.spec.ts`, `tests/auth-lifecycle.spec.ts`, `tests/ux-fixes.spec.ts`, `tests/audio-email-difficulty.spec.ts`, `tests/feedback-and-nav.spec.ts`, `tests/experience.spec.ts`): 150/150 passed prior to release metadata commit.
  - Changelog suite (`tests/changelog.spec.ts`): 34/34 passed after updating `v0.27.4` release notes.
- Local & server isolated smoke checks (`optimistic_boot_v0274_release_smoke.py`): passed (`{"status": "ok", "version": "0.27.4", "health": {"status": "ok", "version": "0.27.4"}}`).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.4"}`.
  - Public `/`, `/sw.js`, `/assets/index-CNi31Ebh.js`, and `/assets/index-Cl90QuAL.css` returned `200` and matched manifest SHA-256 byte-for-byte.
  - `GET /api/v1/app/update-check?platform=ios&native_version=0.26.1&native_build=5` -> `200` returning `action: "ota_update"` for `version: "0.27.4"` matching `59aaa144b406aacf65376f1ed112dd0113742c09ab3923936d0c73933d11f82d`.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261204-150959
umask 022
python3 release_optimistic_boot_v0274.py rollback \
  --release 20261204-150959 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
