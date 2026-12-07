# Release Versioning And Deployment Records

## 1. Scope / Trigger

Applies to every production deployment (`./deploy.sh --backend` full releases,
`deploy/release_web.py` static-only releases) and every `docs/deployments/`
record. Read before bumping `APP_VERSION`, deploying, or writing a record.

## 2. Signatures

- Version source: `Settings.APP_VERSION` in `backend/app/config.py` — semver
  `MAJOR.MINOR.PATCH`; the only version surface of the product.
- Live read: `GET /api/v1/health` → `{"status":"ok","version":"<APP_VERSION>"}`.
- Full release: `./deploy.sh --backend` (builds web, syncs web + backend,
  recreates the api container). Caveat: its web sync untars **in place** into
  the live `web` symlink target, overwriting that release directory's archived
  contents — after a full release, run the next static-only release through
  `release_web.py` as usual, but do not expect the previous release dir to
  still hold its original artifacts. Static-only release:
  `deploy/release_web.py` `pack → upload → prepare → activate` (versioned
  symlink swap, hash-verified, rollback tree); release ids are
  `YYYYMMDD-HHMMSS`.
- Ultimate-achievement release: `deploy/release_ultimate.py` wraps the existing
  versioned achievement flow with exactly `app/config.py` and
  `app/utils/achievements.py` as the backend patch. It preserves the live
  backend/environment, changes only APP_VERSION in the staged environment,
  verifies every static hash, blocks API restart while admission/transport
  leases are active, and restores the previous backend on a version mismatch.
  Isolated smoke requires eighteen awards and same-event ultimate unlocking.
- Feedback release: `deploy/release_feedback.py` reuses the ultimate/shared
  versioned flow with exactly `app/config.py`, `app/routers/quiz.py`, and
  `app/schemas/quiz.py`. It validates archive membership/digests, every static
  hash, config/manifest version agreement and the staged runtime diff; only
  APP_VERSION changes in the preserved environment. Isolated, network-disabled
  SQLite smoke checks all nine real builders, canonical meanings and nullable
  legacy payloads. The additive Pydantic field needs no database migration.
  Keep the versioned Web release identifier in the changelog and separately
  record the later API activation timestamp. Do not use the fixed two-file
  ultimate wrapper or a full backend upload for this three-file patch.
- Simplified-learning release: `deploy/release_simplified_learning.py` reuses
  the feedback wrapper's versioned three-file flow with exactly `app/config.py`,
  `app/routers/review.py`, and `app/schemas/user.py`. Its network-disabled
  SQLite smoke checks all five schedule aggregates, disabled compatibility and
  legacy response decoding. The additive response field needs no migration;
  never substitute the learning release, which also ships `app/routers/learn.py`.
- Learning/review separation release: `deploy/release_learning_review.py` reuses the
  guarded feedback flow with exactly `app/config.py`, Learn/Quiz/Review routers,
  Learn schema, memory/activity/projection utilities and `learning_progress.py`.
  Its network-disabled SQLite smoke checks formal membership, latest QuizRecord
  wrongs, source-specific promotion and additive daily-completion schemas. Package
  from the reviewed Git staging source when mixed files contain unrelated work;
  never bundle a parallel receipt-repair task by uploading the dirty whole file set.
  The shared runtime audit permits additions only when their exact paths are in
  `patch_files`; removals and every unlisted addition/change remain forbidden.
- Unified-memory release: `deploy/release_memory.py` fixes version `0.13.0` and
  Web identity `20261111-184800` with an exact 21-file backend patch. Reuses
  generic prepare/static/idle primitives, but NEVER inherited old-image rollback.
  Explicit scripts and all static/archive hashes ship in the manifest. Phase gates
  require isolated no-provider smoke, verified restore-and-migrate clone, parent
  writer inventory plus private DB topology, zero admission/transport leases,
  stopped sole legacy API, fresh quiescent backup and restored-clone validation,
  serial resumable checkpointed migration and mastered/date reconciliation.
  Policy enable commits while legacy API is stopped BEFORE compatible API starts;
  Web follows healthy `0.13.0` and read-only policy audit. Missing evidence blocks.
  Freeze commits in a dedicated transaction, retains current code/readers and all
  receipts/history; no old scheduler or dump restore, including seeded pre-enable
  aborts. The local-only migration runner's production URL guard stays unchanged.
  Changelog time `2026-11-11 18:48:00` identifies the Web release; record actual
  API/policy activation timestamps separately. This tool is not `deploy.sh` and
  must not be replaced with the fixed three-file feedback flow.
