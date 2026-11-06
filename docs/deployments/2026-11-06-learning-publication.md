# Learning And Reviewed Publication Release 20261106-103303

Date: November 6, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.
Backend and Settings release version: `0.3.0`.

## Scope

Deploy the eleven approved learning-quality changes: trimmed incorrect SFX,
sequential answer pronunciation and queued Continue, consistent feedback/mastery
controls, phonetic meanings, spelling audio hints, word favorite synchronization,
Shanghai timestamps/business dates, durable generation history, reviewed
publication, explicit quiz progress counts, and quiz/review isolation.

The user explicitly authorized production deployment in this chat. This did
not authorize publishing pending lesson content on the administrator's behalf.
No native application binary was installed or published.

## Safety And Migration

- Staged from the existing live backend, overlaying exactly 17 listed Python
  files. Server `.env`, database connection, JWT signing key, admin key,
  dependencies and Dockerfile were preserved; effective running/Compose
  environment values were compared without printing credentials.
- Added `generation_jobs` and `content_revisions` tables through existing
  idempotent startup schema creation.
- Preserved 11 already-public lessons. Seven existing future lessons were
  retained in their original rows, marked hidden and copied into pending-review
  revisions. Their original historical generation time is unknown; the new
  draft creation time is not presented as that generation time.
- Existing counts remained: 18 lesson days, 180 phrases, 360 words, 4 users,
  148 progress rows, 55 quiz records, 17 review logs, 9 learning sessions,
  9 favorites, 7 achievement records. Review progress fingerprint unchanged
  during the read-only live checks.
- No historical review records deleted; no pending revision approved; no paid
  provider calls or production learning/favorite writes during verification.
- PostgreSQL service was not restarted. Only the API container was recreated.
- Old hashed static resources were retained; frontend switched by atomic symlink.
- Incorrect SFX uses a new URL and is included in PWA precache. Publication-
  sensitive API paths now use NetworkOnly, so an updated service worker cannot
  fall back to pre-review cached lesson data. TTS caching remains unchanged.
- Corrected the existing PostgreSQL-incompatible DISTINCT/ORDER BY theme query:
  group by theme and sort by its latest date. The compatibility image includes
  an equivalent corrected read endpoint.

## Artifacts

Server root: `/home/zhangzhiwei/apps/easyspeak`.

- Backend: `releases/backend-20261106-103303`.
- Web: `releases/web-20261106-103303`.
- Previous backend: `releases/backend-20261105-175044`.
- Previous web: `releases/web-20261106-085119`.
- Upload: `releases/upload-learning-20261106-103303`.
- State and checks: `releases/learning-20261106-103303/state.json`,
  `postgres-new-smoke.log`, `postgres-compat-smoke.log`.
- Private PostgreSQL dump: same record directory, `database.dump`, 114303 bytes,
  permissions 0600 within private directory; `pg_restore --list` passed.
- Backup SHA256:
  `ba0512aeb25d06f7a0f89d41c5848a41b03ec81f216e245665e720fda9854af4`.
- New image: `easyspeak-api:learning-20261106-103303`,
  `sha256:219cd3d9ef546ecabde4dd797a7c0e08364f7c1268b1017c65fcfe435032fd67`.
- Guarded rollback image: `easyspeak-api:learning-compat-20261106-103303`,
  `sha256:43cc38a21c6ef884eeadc7474702164f0d6716c20b85acdd68ff127a1458960b`.
- Public index SHA256:
  `3aed9bfc49ecd27ef44308fe9d0ea17cf716f25fa466c266891ba7780cddd48d`.
- Main JS: `/assets/index-CKyz8A3z.js`; CSS: `/assets/index-DfeZGbnY.css`.
- Local release/browser evidence:
  `/private/tmp/easyspeak-release-20261106-103303/verification.json`
  and its Settings/dictionary/search/voice screenshots.

## Verification

- Backend suite: 188 passed before packaging; focused daily/publication checks
  after the PostgreSQL query correction: 14 passed.
- Local frontend focused regression: 25 passed. The preceding implementation
  full suite of 163 and final focused 24 remain historical evidence; the full
  frontend suite was not rerun in the deployment turn.
- Release helper tests: 16 passed; lint/build/diff whitespace checks passed.
- Both new and compatibility images tested against a private restored
  PostgreSQL 16 clone on an internal Docker network. No test connected to the
  production database or called paid providers.
- Clone checks: migration count/progress preservation and idempotence, seven
  future drafts, preserved old content, authenticated publication, unchanged
  IDs, idempotent repeat approval, quiz no-review writes, hidden direct-ID
  rejection, concurrent approval (one approved / one 409), exact 09:00 release,
  and concurrent release (one lesson).
- Compatibility checks: public daily/detail/search/theme, learning and quiz
  reads do not reveal hidden drafts; administrator writes return 503; automatic
  generation is disabled.
- Live API healthy at v0.3.0. Today/list/theme/category APIs healthy; all seven
  unpublished direct IDs return 404; admin review requires authorization;
  favorites expose normalized word forms. Read-only authenticated verification
  used a server-generated token for an existing account without logging secrets
  or calling a login/write endpoint.
- All 64 public resources match the local manifest hashes. Settings' visible
  version/date/full release summary match source and live API at 390/1440px,
  with no page errors.
- 25 browser tests passed against the actual published frontend bundle,
  including six-width feedback, sequence/cancellation, favorites, spelling,
  mastery light/dark, review UI and three browser timezones. Business APIs were
  mocked and service workers blocked for these tests; no production user writes.
- Physical-device output quality and installed PWA upgrade behavior remain
  user acceptance items.

## Rollback

Do not tag the unmodified old image back to latest: its direct detail/quiz
paths can expose hidden content, and its generation jobs automatically publish.
Use only the verified compatibility rollback while this release is current:

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-learning-20261106-103303/release_learning.py rollback --release 20261106-103303 --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-learning-20261106-103303 --root /home/zhangzhiwei/apps/easyspeak'
```

This restores the prior frontend with new asset URLs retained and the previous
backend with publication read guards. Content-management writes and automatic
generation are disabled in that recovery mode. It preserves the database,
revision history and subsequent user activity. A live rollback was not executed;
the compatibility image was exercised on the restored PostgreSQL clone.

Do not restore the database dump as routine rollback: that would erase newer
user activity. Retain it for separately reviewed disaster recovery.
