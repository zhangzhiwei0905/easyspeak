# v0.21.0 - daily learning check-in rewards - 20261126-153157

Date: 2026-11-26 15:31:57 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.20.1 -> 0.21.0** (MINOR, new learner-facing capability).
- Feature commit: `08347f3`.
- Release metadata commit: `d0a0f95`.
- Web release identity: `20261126-153157`; changelog label
  `2026-11-26 15:31:57` Asia/Shanghai.
- API activation: `2026-11-26T07:35:07.083480425Z`
  (`15:35:07` Asia/Shanghai).
- Web activation: `2026-11-26 15:35:20.135927218` Asia/Shanghai.
- Public and server-local health after activation:
  `{"status":"ok","version":"0.21.0"}`.

## Shipped behavior

The final saved lesson report now grants the current user one learning check-in
for the business day. A check-in is available only after all released lesson
types for the day are complete; phrase-only, word-only, historical content and
an unfinished session do not qualify. There is no manual check-in or backfill.

The seven-day ladder awards `5/6/7/8/9/10/15` minutes of AI voice conversation
time. Day eight starts a new cycle at 5 minutes, while a missed day restarts
the next check-in at day one. The reward, its quota ledger entry and the unique
daily check-in row are committed atomically with the accepted lesson report.
Repeated reports and concurrent completion attempts cannot duplicate a reward.

Home displays the Monday-to-Sunday check-in strip, minutes already earned this
week and today's pending or granted reward. The Profile page shows the
seven-day ladder and restart rule, while the completion receipt confirms the
reward actually recorded by the server.

The business day follows the existing Shanghai 09:00 lesson release boundary.
Both report completion and check-in read the same captured local date; the
weekly strip remains visible before 09:00 while anchored to `checkin.today`.

The new `learning_check_ins` table is additive. Its
`uq_learning_checkin_day (openid, local_date)` unique index makes a second
reward for the same user and business day impossible. Existing users receive
no historical check-ins or retroactive minutes.

## Guarded deployment

`deploy/release_checkin.py` reused the guarded versioned release flow with an
exact 12-file backend scope. It deliberately excluded the unrelated dirty
`backend/app/routers/quota.py`, `backend/app/routers/learn.py` repair hunks and
other worktree changes. The package was built from a clean `git archive HEAD`
snapshot, not from the dirty working tree.

Preparation verified archive membership and hashes, config/manifest version
agreement, all 97 static files, and a staged runtime diff containing only the
12 listed files plus `APP_VERSION` in the preserved environment. It created a
fresh database backup before activation, and the API restart waited on the
existing idle conversation lease/transport guard.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261126-153157`
- Release state:
  `releases/achievement-20261126-153157/state.json`
- Previous backend/Web: `backend-20261120-161036` /
  `web-20261120-161036`
- Current backend/Web: `backend-20261126-153157` /
  `web-20261126-153157`
- Candidate image:
  `sha256:887a68d8470f30b925b77261443669c1b1e7446537a2d994c22bdb9fc841300d`
- Previous/rollback image:
  `sha256:d85836dab9d09bd40e4ea70158ebca76a4c96aa14b4decc0813b67f6a8d9b938`
- Rollback tag: `easyspeak-api:rollback-20261126-153157`
- Manifest SHA-256:
  `f1f908cffa4285ded08173d6b6c796d1262a7563f77921e697313b58e0696f29`
- Backend archive SHA-256:
  `f2a6266645ade98eaa7c61882c7426b03cead3f449fc1b7663053368e01a2ed5`
- Web archive SHA-256:
  `21fdf3b86770ed988773b328bc0af517a9451d0f372b8715eb8829d1d1471556`
- Public index SHA-256:
  `a7a13893738303a3a4f817e7a7ad94a270798bd41208b17189aa2927158c797f`
- Public service worker SHA-256:
  `a7d76072fcbdafb05ee71e757572d415448b75b551b907c6b7c62682518b580f`
- Public main application JS SHA-256:
  `47463891fccee34ef934d62a704eaabcdc9ec85839dd1fc86a15770495051664`
- Database backup: `database.dump`, 620148 bytes, mode `0600`, SHA-256
  `e5c2e964d6cb259275dbd34bde09d674185903c8a7136c6138762f17a4e70cc4`;
  `pg_restore --list` passed.

## Verification

- Focused check-in backend: 9 passed.
- Quota regression: 24 passed; admin user deletion: 6 passed; achievements: 30
  passed; memory activity: 26 passed.
- Deploy release tests: 96 passed.
- Web lint and clean-snapshot TypeScript production PWA build passed.
- Playwright `experience.spec.ts`, `checkin-visual.spec.ts` and
  `changelog.spec.ts`: 83 passed.
- Local and server candidate-image SQLite smoke passed with network disabled:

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

- Backend activation passed the realtime admission/transport idle guard and
  restarted only after the fresh database backup was verified. Startup logs
  contain only the two existing Pydantic `register` shadow warnings.
- Live API and Web both return `0.21.0`. Public `/`, `/sw.js`,
  `/manifest.webmanifest`, the main JS and CSS all returned `200` and matched
  the release manifest byte-for-byte; `/admin`, `/learn/report`, `/profile` and
  `/settings` also returned `200`.
- PostgreSQL contains `learning_check_ins` and unique index
  `uq_learning_checkin_day` on `(openid, local_date)`.
- Staged static directories are world-traversable and files world-readable.

## Residual acceptance

No synthetic completion report was written into the production database, and
no paid AI voice minutes were consumed during activation. Real-user completion
is the first production exercise of the reward trigger. The server-side
idempotency, schema and ladder behavior were verified in isolated SQLite smoke;
the unique production index remains the database-level concurrency authority.

## Rollback

The rollback restores both previous versioned targets and the saved API image.
Do not restore the database dump over ongoing production data during a code
rollback.

```bash
cd ~/apps/easyspeak/release-uploads/20261126-153157
umask 022
python3 release_checkin.py rollback \
  --release 20261126-153157 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```

After rollback, verify public health, `/` and `/sw.js` again.