- Content-workspace release: `deploy/release_content_workspace.py` reuses the
  guarded feedback flow with exactly `app/config.py` and `app/routers/admin.py`.
  Its network-disabled SQLite smoke verifies `status=active`, exact-state
  compatibility and invalid-state rejection. Use this narrow patch when the
  working tree contains unrelated learning changes; never upload the whole
  backend through `deploy.sh` for that state.
- Web-progress release: `deploy/release_web_progress.py` reuses the guarded
  feedback flow with exactly `app/config.py`, so a static Home fix can bump the
  product version without replacing live backend modules that contain
  uncommitted hotfixes. It reuses the check-in smoke and inherits the idle,
  wrong-version and rollback guards. Never widen it to the 12-file check-in
  scope when live `learn.py` differs from the repository snapshot.
- Conversation-provider-choice release: `deploy/release_conversation_provider_choice.py`
  uses the guarded feedback flow and its exact `PATCH_FILES` allowlist. The
  network-disabled SQLite smoke covers provider policy, both new transcript
  writers, model attribution, owner isolation, and delete-vs-sync tombstones.
  The production startup migration is additive; verify the five transcript
  columns and the due index before Web activation. Preserve the current provider
  policy and any already-live Web-only patches when building this release.
- Record: `docs/deployments/YYYY-MM-DD-<slug>.md`; the H1 title ends with the
  activation timestamp `YYYYMMDD-HHMMSS` and the `Date:` line carries the same
  second precision (Asia/Shanghai).
- User-visible release notes: `web/src/lib/changelog.ts` — see the release
  verification contract in `.trellis/spec/frontend/web-experience.md`.

## 3. Contracts

- **Every release bumps `APP_VERSION`. No exceptions.** Goal: live
  `GET /api/v1/health` uniquely identifies which release is running, so every
  deployment is auditable from the version alone against its record.
- **Every production deployment also builds, uploads, and publishes the matching
  mobile OTA bundle (`easyspeak-ota-<APP_VERSION>.zip`)** — regardless of
  whether the release only touches backend or admin UI — so
  `GET /api/v1/app/release-notes`, mobile clients, and Admin「版本日志」stay
  strictly synchronized on every version. Always pack the Web/PWA bundle
  (`cd web && npm run build`) BEFORE running `npm run build:mobile` (since
  `build:mobile` overwrites `web/dist` with mobile-specific env flags).
- **Default on every release: PATCH +1 (last digit only)**: increment only the last digit (`0.27.1 → 0.27.2`) regardless of whether the release adds new user-facing features, optimizations, refactors, or fixes.
- Bump higher digits ONLY when explicitly directed by the user:
  - MINOR +1 (PATCH reset to 0, e.g. `0.13.0 → 0.14.0`) — **ONLY when the user explicitly requests a major/minor upgrade** (e.g.「大版本升级」) or specifies the target version; never auto-bump MINOR solely because a release adds a feature.
  - MAJOR +1 — reserved for explicit breaking schema/API changes or architectural rewrites requested by the user; never a default.
- **Compare with the live version before bumping**:
  `curl -s https://easyspeak.amazingzz.xyz/api/v1/health`. The new value must
  differ from live; after deploy, health must return the new value — an
  unchanged value means the api container did not pick up the code.
- For versioned API/Web staging, use `umask 022` for `prepare` and `rollback` so
  the Nginx user can traverse staged static directories and read their files.
  The private upload and release-state directories are independently `0700`;
  `.env` and the database dump are explicitly `0600`. Before Web activation,
  check that all staged static directories are world-traversable and all files
  are world-readable (`find "$STAGED_WEB" -type d ! -perm -0001 -print -quit`
  and `find "$STAGED_WEB" -type f ! -perm -0004 -print -quit` both return no
  paths). Never apply permission widening to backend, environment, backups or
  upload directories. After activation, verify public `GET /` and `GET /sw.js`
  return `200` and match the release manifest; API health alone is not enough.
- The bump ships in the work commit or a dedicated
  `chore(release): bump backend version to <X>` commit — always **before** the
  deploy, never after.
- `deploy.sh --backend` probes readiness only three seconds after recreating
  the API container. Treat its printed readiness warning as inconclusive until
  the operator checks server-local `/api/v1/health`, container state and clean
  startup logs; do not roll back a healthy release because of the warning
  alone, and do not report success while health is still failing.
