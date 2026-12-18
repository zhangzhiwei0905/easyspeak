# v0.28.36 - Launch Camp Promo Modal & Top-Pinned Home Camp Card - 20261218-163721

Date: 2026-12-18 16:37:21 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.35"}`
- Version: **0.28.35 -> 0.28.36** (`PATCH +1`)
- Work commit: `6870deb` (`feat(camp): add launch camp promo modal and pin home camp card to top`)
- Release commit: `17ebf32` (`feat(release): ship v0.28.36 camp launch promo modal & pinned home card`)
- Web release identity: `20261218-163721`; changelog label `2026-12-18 16:37:21` Asia/Shanghai
- Public health after activation: `{"status":"ok","version":"0.28.36"}`

## Shipped changes

- **Launch Camp Promo Modal (`web/src/components/CampPromoModal.tsx`, `web/src/App.tsx`, `web/src/lib/camp.ts`)**:
  - Added startup activity popup (`CampPromoModal`) mounted in `App.tsx` `Shell` once startup sync completes (with 2.5s fallback).
  - Auto-prompts `invite` modal for users with an open unenrolled camp and `onboarding` completion modal for users stuck in `status === 'onboarding'`, on main entry tab routes only.
  - Added daily & session deduplication (`easyspeak_camp_promo_dismissed:*` / `easyspeak_camp_promo_viewed:*`), mutual exclusion with `NotificationGuideModal` and `MobileUpdateModal`, Escape/backdrop dismiss, and `source: 'popup'` funnel tracking (`camp_ad_viewed`, `camp_ad_clicked`, `camp_ad_dismissed`).
- **Top-Pinned Home Camp Entry Card (`web/src/pages/Home.tsx`, `web/src/components/CampEntryCard.tsx`, `web/src/styles/camp.css`)**:
  - Moved `<CampEntryCard />` out of `.home-layout > .home-main` (where explicit `grid-row` assignments pushed it to the bottom of both mobile and desktop layouts) into the top of `.home-page`, visible immediately above `WeeklyCheckIn`, `DailyReleaseNotice`, and `.home-layout`.
  - Added responsive horizontal desktop card layout (`@media (min-width: 768px)`) and full light/dark + safe-area styling for `.camp-promo-modal`.
- **Verification**:
  - `npm --prefix web run build` (`tsc -b && vite build`) & `EASYSPEAK_MOBILE=1` build & `npm --prefix web run lint`: 0 errors.
  - `web/tests/camp.spec.ts`: 11/11 passed (verifying auto-popup, daily dedupe, `onboarding` CTA, `active` non-intrusion, and `boundingBox()` top position above `.home-weekly` & `.push-card` on both `390x844` and `1280x800`).
  - `web/tests/changelog.spec.ts`: 82/82 passed after `0.28.36` changelog bump.

## Guarded Web + Backend deployment

- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261218-124308` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261218-124308`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261218-163721` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261218-163721`
- Previous image: `sha256:fe69760819b77a1b6fc7bbe5cb9fd8849ca84e336c0d8e047e738259b65b383d`
- Candidate image: `sha256:958d654bcb36362b3c457d33803a941789ceb8608e0072d724633a631738a769` (`easyspeak-api:achievements-20261218-163721`)
- Rollback image: `easyspeak-api:rollback-20261218-163721`
- Database backup: `6502478` bytes, SHA-256 `3e7a5674f03c6d060f509f0560da4f625b84581480a138e999a8240e136d4134`
- Restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Mobile OTA draft staging (`pending_ota` only)

Live mobile OTA remains at `0.28.35`; `0.28.36` is staged in `pending_ota` awaiting Admin note entry and publication:

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.36.zip`
- Size: `4690089` bytes
- SHA-256: `157d99a09d082282e5f955b19350629e4c7ae41ac66a2699abce863dd851288d`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`

## Live production verification

- Backend health: `GET /api/v1/health` -> `{"status":"ok","version":"0.28.36"}`.
- Public PWA verification: `index.html` (`2970` bytes, SHA-256 `ca57cdf8a18becea2a1b795c4fa8c560721cd0da70753c4e904d94eef7fab422`) and `sw.js` (`16311` bytes, SHA-256 `3c6b7521e1f1e81dd9eba3a5aa153af9b6abba55f06642e681019fcf58293ba4`) match `manifest.json`.

## Artifact hashes

- `backend-patch.tar.gz` (`3778` bytes): `b8d1f8ee92c1e03ef819f966a6d8d11c5a1b88a1519fdf5a4170860dbc2ba411`
- `web.tar.gz` (`4656698` bytes): `a8837dc92506f13f99624f0f755c097367a156f30c7cef6b073e51801e08efbd`
- `manifest.json` (`22898` bytes): `1870f6b336b18778e705dde5d58cd2b8f47dcb6e1a9c7ad39bdc91a71ac68323`
