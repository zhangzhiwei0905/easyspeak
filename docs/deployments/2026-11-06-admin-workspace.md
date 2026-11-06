# Admin Workspace Release 20261106-113036

Date: November 6, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.
Backend and Settings version: `0.3.2`.

## Released

- Review defaults to pending and sorts by scheduled release ascending, with
  deterministic creation/ID ties across pages. Generation/storage and release
  times remain visible.
- Content Management has distinct Review, Content Library and Generation
  Exceptions views. No missing-date inventory, runway gap counts, ordinary
  manual-fill button, or duplicated AI-settings autofill card.
- One compact autofill switch/status; configuration and backend fill cadence
  remain unchanged.
- Stored library uses server search/filter/pagination: date/theme/phrase/word
  keyword, canonical major theme and public/hidden status. Default ten rows,
  optional 20/50; filters/page/size survive editor round trips in URL state.
  Chinese IME Enter is guarded.
- Exceptions display only latest unresolved content attempts per date, with
  model, times and redacted errors. Explicit admin retry reuses a running job
  for that date in the single-worker registry, otherwise creates a new durable
  attempt. Failed retry keeps the error detail; successful generation resolves
  old failure entries but still creates pending review, not public content.
- Existing inventory/all/job-history APIs remain for compatibility and diagnosis.
  No schema change in this release.

## Safety And Artifacts

Server root: `/home/zhangzhiwei/apps/easyspeak`.

- Web/backend: `releases/web-20261106-113036`,
  `releases/backend-20261106-113036`.
- Previous web/backend: `releases/web-20261106-110128`,
  `releases/backend-20261106-110128`.
- Upload helpers: `releases/upload-learning-20261106-113036`.
- State, private backup and PostgreSQL smoke logs:
  `releases/learning-20261106-113036/`.
- PostgreSQL custom dump: `database.dump`, 148279 bytes, 0600 within private
  directory; `pg_restore --list` passed.
- Dump SHA256:
  `e0c0dee970bdc73954607645d3196495f51e1b41cb319ceee938a6995bdd6bd9`.
- New image:
  `sha256:047adac6652062c142e93ee65592df6311a0c2e79c779bf0701c6520085d6278`.
- Guarded rollback image:
  `sha256:8ae9aeecc45493e611f823b70aea835c15ab69361a638756ad28b1e84c70161e`.
- Public index SHA256:
  `4065080cc878a20e153423b25bacabcd6b3bd2a102191754852e66ae9d48fb3b`.
- Main JS `/assets/index-C9khwWaj.js`, CSS `/assets/index-CWIgQtQb.css`.
- Local evidence: `/private/tmp/easyspeak-release-20261106-113036/`.

Server source was staged from the previous live backend with the existing
17-file patch manifest. Dependencies, server secrets, Dockerfile, data and
configuration were retained; effective database/JWT/admin environment matched.
Only API was recreated, not PostgreSQL. Static asset URLs retained on atomic
frontend activation. No generation, lesson approval, user activity write,
paid call, Git commit or archival was performed in production.

## Verification

- Backend full suite: 196 passed.
- Local focused frontend: 24 passed; final workspace rerun after IME guard:
  12 passed. Includes mobile/desktop light/dark layouts, switch persistence and
  failure, URL-state recovery, pagination/size/search/filter combinations,
  exception details/retry failures/resolution, and original review actions.
- Release helper tests: 16 passed. Lint, production build and diff check passed.
- Internal-network PostgreSQL clone/new+compatibility image checks passed,
  including actual stored library search/category/visibility filters and global
  deadline ordering, plus existing publication/rollback/concurrency contracts.
- Live API v0.3.2, library total 18; seven pending review dates ordered
  November 7 through 13. Eleven days public; seven future days still hidden.
  Current exception count zero. User progress fingerprint and legacy row
  counts unchanged during read-only checks.
- 24 browser regressions passed on actual published bundle with mocked business
  APIs and blocked service workers; no test writes reached production.
- All 64 published resources match the local manifest. Visible Settings
  version/date/full summary match source and live health at 390/1440px.
  No page errors in public-bundle verification.

## Rollback

Only while this release is current:

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-learning-20261106-113036/release_learning.py rollback --release 20261106-113036 --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-learning-20261106-113036 --root /home/zhangzhiwei/apps/easyspeak'
```

Uses PostgreSQL-tested compatibility backend and old index with new asset URLs
retained. It disables old administrative writes/autofill and preserves all newer
database/user data. Do not restore the database snapshot for routine rollback.
No live rollback was executed.