- The full-deploy Web sync writes in place through the live symlink. Therefore
  the subsequent `release_web.py` rollback tree contains the full-deploy
  candidate, not the exact previous versioned frontend. Record the last
  versioned source commit whenever an exact prior frontend rollback requires a
  rebuild.
- Changelog entry dates and deployment-record timestamps carry hours, minutes
  and seconds (Asia/Shanghai). Source of truth: the activation moment —
  `docker inspect easyspeak-api-1 -f '{{.State.StartedAt}}'` (UTC, convert) or
  the `release_web.py` release id. Legacy entries predating this rule keep
  their date-only format; never rewrite their timestamps.
- Exception — retrospective corrections: a web-only redeploy that merely adds
  the missing changelog entry for the **current** release keeps that version
  (no bump, no backend restart); the record states it is a correction, not a
  new release. Changelog entries are otherwise part of the release checklist
  **before** `deploy.sh` runs, so both layers ship together.

## 4. Validation & Error Matrix

| Condition | Behavior |
| --- | --- |
| Live health == bumped version after deploy | Release verified |
| Live health shows the old version | Container not rebuilt / sync failed — check `docker compose ps`, `logs api`, redeploy |
| Staged Web mode check fails or public static GET returns `403` while health is OK | Block activation, or inspect active Web symlink traversal and read modes, correct only the verified static tree, then recheck public hashes and GET responses |
| Forgot to bump before deploying | Bump and redeploy; never present an old version as the new release |
| Two releases would share one version | Forbidden — each deploy must be uniquely identifiable |
| Changelog top entry != live health version | Release incomplete — prepend the entry and redeploy web (correction rule above) |
| Record timestamp only precise to the day/minute | Insufficient — same-day releases become indistinguishable; use HH:MM:SS |
| Full-deploy readiness warning, but local health and logs are healthy | Startup race; keep the release and record the transient warning |
| Health still fails after logs and a bounded retry | Treat as failed deployment; restore the saved image and environment |

## 5. Good / Base / Bad Cases

- Good: feature + optimization ships as `0.27.1 → 0.27.2` by default; live health confirms `0.27.2`;
  record `... 20261204-120000` and changelog entry `2026-12-04 12:00:00` cite
  the same activation moment.
- Base: the user explicitly requests a major/minor bump (`大版本升级`), so
  MINOR increments (`0.13.0 → 0.14.0`) and resets PATCH to `0`.
- Bad: deploying twice under `0.4.1` because "it was only a small fix" — live
  health can no longer distinguish the two releases; auto-bumping MINOR without
  user instruction; or back-dating a changelog entry to a plausible-looking time
  instead of the real activation timestamp.

## 6. Tests Required

No dedicated unit test (process contract). Enforcement points:

- `backend/tests/test_publication_quality.py` asserts the health endpoint
  shape (status 200), not the version value — bumping never breaks tests.
- `web/tests/changelog.spec.ts` pins the newest entry's version/date/summary
  and requires the second-precision date format on the newest entry; it must
  be updated in the same commit as any changelog change.
- Every deployment record's Live evidence section contains: pre-deploy live
  version, post-deploy live version, and the activation timestamp to the
  second.
- `python3 -m unittest discover -s deploy -p 'test_release_*.py' -v`
  includes ultimate patch-scope, static manifest, environment preservation,
  idle guards, stale rollback rejection and wrong-version restoration checks.
- The learning release's PostgreSQL-clone quiz smoke must pin question targets
  and correct answers to its synthetic public lesson and reject every fixture
  value attached to hidden/future content. Distractors may legitimately come
  from OTHER public course words or creative AI suggestions outside the course
  inventory. Never require every option to belong to the synthetic lesson's
  four-word fixture or blacklist a value solely because it is outside it.

## 7. Wrong Vs Correct

```bash
# Wrong: deploy without comparing — live health can't identify the release.
./deploy.sh --backend          # APP_VERSION unchanged; previous release was also 0.4.1

# Correct: compare against LIVE, default to PATCH +1 (unless user asks for MINOR/MAJOR), deploy, re-verify.
curl -s https://easyspeak.amazingzz.xyz/api/v1/health    # → "version":"0.27.1"
# default bump (feature or fix) → PATCH: APP_VERSION = "0.27.2"  (MINOR e.g. 0.14.0 only when explicitly requested)
./deploy.sh --backend
curl -s https://easyspeak.amazingzz.xyz/api/v1/health    # → "version":"0.27.2"
```
