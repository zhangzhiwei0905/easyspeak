# v0.16.0 daily theme cover automation release - 20261113-153316

Date: 2026-11-13 15:35:27 Asia/Shanghai

## Authorization and identity

The user explicitly authorized production deployment. The approved acceptance
scope was one newly generated draft and its cover, followed by rejection of that
test draft. No Git push, native sync, historical cover backfill or unrelated
learning/receipt repair was deployed.

- Public application: https://easyspeak.amazingzz.xyz
- Previous/candidate version: **0.15.1 -> 0.16.0** (MINOR feature release).
- Feature commit: `5e01f66` (`feat: automate daily draft covers`).
- Release preparation: `06fd704` (`chore(release): prepare v0.16.0 daily cover automation`).
- Web release and changelog identity: `20261113-153316` /
  **2026-11-13 15:33:16 Asia/Shanghai**.
- API container started: `2026-11-13T07:35:18.319657561Z` =
  **2026-11-13 15:35:18.319657 Asia/Shanghai**.
- Web symlink changed: **2026-11-13 15:35:27.483922 Asia/Shanghai**.
- Final release phase: **live**; public and server-local health both return
  `{"status":"ok","version":"0.16.0"}`.

## Shipped behavior

Autofill, manual preview and regeneration now start a draft-owned asynchronous
cover job after the content draft commits. Review metadata separates text and
image status, timestamps, durations and models. The administrator can preview
the actual draft cover or dynamic category fallback and retry a failed cover;
content review and publication remain independent of artwork failure.

Publication transfers draft artwork with theme and late-result guards. A late
result only fills a matching live lesson whose cover is still empty. Rejected
drafts cannot start or retry paid artwork. Historical drafts and published
lessons are not backfilled, and category defaults remain dynamic fallbacks.

The startup migration adds only nullable `content_revisions.image_path`. No
historical timestamp, image association, learning rule or provider configuration
was changed.

## Guarded deployment

Used the new `deploy/release_daily_cover.py` wrapper around the reviewed
versioned feedback flow. Its exact nine-file runtime patch was `app/config.py`,
`app/main.py`, `app/models/content_revision.py`, Admin/Daily routers, and the
autofill/gen-jobs/image/publication utilities. The staged runtime audit matched
exactly those files. Unrelated dirty Learn/memory files were not packed.

Preparation verified exact archive membership/digests, all 97 static files and
the config/manifest version. The environment was preserved except APP_VERSION.
Production sequence: **prepare -> build -> network-disabled candidate smoke ->
idle-guarded backend activation -> 0.16.0 health verification -> full static
verification -> atomic Web activation**.

- Remote root: `/home/zhangzhiwei/apps/easyspeak`
- Private upload/tools: `/tmp/easyspeak-daily-cover-release-20261113-153316`
- Release state/backup: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261113-153316`
- Previous backend/Web: `backend-20261113-143245` / `web-20261113-143245`
- Current backend/Web: `backend-20261113-153316` / `web-20261113-153316`
- Candidate image: `sha256:ca85a1e5684b271b78aa447e7e6b7dd6dd45658b97642faa7ef1a27dfcd915ae`
- Previous image: `sha256:0f1e4efa21ff1669ef7f6f06f380c4af06ec98d0dfac1d00659c823f8d0596cb`
- Rollback tag: `easyspeak-api:rollback-20261113-153316`
- Backend archive SHA256: `881e5e1419628b9b9e436486e1e28fbe7ece97866e408fcae458d15f0b3ec645`
- Web archive SHA256: `11ce12537ea6351273ff8fe22be739bfd9d4e99d4032e6bbdb8def0e17ed2592`
- Web index SHA256: `0198f386d8036f2dc90cd436a1892f086201175591ff25a9efe3f68a685a885e`

## Backup and rollback

The validated PostgreSQL custom-format backup is
`/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261113-153316/database.dump`,
**334,924 bytes**, mode `0600`, SHA256
`20dd9a703e45f0bb5236f0a5f60c4da236c735bbd878b77e27602f7f13a47477`.
`pg_restore --list` passed during preparation and post-deploy verification. No
database restore was performed.

If rollback is required, confirm this release remains active and all
admission/transport leases are idle, then run on the server:

```sh
python3 /tmp/easyspeak-daily-cover-release-20261113-153316/release_daily_cover.py rollback \
  --release 20261113-153316 \
  --folder /tmp/easyspeak-daily-cover-release-20261113-153316 \
  --root /home/zhangzhiwei/apps/easyspeak
```

The guarded rollback restores the previous backend/image/environment and prior
Web entry while retaining both asset generations. It refuses stale targets and
does not restore the database dump over newer user data. The additive nullable
column is harmless to the previous backend.

## Live evidence

- Pre-deploy live version: **0.15.1**; post-deploy live version: **0.16.0**.
  Server-local OpenAPI reports `0.16.0` and includes both draft-cover endpoints.
  API startup and acceptance logs contain no traceback or application error.
- The startup migration produced `content_revisions.image_path = NULLABLE`.
  Before acceptance there were zero draft image paths and zero `revision_image`
  jobs. After acceptance and rejection, no other revision has an image path and
  exactly one `revision_image` job exists: the authorized test. The original six
  pending revisions remain pending.
- One new preview for **2026-12-01** generated revision
  `196125f0227c41e7b1222dd96416fde6`, theme **看医生**. Text generation used
  `deepseek-v4.1-flash-1017`, started `2026-11-13T07:36:56.370450Z`, finished
  `2026-11-13T07:39:01.333613Z`, duration **124,963 ms**. The independent cover
  job used `wan2.7-image-pro`, started `2026-11-13T07:39:01.387947Z`, finished
  `2026-11-13T07:39:42.108877Z`, duration **40,720 ms**.
- The real cover endpoint returned HTTP 200, `image/webp`, **233,172 bytes**,
  SHA256 `690aad9cd343e98fa6b6ac232da0c9679ef5ef96c3fbd98e6f7c5b286aac4c45`.
  Visual inspection confirmed a coherent doctor/clinic scene in the existing
  geometric cut-paper style. The draft was then rejected as an acceptance-only
  test; no `DailyContent` exists for 2026-12-01 and nothing was published.
- **97/97 public resources** matched the committed build manifest. **55/55
  previous hashed/workbox resources** remained byte-identical. Settings and the
  administrator changelog matched version, timestamp and summary at 390px and
  1440px with no page errors. Invalid voice authentication remained rejected.
- Published-bundle review suite: **9/9 passed**, covering independent text/image
  times, responsive previews, legacy no-backfill display, retry polling and
  rejected-revision retry removal. Business APIs were mocked in browser tests.
- Final pre-release backend suite: **484 passed, 34 skipped**. Release tooling:
  **86 passed**. Changelog: **12 passed**. Frontend lint/build passed; only the
  existing large-chunk advisory remained. Candidate network-disabled SQLite
  smoke verified idempotent nullable migration, independent metadata, dynamic
  fallback and draft association without provider or production database access.

Exactly one real text generation and one real image generation were used for
acceptance. No automatic paid retry, historical batch operation or production
learning/quiz/review write occurred. Evidence is under the private upload/tools
path above; browser screenshots and verification JSON are in the local temporary
release folder and `web/test-results/`.
