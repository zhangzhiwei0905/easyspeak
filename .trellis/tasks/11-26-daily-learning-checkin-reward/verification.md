# Verification

## Code and regression evidence

- Focused check-in tests: 8/8 passed.
- Quota regression: 24/24 passed.
- Unified memory activity: 26/26 passed.
- Achievement feedback: 30/30 passed.
- Review/quiz regression: 16/16 passed.
- Full backend discovery: 524 passed, 34 PostgreSQL-only tests skipped by the
  existing isolated-URL precondition.
- `test_admin_users.py`: 6/6 passed, including a check-in transaction reference
  that proves admin user deletion removes the row before its quota ledger.
- `web`: `npm run lint` and `npm run build` passed.
- Playwright `experience.spec.ts`, `changelog.spec.ts` and `checkin-visual.spec.ts`:
  coverage includes incomplete `0/7`, completed `2/7` (`本周已领 11 分钟`),
  historical-date hiding, the 09:00 business day remaining visible but anchored
  to `checkin.today`, exactly seven cells and a single today cell. Re-run after
  the boundary behavior change before release.
- Visual suite (10/10) captured Home weekly states at 360/390px in light/dark, plus
  a fixed Thursday scene with completed, missed and upcoming cells. No horizontal
  overflow; Profile ladder still passes.

## Product behavior verified

- A saved final report is the only reward trigger; a completed one-type lesson
  and historical content do not create a check-in.
- The ladder is 5/6/7/8/9/10/15 minutes, day 8 restarts at 5 minutes, and a
  missed day restarts at day 1.
- Same-day reports and repeated utility calls do not duplicate the check-in,
  quota credit or `check_in` transaction. GET status remains read-only.
- The completion page, Home completed state and Profile ladder render only the
  confirmed server receipt; Profile states the restart rule.
- Home makes the weekly check-in legible before completion: Monday through Sunday,
  earned minutes this week, and today's pending or confirmed reward, while the
  7-day ladder stays visibly separate.

## Release state

- `APP_VERSION` and the newest changelog entry are `0.21.0` (MINOR, new user
  capability). The changelog timestamp is the preparation time, not a claimed
  deployment time; replace it with the real activation moment when releasing.
- No deployment, Git commit/push, paid voice call or production database write
  was performed.

## Deliberately not performed

- No release wrapper was created or run for this feature.
- No PostgreSQL concurrency proof was run beyond the existing isolated-test
  precondition; SQLite tests cover sequential/API behavior, while production
  PostgreSQL remains the final concurrency authority.

## Home progress-bar refinement (2026-11-26)

- Replaced the seven text tiles with one 7-segment horizontal progress bar:
  completed days are mint with a check, today has a primary outline/dot, missed
  days use a neutral dash and future days stay faded. Weekday labels remain
  aligned beneath the bar, and the bar exposes `role="progressbar"` with the
  checked count.
- `npm run lint`, `npm run build`, the focused `experience.spec.ts` check-in
  tests and all ten `checkin-visual.spec.ts` captures pass. Screenshots confirm
  360/390px light/dark, the completed/missed/upcoming Thursday scene and the
  desktop 1440px layout without horizontal overflow.
