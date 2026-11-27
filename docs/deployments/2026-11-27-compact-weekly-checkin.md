# v0.21.2 - compact weekly check-in - 20261127-085300

Date: 2026-11-27 08:53:00 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.21.1 -> 0.21.2** (PATCH, UI/layout optimization).
- Work commit: `97ca8ff`.
- Release metadata commit: `1a5571c`.
- Web release identity: `20261127-085300`; changelog label
  `2026-11-27 08:53:00` Asia/Shanghai.
- API activation: `2026-11-27T00:56:49.758882295Z`
  (`08:56:49` Asia/Shanghai).
- Web activation: `2026-11-27 08:56:54.408799030` Asia/Shanghai.
- Public and server-local health after activation:
  `{"status":"ok","version":"0.21.2"}`.

## Shipped behavior

Home's weekly check-in card is refined into a lighter, Playful Geometric card
aligned with the site's 2px outline and offset shadow (flat with tuned dark-mode
contrast in dark theme). Redundant bottom lines (7-day cycle position and
tomorrow's preview, already shown in Profile and the completed hero card) are
removed to reclaim above-the-fold height on mobile.

The Monday-to-Sunday progress track replaces the segmented rectangular bar with
a subtle horizontal rail and seven circular state nodes distinguishing
completed, today-pending, today-completed, missed, and upcoming days while
preserving `role="progressbar"` and day-level accessibility labels.

Responsive placement adapts per viewport: compact top card on mobile (`<768px`),
single-row three-column strip on tablet (`768px–1199px`), and integrated at the
top of the right rail on desktop (`>=1200px`, top-aligned with the hero cover).
Check-in reward rules, 7-day ladder, 09:00 Shanghai boundary anchoring, and
historical-date hiding remain unchanged.

## Guarded deployment

`deploy/release_web_progress.py` reused the guarded feedback flow with an exact
one-file backend patch (`app/config.py`). The release package was built from a
clean `git archive HEAD` snapshot, preserving every live backend module except
the version bump.

During isolated smoke execution before 09:00 Asia/Shanghai on 2026-11-27,
`deploy/checkin_release_smoke.py` initially returned HTTP 422 because its
synthetic `DailyContent` date was hardcoded to `2026-11-26` without pinning the
smoke clock. `deploy/checkin_release_smoke.py` was updated to pin `learn.datetime`
and `publication.datetime` to `2026-11-26 12:00 Asia/Shanghai`, after which the
isolated `--network none` SQLite smoke passed without touching production data.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261127-085300`
- Release state: `releases/achievement-20261127-085300/state.json`
- Previous backend/Web: `backend-20261126-163041` / `web-20261126-163041`
- Current backend/Web: `backend-20261127-085300` / `web-20261127-085300`
- Candidate image:
  `sha256:f7866736820d146b37612235be6d44d0238418330a58b3c968b0da68ec10dcd3`
- Previous/rollback image:
  `sha256:697b00ae6e863988d290cd61f6639e2f6abb1407399626efd24f0a581b524e68`
- Rollback tag: `easyspeak-api:rollback-20261127-085300`

## Artifact hashes

- Manifest SHA-256:
  `be02f1fc995b2ee49a784288cfa6254f91b3ddd189b790d7253a6b664c35e95a`
- Backend archive SHA-256:
  `c83238fa809c3332cafad1ca46b9fcdfde17ca0e9bc6413194113a070aaa2ece`
- Web archive SHA-256:
  `5eaf361813cd27a1a374a0b33e1ff5fa25af43c1f102c934dbf0cae407d6d959`
- Public index SHA-256:
  `93b36d9d9757c767c716824deccf96afef9b580e86a354ee3e39719e68c71ee3`
- Public service worker SHA-256:
  `054e37a86247a8a0af572ff6d6093b108058c8ef3d01b40d2d33a6df62b6f16e`
- Public manifest SHA-256:
  `874e194269b32c47131cdf69840801771b46b3ce3ff0fa5a6bd61377025538d0`
- Public main CSS (`assets/index-BnYGUr40.css`) SHA-256:
  `8c34377790c49c463291f9991a4fdb52d1e6ecaa5431c013da63cf5197c87686`
- Public main JS (`assets/index-oHOupipU.js`) SHA-256:
  `0fddf41b6b434db05514f48d9883021d6cde521205018da4cda8fbac4523bb01`
- Database backup: `database.dump`, 635577 bytes, mode `0600`, SHA-256
  `9825b1bb5d5ddc6e5cfbf17d4f43a1e62a926b6c62510ce93a311b149ae0e048`.

## Verification

- Release unit tests (`deploy/test_release_web_progress.py`): 3/3 passed.
- Clean-snapshot TypeScript & Vite PWA build passed.
- Playwright `checkin-visual.spec.ts` + `experience.spec.ts` check-in/responsive
  suite: 25/25 passed (visual screenshots verified across 360px, 390px, 768px,
  1440px in light/dark themes and completed state); `changelog.spec.ts`: 18/18
  passed.
- Candidate-image SQLite smoke passed with network disabled:

  ```json
  {
    "checkin_table": true,
    "reward_ladder": 7,
    "reward_minutes": [5, 6, 7, 8, 9, 10, 15],
    "idempotent_reward": true,
    "report_integration": true,
    "read_only_status": true,
    "production_database_touched": false
  }
  ```

- Staged static permission audit passed (`PERMS_CHECK d=[] f=[]`).
- Public `/api/v1/health`, `/`, `/sw.js`, `/manifest.webmanifest`, main CSS and
  main JS returned `200` and matched the release manifest byte-for-byte; public
  CSS includes `.home-weekly__node`, `.home-weekly__days::before`,
  `.home-weekly__count`, and `.home-rail__panels`.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261127-085300
umask 022
python3 release_web_progress.py rollback \
  --release 20261127-085300 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```

After rollback, verify public `/api/v1/health`, `/` and `/sw.js`.
