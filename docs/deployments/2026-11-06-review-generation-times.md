# Review Generation Times Release 20261106-110128

Date: November 6, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.
Backend/Settings version: `0.3.1`.

## Investigation

Read-only production inspection confirmed a successful morning autofill:

- Latest autofill pass: completed `2026-11-06 08:57:27` Shanghai, filled one
  missing date, zero failures.
- Lesson date: `2026-11-13`; theme: Library / 图书馆.
- Original stored timestamp: `2026-11-06 08:56:08.623826` Shanghai.
- Review revision timestamp: `2026-11-06 10:41:51.072126` Shanghai, created by
  the previous release's legacy-publication migration, not AI generation.
- No persisted generation jobs existed. This autofill ran before v0.3.0;
  its old in-memory job record disappeared on API recreation. Do not invent a
  historical generation start/finish time from the remaining storage timestamp
  or the whole autofill pass's completion time.

## Released

- Removed standalone generation-history panels from Content Management and AI
  Settings. Backend history/job-polling endpoints remain for durable status
  and diagnosis; no records were deleted.
- Review list now includes theme and actual generation completion/start time.
  Review detail includes actual generation start/finish, duration, source and
  model when a linked job exists.
- Legacy review list/detail explicitly label original storage time and state
  that original generation records are unavailable. Draft creation/migration
  time remains separately labeled.
- Added nullable indexed `generation_jobs.revision_id`, guarded idempotent
  startup migration, and association backfill only from existing job snapshots.
  Review pages batch-load linked metadata rather than scanning history per row.

## Safety And Artifacts

Server root: `/home/zhangzhiwei/apps/easyspeak`.

- Web/backend: `releases/web-20261106-110128`,
  `releases/backend-20261106-110128`.
- Previous web/backend: `releases/web-20261106-103303`,
  `releases/backend-20261106-103303`.
- Uploaded tooling: `releases/upload-learning-20261106-110128`.
- State and PostgreSQL smoke evidence:
  `releases/learning-20261106-110128/`.
- Database dump: same record directory, `database.dump`, 147919 bytes, private
  directory and 0600 permissions; restore listing verified.
- Dump SHA256:
  `0297cd413844da9591e280bb2d01f42323070e22cda58e71b68b666e2f3cbc9f`.
- New image:
  `sha256:f549849fc1704dcd50b6f33faeb855d7d1882fc4b1dcd1ed2d9e181103414cc2`.
- Guarded compatibility image:
  `sha256:285c282cf3a94285f4ae854573138ec63d88fce49a7f842ee280d2eec15d013d`.
- Main JS `/assets/index-kRmQ3eoo.js`;
  index SHA256 `5a7350305940c139d2a2ea670beca3b6ef65ed570c6ebb4f97455d59550f6514`.
- Local verification artifacts:
  `/private/tmp/easyspeak-release-20261106-110128/`.

Staged by overlaying the manifest on the current server source, preserving
server configuration, dependencies and Dockerfile. Database/JWT/admin
environment checked unchanged without printing secrets. Only the API container
was recreated; PostgreSQL service unchanged. Old static asset URLs retained.
The seven pending revisions were not regenerated, approved, or published.

## Verification

- Backend full suite: 192 passed.
- Local focused frontend: 12 passed, covering generation versus legacy storage
  times, panel removal, review actions, mobile/desktop and timezone contexts.
- Release helper tests: 16 passed. Lint, production build and diff checks passed.
- New and guarded compatibility images passed tests on an internal-network
  PostgreSQL clone restored from backup. Checks include old-table upgrade,
  actual job metadata in review, no legacy row/progress changes, public gates,
  publication idempotence, concurrent approval and scheduled release.
- Live API: v0.3.1; 11 days public, 7 future days hidden/pending review.
  Review progress unchanged; original storage timestamps confirmed for all
  seven pending lessons. Library detail exposes null historical generation
  times and the correct original stored timestamp.
- Ten focused browser tests passed on the actual published frontend bundle,
  using mocked business APIs and blocked service workers to avoid test writes.
- Published resources and Settings version/date/full summary are checked by
  `verify_mobile_learning_release.mjs` at 390px and 1440px; its report is stored
  in the local release artifact folder.
- No paid calls, production user-activity writes, lesson approvals, code commits
  or task archival were performed.

## Rollback

Only while this release is current:

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-learning-20261106-110128/release_learning.py rollback --release 20261106-110128 --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-learning-20261106-110128 --root /home/zhangzhiwei/apps/easyspeak'
```

Uses the PostgreSQL-tested compatibility image and old index with retained new
asset URLs. Do not restore the database snapshot as routine rollback; newer
user activity and review history must be retained. A live rollback was not run.
