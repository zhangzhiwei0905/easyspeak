# v0.13.0 unified memory production release - 20261111-192530

Date: 2026-11-11 19:25:30 Asia/Shanghai

## Authorization and identity

The user approved the grouped work commits and explicitly authorized this production
release, including backup, isolated restore/migration checks, controlled writer
quiescence, production migration/reconciliation, policy activation and backend/Web
deployment. No Git push, native sync, paid/provider call, Qwen change, task archival or
journal closeout was authorized or performed.

- Public application: https://easyspeak.amazingzz.xyz
- Previous/candidate version: **0.12.0 -> 0.13.0**.
- Feature commit: `c8dd5226cfd98a162dc438edc775f9d68c571d27`.
- Release preparation: `f7375e933c9c07892c8c37fd61a59401788d58a9`.
- Candidate smoke fix: `3fffb99674691393312883aea594682966546d1c`.
- Versioned Web identity: `20261111-184800`; changelog timestamp
  **2026-11-11 18:48:00 Asia/Shanghai**.
- Policy enable committed: **2026-11-11 19:25:28.792399 Asia/Shanghai**.
- API container started: **2026-11-11 19:25:30.127760 Asia/Shanghai**.
- Live Web state recorded: **2026-11-11 19:26:07 Asia/Shanghai**; public health and
  headers were observed by19:26:23.
- Final release phase: **live**; public health is `{"status":"ok","version":"0.13.0"}`.

## Shipped behavior

Learn, Quiz and Review now share one typed memory state and the 1/3/7/15/30-day ladder.
First-answer evidence, failure priority, same-day corrections, exactly-once receipts and
cross-activity due checks use the same server contracts. Review, Profile, Quiz, Admin and
achievement qualification share the public memory projection. Historical mastery,
original schedules, source histories and permanent awards are preserved.

## Guarded deployment

The reviewed `deploy/release_memory.py` flow used an exact21-file backend patch and a
complete Web/PWA build. It preserved all unrelated live runtime files and dependencies;
the environment differed only in APP_VERSION. The local-only migration CLI guard was not
weakened. Production operations used the separate candidate-image operator and aggregate,
secret-free reports.

Sequence: **prepare and initial backup -> build -> network-disabled smoke -> isolated
PostgreSQL apply/repeat/audit -> idle/writer inventory -> API stop and fresh backup ->
fresh quiescent-clone apply/repeat/audit -> production apply/audit -> policy enable while
the legacy API was stopped -> compatible API health -> Web activation**.

- Remote root: `/home/zhangzhiwei/apps/easyspeak`
- Current backend: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261111-184800`
- Current Web: `/home/zhangzhiwei/apps/easyspeak/releases/web-20261111-184800`
- Previous backend/Web: `20261110-234040` release directories.
- Release state and private backups:
  `/home/zhangzhiwei/apps/easyspeak/releases/memory-20261111-184800`
- Candidate image:
  `sha256:9979edefae85b2dcfad7c105dde5fce2c39184cf387c1514df231b8010a8111f`
- Backend archive SHA256:
  `267fcde20fe76ae1f3859445ce93a69d1186b9ddfb1b095cadd7ab3526f286bb`
- Web archive SHA256:
  `d87ff726551448405651818c08fccfb08b76831d85df66428b00d21bc20e8605`

The first candidate smoke exposed a missing required DailyContent category in the new
fixture. It was corrected and covered by a regression in `3fffb99`; the real local smoke,
69 release-tool tests and production network-disabled candidate smoke then passed. Two
initial isolated clone-check attempts failed closed before a readable restored schema;
production stayed live and unmodified. Manual restore/report checks and a traced clean
clone passed. The sanitized wrapper did not retain the first restore error, so no
transient root cause is claimed. The final quiescent-clone gate passed without correction.

## Migration and preservation

The initial production-shaped clone and the fresh quiescent clone both completed explicit
apply, repeat and audit before activation. Final production audit reports:

- 164 distinct seed candidates and164 memory states;0 remaining seeds on repeat.
- 138 eligible distinct historical mastered items and138 preserved mastered states.
- 0 mastered losses and0 preserved-date mismatches.
- 157 retained non-null schedules, nine overdue schedules and seven stable fallbacks.
- 14 active wrong candidates, including seven quiz-only candidates.
- 0 duplicate progress rows,0 conflicting progress items and0 hidden imported items.
- One completed migration and an active policy; legacy writes remain stopped.

Post-release read-only counts remained four users,157 progress rows and75 quiz records.
Published-browser verification created no production memory events, activity contexts or
final receipts. No source histories or awards were deleted or replayed as new activity.

## Backups and freeze-only rollback

Both dumps were validated with `pg_restore --list`, restored into isolated PostgreSQL16
clones and retained mode0600. The copied runtime environment is also0600.

- Initial backup: `database.dump`,240215 bytes, SHA256
  `d743c7ee423c31f1bda1f0525f42542cf5b712e33f8fb55d0c2c190d641a8771`.
- Quiescent backup: `quiescent.dump`,240215 bytes, SHA256
  `7fb6c5b749107336e01bdaa8989f30722e58c7c1424bdec4f2de07b8a93cf4f7`.

Do **not** restore either dump over newer answers and do not start the old independent
scheduler. If an operational stop is required, use the strong freeze, which drains
admitted writers, commits the policy fence and retains compatible readers, new tables,
receipts and all history:

```sh
python3 /tmp/easyspeak-memory-release-20261111-184800/release_memory.py freeze \
  --release 20261111-184800 \
  --folder /tmp/easyspeak-memory-release-20261111-184800 \
  --root /home/zhangzhiwei/apps/easyspeak
```

This command was tested offline but not executed against the healthy live release.
Frozen policy requires explicit reconciliation before any later enable; the operator
refuses automatic re-enable. The inherited old-image/database rollback methods are
deliberately forbidden for this release.

## Verification

- Local full acceptance before release:444 backend collected =410 passed +34 opt-in
  PostgreSQL skips;492 browser tests passed; lint/build passed. Actual core PostgreSQL
  evidence remains33 passed +one SQLite-only fixture skip.
- Release tooling after the smoke correction: **69 passed**. Web changelog: **11 passed**.
  Production build passed with92 PWA precache entries; the existing chunk-size warning
  is nonblocking.
- Candidate feedback nine-builder and memory migration/freeze smoke passed with no
  network, isolated SQLite and no production mounts or provider credentials.
- Runtime path/image/hash/database guards passed after activation. OpenAPI exposes the
  review queue, memory checkpoint and MemoryQueueResponse at version0.13.0.
- **95/95 current public resources** match the committed manifest. Root matches the
  expected index; root and Service Worker return `Cache-Control: no-cache`.
- **23/23 previous hashed/workbox resources** remain byte-identical, preserving existing
  clients and older chunks.
- **165 applicable published-bundle browser cases passed** with business APIs mocked.
  Four cases that directly import Vite-only `/src/*.ts` modules were excluded from this
  published-bundle gate and are covered by the local492-case suite. The other seven
  memory-activity cases also passed a clean focused7/7 rerun.
- Final public health is0.13.0; API is running and PostgreSQL is healthy.

Physical-device audio/PWA behavior and large-dataset performance remain unverified.
Generated published-test screenshots are preserved outside Git under
`/tmp/easyspeak-memory-published-screenshots`; repository design files are unchanged.
The four Trellis tasks remain in_progress pending separately authorized closeout.
