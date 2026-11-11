# Unified memory production release preparation — 0.13.0

## Authority and gates

User explicitly requested production deployment on2026-11-11 after local implementation acceptance. Authorized: read-only production inspection, backup, disposable production-shaped restore/dry-run, controlled quiescence, explicit production migration/reconciliation, coordinated policy enable and backend/Web deployment. No paid provider calls, Qwen work, native sync, Git push or task archival. Work commits require the project's one-shot grouped-plan confirmation before staging. Production mutations wait for reviewed release tooling and committed candidate.

Live preflight health0.12.0. Target0.13.0 (backward-compatible feature MINOR), Web release identity `20261111-184800`, changelog time `2026-11-11 18:48:00` Asia/Shanghai. Actual later API activation/policy-enable timestamps will be recorded separately; never invent activation times.

## Current evidence

- Full local acceptance in `verification.md`:444backend collected/410pass34opt-inPGskip,492browser pass,45offline release tests pass,lint/buildpass; three independent child gatesPASS.
- Read-only server preflight2026-11-11: prior backend/Web `20261110-234040`; API0.12.0 running, DBhealthy, leases0|0, env0600, disk13.46GiB free, no memory tables yet.
- Exact pre-release local path/HEAD/Qwen baseline: `/tmp/easyspeak-memory-release-baseline.json`; remote safe metadata `/tmp/easyspeak-memory-release-preflight.json`.
- Production DB contents have NOT yet been migrated or quantified. Do not infer zero-loss production reconciliation from disposable fixtures.

## Required release behavior

1. Preserve existing versioned flow, all live runtime files/environment/dependencies, all current/old hashed static files. Narrow exact backend patch is the20 changed/new app files plus version config; validate exact archives/hashes, changed-or-added runtime membership and config/manifest health version. Never upload `.env`, caches, unrelated work or full unbounded backend tree.
2. Prepare complete backend/image and isolated no-provider smoke before downtime. Production-specific operator must NOT disable the local-only guard in `backend/scripts/migrate_memory.py`.
3. Take and verify private database backup, restore on isolated production-shaped PostgreSQL clone, run actual migration dry-run/apply/repeat and reconcile there. Stop on unexplained distinct mastered loss or preserved-date mismatch; invalid/duplicate/hidden corrections must be explicitly reported, not concealed.
4. Stop the sole API/legacy write process only after active conversation/transport leases are0|0 and stale-target guards pass. Recheck no other database writer sessions; take a fresh quiescent backup and read-only production report. Clone report is not permission to ignore changed live data.
5. Explicit production migration under verified write quiescence, single operator/advisory lock and persisted checkpoint. Never expose credentials/answers/openids in aggregate logs. Helpers preserve source histories/awards and skip newer states. Completion/reconciliation required before policy enable.
6. Coordinate new compatibility API, policy activation and Web. No interval where old live scheduler accepts writes after seeding/enable. Preserve server runtime env bytes exceptAPP_VERSION; secrets stay only in server-private environment configuration.
7. After policy activation/new memory writes, NEVER call inherited old-image rollback or restore backup over newer answers. Commit strong freeze, retain new tables/receipts/history/current compatible code and readers, report operational state. Pre-enable abort paths must not silently restart old writers against a partially seeded baseline; require reconciliation/restart rules.
8. Verify health/version, public bundle/hash/precache/old-assets, policy/migration completion and public unique statistics via read-only probes. Browser checks use published bundle but business APIs mocked; no synthetic production exercise/provider writes.

## Preparation deliverables

A bounded worker prepares new versioned `deploy/release_memory.py`, production operator/smoke and offline guard tests; config/changelog/version test updates and minimal accurate release/memory specs. Worker has no SSH/production/real-env/Git/provider authority. Parent owns independent review, exact commit confirmation, all production execution and final durable deployment record. Release work remains part of the existing parent task; no autoarchive/journal.

## Production outcome — 2026-11-11

Release **0.13.0 is live**. Work commits are `c8dd5226cfd98a162dc438edc775f9d68c571d27`,
`f7375e933c9c07892c8c37fd61a59401788d58a9` and smoke-fix commit
`3fffb99674691393312883aea594682966546d1c`. Policy enable committed at
**2026-11-11 19:25:28.792399 Asia/Shanghai**; the compatible API started at
**19:25:30.127760**, and the live Web state was recorded at **19:26:07**.

Production migration created164 unique states from164 candidates. All138 eligible
historical mastered items remained mastered, preserved-date mismatches and mastered
losses were0, repeat seeding was0, and seven missing schedules retained the reviewed
stable fallback. Final policy is active with one completed migration. Legacy counts
remained four users,157 progress rows and75 quiz rows; published-browser tests created
no production memory events, activities or final receipts.

Public health is0.13.0. All95 current public files and23 prior hashed/workbox resources
match their expected SHA-256 bytes; root and Service Worker use no-cache. The runtime
guard passed. The applicable published-bundle browser gate passed165 cases; four
Vite-source-module-only cases were excluded and remain covered by the local492-case
suite. Both private backups are0600; exact hashes, operational corrections and the
freeze-only rollback command are in `docs/deployments/2026-11-11-unified-memory.md`.
No Git push, native sync, paid/provider call, task archive or journal closeout occurred.

## Patch release authorization — 0.13.1

After the daily-rhythm regression was fixed and committed as `91732ee`, the user
explicitly authorized deployment, commits and archival on2026-11-11. Live health was
read as0.13.0 before this patch. Target0.13.1 is a backward-compatible bug-fix PATCH;
Web release identity and changelog timestamp are `20261111-200643` /
`2026-11-11 20:06:43` Asia/Shanghai. Record the actual API activation separately.

The patch contains the already reviewed Learn projection fix plus APP_VERSION and the
user-visible changelog. There is NO database migration, memory-policy change, production
exercise write, provider call, Git push, native sync or Qwen change. Use the versioned
learning release flow with a private backup, isolated PostgreSQL clone smoke and guarded
compatible0.13.0 rollback. Archive the unified-memory parent and its three completed
children only after the live release is verified; leave Qwen in_progress.

## Patch production outcome — 0.13.1

Release **0.13.1 is live**. The API started at
**2026-11-11 20:16:50.839833 Asia/Shanghai** after a `0|0` conversation-lease check;
Web live state was recorded at **20:17:22.182956**. Final phase is `live` and both
backend/Web point to release `20261111-200643`.

The private backup is mode0600 and SHA256-verified. New candidate and compatible0.13.0
rollback images both passed the final isolated PostgreSQL smoke after release-tool
corrections `c3711f7`, `5dd4839` and `82d81e8`; release tools finished at71 passes.
Only `app/config.py` and `app/routers/learn.py` changed in the runtime.

Public health is0.13.1. All95 current and24 previous hashed resources match their
expected bytes; root/Service Worker no-cache passed. Real published-bundle checks passed
at390/1440px and the published changelog suite passed12 cases with mocked business APIs.
Policy remains active with one completed migration. Memory states/assessments/events/
final receipts/UserProgress stayed174/30/10/2/157 across browser verification.

Full evidence is in `docs/deployments/2026-11-11-daily-learning-progress.md`. No Git push,
native sync, paid provider call, production exercise write or Qwen change occurred.
The authorized archive/journal closeout follows this verified release.
