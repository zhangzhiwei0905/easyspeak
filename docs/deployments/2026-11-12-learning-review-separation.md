# v0.14.0 learning/review separation release - 20261112-162034

Date: 2026-11-12 16:20:34 Asia/Shanghai

## Authorization and identity

The user explicitly authorized deployment, commits and archival of the current
learning/review separation task. No Git push, native sync, paid provider call,
production data repair or unrelated receipt-repair deployment was performed.

- Public application: https://easyspeak.amazingzz.xyz
- Previous/candidate version: **0.13.3 -> 0.14.0** (MINOR behavior change).
- Feature commit: `515315f` (`feat(learning): separate quiz wrongs from formal review`).
- Release preparation: `bfc9faf` (`chore(release): prepare v0.14.0 learning review update`).
- Release audit fix: `0e6785c` (`fix(release): allow declared additive backend files`).
- Web release and changelog identity: `20261112-161229` /
  **2026-11-12 16:12:29 Asia/Shanghai**.
- Backend symlink changed: **2026-11-12 16:20:32.944094 Asia/Shanghai**.
- API container started: `2026-11-12T08:20:34.407866827Z` =
  **2026-11-12 16:20:34.407866 Asia/Shanghai**.
- Web symlink changed: **2026-11-12 16:20:43.029458 Asia/Shanghai**.
- Final release phase: **live**; public and server-local health both return
  `{"status":"ok","version":"0.14.0"}`.

## Shipped behavior

Formal Review now includes only publicly available items with typed `UserProgress`.
Learning creates that membership and its schedule only after the complete issued
lesson is accepted. Partial, mixed-type or expired new submissions cannot create
learning progress; exact accepted receipts remain replayable. Phrase and word
lessons can complete independently, while daily check-in requires every available
type for that day and uses the server-returned `daily_completed` flag.

Quiz still samples the full public question bank. Its wrong-answer review is based
only on the latest QuizRecord per item/question type. Quiz and Learn answers do not
promote memory steps or postpone due dates; a due Review pass does. Existing rows,
receipts, events, achievements and historical QuizRecords remain preserved.

There is no database migration, production backfill, scheduler interval change,
native change or provider configuration change.

## Guarded deployment

Used `deploy/release_learning_review.py`, packaged from the reviewed Git staging
source rather than the dirty working tree. The exact ten-file runtime patch was
`app/config.py`, Daily/Learn/Quiz/Review routers, Learn schema, and the
learning-progress/memory/activity/projection utilities. The unrelated receipt
repair was excluded. No environment content was printed or persisted; only
APP_VERSION changed.

The first prepare stopped before activation because the shared runtime audit
rejected every added file, including the declared new `learning_progress.py`.
The live backend/Web remained on `20261112-141638`. After the guarded audit fix and
80 release tests passed, the failed staging directories were retained at
`/home/zhangzhiwei/apps/easyspeak/releases/failed-prepare-learning-review-20261112-161229`
and prepare was rerun with a fresh backup. The fix allows additions only when
their exact paths are declared in `patch_files`; removals and unlisted changes
remain forbidden.

Production sequence: **prepare -> build -> network-disabled candidate smoke ->
idle-guarded backend activation -> 0.14.0 health verification -> static hash
verification -> atomic Web activation**.

- Remote root: `/home/zhangzhiwei/apps/easyspeak`
- Private upload/tools: `/tmp/easyspeak-learning-review-release-20261112-161229`
- Release state/backup: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261112-161229`
- Previous backend/Web: `backend-20261112-141638` / `web-20261112-141638`
- Current backend/Web: `backend-20261112-161229` / `web-20261112-161229`
- Candidate image: `sha256:a062015ced141548a8e8b6444a00141e2ec65f39c6566059c52a4017941ec937`
- Previous image: `sha256:453f1d5884068907bae5d7e293b5c09395bc72b756daea13dca4107a0220568d`
- Rollback tag: `easyspeak-api:rollback-20261112-161229`
- Backend archive SHA256: `63debe5d03db0ef4d41b2cf51cf2c58154001a19daed12b91781367fbeb2fd83`
- Web archive SHA256: `a3615c7fd6d4294ac3b5015304c407e78b95e78ba7a5e92112c47f69a45054d5`
- Web index SHA256: `d8698e8e589627a2d19fe2ba55276abfa4c11bba71a52ee160e10b149ec4df4b`

## Backup and rollback

The validated PostgreSQL custom-format backup is
`/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261112-161229/database.dump`,
**288,837 bytes**, mode `0600`, SHA256
`e90f718597a09ca337a19089b6e711af420b4d5dda79762b3439c6f3b869a55a`.
`pg_restore --list` passed during preparation and post-deploy verification. No
migration or restore was performed.

If rollback is required, inspect that this release remains active and all
admission/transport leases are idle, then run on the server:

```sh
python3 /tmp/easyspeak-learning-review-release-20261112-161229/release_learning_review.py rollback \
  --release 20261112-161229 \
  --folder /tmp/easyspeak-learning-review-release-20261112-161229 \
  --root /home/zhangzhiwei/apps/easyspeak
```

The guarded rollback restores the previous backend/image/environment and prior
Web entry while retaining both asset generations. It refuses stale targets and
does not restore the database dump over newer user data.

## Verification

- Clean committed-source backend suite: **450 tests, OK (skipped=34)**; skips are
  PostgreSQL-specific tests without a separate test URL. Frontend: **499 passed**;
  lint/build passed. Release tooling: **80 passed**. Changelog: **12 passed**.
- Candidate network-disabled SQLite smoke passed formal membership, latest
  QuizRecord wrongs, Review-only promotion and additive daily-completion schemas.
  It did not mount or access the production database or provider credentials.
- Public/server health and live OpenAPI report **0.14.0**; `LearnReportResponse`
  contains `daily_completed`. API startup logs are clean.
- **95/95 current public resources** match the build manifest. **37/37 previous
  hashed/workbox resources** remain byte-identical in the live Web release.
- Published-bundle browser run: **51 applicable checks passed**, including real
  Settings/admin changelog, completion, Quiz result, Review and responsive
  360/390/768/1024/1440/1920px light/dark reduced-motion coverage. Four checks
  require development-only `/src/*.ts` dynamic imports and cannot run against a
  production bundle; all four passed in the local 499-test suite.

Browser business APIs were mocked and service workers blocked: no production
learning, quiz, review or achievement write was submitted and no paid call was
made. Physical-device behavior and a user-driven production lesson remain outside
this evidence. Deployment evidence is under the private upload/tools path above.
