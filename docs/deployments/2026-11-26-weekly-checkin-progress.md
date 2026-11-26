# v0.21.1 - weekly check-in progress - 20261126-163041

Date: 2026-11-26 16:30:41 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.21.0 -> 0.21.1** (PATCH, UI fix/optimization).
- Work commit: `9a4f82e`.
- Release metadata commit: `0df9c65`.
- Web release identity: `20261126-163041`; changelog label
  `2026-11-26 16:30:41` Asia/Shanghai.
- API activation: `2026-11-26T08:34:01.014881923Z`
  (`16:34:01` Asia/Shanghai).
- Web activation: `2026-11-26 16:35:10.962742590` Asia/Shanghai.
- Public and server-local health after activation:
  `{"status":"ok","version":"0.21.1"}`.

## Shipped behavior

Home now renders the Monday-to-Sunday check-in record as one seven-segment
horizontal progress bar instead of seven text tiles. Completed days are mint
with a check, today has a primary outline/dot, missed days use a neutral dash
and future days stay faded. Weekday labels remain aligned beneath the bar, and
the bar exposes `role="progressbar"` with the checked count and value text.

The card still shows the checked count, minutes earned this week, today's
available or credited minutes, the seven-day cycle position and tomorrow's
reward. The business-day anchoring, 09:00 boundary behavior, historical-date
hiding and 7-day reward ladder are unchanged.

This release also supplies the previously missing Home weekly-strip and
completion-receipt CSS, so the live 0.21.0 check-in UI is now styled correctly.

## Guarded deployment

`deploy/release_web_progress.py` reused the guarded feedback flow with an exact
one-file backend patch: `app/config.py`. The package was built from a clean
`git archive HEAD` snapshot, not from the dirty working tree.

The broader 12-file check-in wrapper was deliberately not used. Live
`app/routers/learn.py` differs from the repository snapshot because it contains
an uncommitted production repair; a 12-file package would have replaced that
repair with the older repository file. The config-only release preserves every
live backend module except the version line.

Preparation verified manifest identity, the one-file backend scope, the
preserved runtime environment, all 97 static files and a staged runtime diff
limited to `app/config.py`. It created a fresh database backup before
activation, and the API restart ran behind the existing conversation
admission/transport idle guard.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261126-163041`
- Release state:
  `releases/achievement-20261126-163041/state.json`
- Previous backend/Web: `backend-20261126-153157` /
  `web-20261126-153157`
- Current backend/Web: `backend-20261126-163041` /
  `web-20261126-163041`
- Candidate image:
  `sha256:697b00ae6e863988d290cd61f6639e2f6abb1407399626efd24f0a581b524e68`
- Previous/rollback image:
  `sha256:887a68d8470f30b925b77261443669c1b1e7446537a2d994c22bdb9fc841300d`
- Rollback tag: `easyspeak-api:rollback-20261126-163041`

## Artifact hashes

- Manifest SHA-256:
  `e48564f833929315ad3e618d91c7287bb6cfdac0f856493e9f9130871207329e`
- Backend archive SHA-256:
  `60d70134ab404d0b619393b401678b34cab35faea054e2e9b02dda13a98f0b97`
- Web archive SHA-256:
  `9c5b3bc223656a7d4d4669951d6ef311e8f906e9afcd44d81fdf3d38c981c2fb`
- Public index SHA-256:
  `664f849f6cf8e238cbc2fc056d5f1f02238017d51a39af81894987ab10be985f`
- Public service worker SHA-256:
  `9a639c2e858fe8529461db6840f6aea57411b0b4cbab998d724672ff0950a8b5`
- Public main application JS SHA-256:
  `c9f2ea11c7545134b89ec319d65859b8da2af4d12db2beafdab766bf90ee4a6e`
- Public main CSS SHA-256:
  `c4b216ab24ffdd19bee191c628e5ddd14c9ef60903da02078d076773a55bdd27`
- Database backup: `database.dump`, 631414 bytes, mode `0600`, SHA-256
  `5a3c548b72f177d596fc8db3830cb1fe55b4749142fd8d99f1d3c00558940442`;
  `pg_restore --list` passed.

## Verification

- Deploy release tests: 99 passed, including the new config-only wrapper scope,
  inherited idle/wrong-version/rollback guards and the existing versioned
  release contracts.
- Clean-snapshot Web lint and TypeScript production PWA build passed.
- Playwright `experience.spec.ts`, `checkin-visual.spec.ts` and
  `changelog.spec.ts`: 84 passed on the earlier clean snapshot; final changelog
  and check-in subset re-ran 20/20 after the release timestamp update.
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

- Backend activation waited for the realtime admission/transport idle guard,
  restarted only after the fresh database backup was verified, and startup logs
  contain only the two existing Pydantic `register` shadow warnings.
- Public `/`, `/sw.js`, `/manifest.webmanifest`, the main JS and CSS returned
  `200` and matched the release manifest byte-for-byte. The public CSS contains
  `.home-weekly__bar`, `.home-weekly__segment.is-done`,
  `.home-weekly__segment.is-today` and `.home-weekly__miss-dash`.
- Staged static directories are world-traversable and files world-readable.

## Residual acceptance

No synthetic completion report was written into the production database, and
no paid AI voice minutes were consumed during activation. Existing clients may
need one reload to pick up the new content-hashed CSS and service worker.

## Rollback

The rollback restores both previous versioned targets and the saved API image.
Do not restore the database dump over ongoing production data during a code
rollback.

```bash
cd ~/apps/easyspeak/release-uploads/20261126-163041
umask 022
python3 release_web_progress.py rollback \
  --release 20261126-163041 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```

After rollback, verify public health, `/` and `/sw.js` again.
