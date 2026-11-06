# AI Review and Publication Execution

- [x] Resolve historical-content policy: preserve public versions; require
  review for future/additional content and release at 09:00 Shanghai when due.
- [x] Review final planning artifacts and obtain implementation approval.
- [x] Load backend/frontend specs; integrate Shanghai timestamp conventions.
- [x] Inventory all generation writes, admin mutations, and public content reads.
- [x] Add job/revision persistence using guarded existing create_all startup.
- [x] Test restart recovery and actual timestamps without paid providers.
- [x] Stage generations as pending revisions; preserve current published rows.
- [x] Add authenticated inspect/publish/reject actions with transaction/stale guards.
- [x] Verify approval-before-due scheduling, exact release-boundary visibility,
  and preservation of the public predecessor until a replacement is released.
- [x] Prevent generic status/import/apply paths bypassing editorial approval.
- [x] Gate every user-facing content path and distractor pool on publication.
- [x] Adjust autofill gap/retention logic for pending review and history safety.
- [x] Add Admin time/status/review controls with pending/loading/error states.
- [x] Test fresh/existing SQLite DBs, backfill policy, rejected
  publication, duplicate/stale review, and live content preservation.
- [x] Run isolated admin-content/autofill/daily/learning/quiz/review/favorites tests.
- [x] Run frontend lint/build/tests and inspect admin desktop/mobile screenshots.
- [x] Run cross-child quality checks and update specs.
- [x] Before deployment: validate a PostgreSQL copy and a compatibility rollback
  build. The old backend has unguarded detail/quiz routes and is not a safe rollback.

User authorized deployment on 2026-11-06. Release 20261106-103303 is live at
v0.3.0; seven future lessons await administrator review. No lesson was approved
on the user's behalf. See the deployment record for backup/guarded rollback.

Execute after the Shanghai conventions are established; it may be researched
in parallel but must not choose a conflicting timestamp/serialization contract.
All backend tests use a temporary DATABASE_URL. Production schema/data changes,
generation, approval, and deployment require a later explicit authorization.

## Generation Time Follow-Up

- [x] Inspect live autofill/job/course/revision timestamps without mutating data.
- [x] Confirm November 6 morning fill: one November 13 Library lesson; original
  stored time 08:56:08 Shanghai, autofill pass completed 08:57:27.
- [x] Add indexed durable job-to-revision association and an idempotent upgrade.
- [x] Batch-load actual generation metadata in review list/detail responses.
- [x] Remove standalone job panels; render provenance-aware time in review UI.
- [x] Test generation/legacy/unknown sources, restart persistence and migration.
- [x] Verify and publish v0.3.1 / 20261106-110128 without approving or generating lessons.

## Admin Workspace Follow-Up

- [x] Audit existing inventory, autofill, categories and durable error handling.
- [x] Add deadline-ascending review ordering and paginated searchable library API.
- [x] Add unresolved generation-exception projection and authenticated retry.
- [x] Build distinct workspace views and compact autofill control.
- [x] Verify search/filter/pagination, priority order and editor round trips.
- [x] Test failure/retry/deduplication/resolution without paid calls.
- [x] Verify desktop/mobile, run backend/frontend checks, update contracts.
- [x] Release v0.3.2 / 20261106-113036 through PostgreSQL clone verification.

## Approval State Follow-Up

- [x] Inspect live records: November 7 Hotel Check-in is approved, held hidden
  until its Shanghai 09:00 release; the old public/hidden UI caused ambiguity.
- [x] Add shared backend approval/publication state and server-side filters.
- [x] Unify library/editor/review labels and show planned release for approvals.
- [x] Test approval-before-release, actual release, rejection and replacements.
- [x] Publish v0.3.3 / 20261106-115332 without changing approval decisions.
