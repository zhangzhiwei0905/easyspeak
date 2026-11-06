# Unified Approval And Publication Status 20261106-115332

Date: November 6, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.
Backend/Settings version: `0.3.3`.

## Released

- One status vocabulary across Content Library, editor and review:
  `未审批`, `已审批未发布`, `已发布`, `已驳回`, `已隐藏`.
- Library filters use approval/publication state. Old public/hidden URL
  parameters remain readable for compatibility.
- Approved future lessons show their Shanghai scheduled release in the row and
  editor; they are no longer labeled with ambiguous “not public” text.
- State precedence handles pending replacements, active approvals, later
  rejected drafts, already-public content, rejected content and hidden content.
- No approval decisions, release dates, lesson bodies or user progress changed.

Live evidence:

- Published: 11 lessons.
- Approved awaiting release: one, November 7 Hotel Check-in / 酒店入住, at
  `2026-11-07 09:00:00` Shanghai.
- Pending approval: six lessons, November 8 through 13.
- Rejected/hidden: zero.
- Total library: 18; state counts sum to page total.
- Future approved content remains inaccessible to users before its boundary.

## Safety And Artifacts

Server root: `/home/zhangzhiwei/apps/easyspeak`.

- Web/backend: `releases/web-20261106-115332`,
  `releases/backend-20261106-115332`.
- Previous web/backend: `releases/web-20261106-113036`,
  `releases/backend-20261106-113036`.
- Upload helpers: `releases/upload-learning-20261106-115332`.
- State/backup/PostgreSQL smoke logs:
  `releases/learning-20261106-115332/`.
- Private dump: `database.dump`, 148321 bytes, 0600 in private directory;
  restore listing succeeded.
- Dump SHA256:
  `7c735de3d64dc8cbdfa36ab9782a1c246bff9640b4443635b0deecd82c09e698`.
- New image:
  `sha256:1051c54db7fb3a74f8cda5e4b88ff8d041beabb1c1f3d1c3dd28a65b862c66d9`.
- Guarded compatibility image:
  `sha256:28c9f5df596c8476ea2b48b05e6ce0eca6855af29aeef552a31e5a60587509e8`.
- Public index SHA256:
  `34f5f8873a271f6c11310bd58c6e6c6752ed8a258c80dc1f4e6a08a53ba67698`.
- Main JS `/assets/index-CD8fV2WQ.js`; CSS `/assets/index-a_K1afLO.css`.
- Local release evidence: `/private/tmp/easyspeak-release-20261106-115332/`.

Existing server source and 17-file patch manifest were used. Dependencies,
server configuration, secrets, Dockerfile and database service were preserved.
Only API was recreated. Atomic web activation retained old hashed resources.

## Verification

- Backend full suite: 199 passed. It covers approval-before-release, exact
  09:00 transition, unapproved/rejected/hidden distinctions, approved-over-newer-
  rejected precedence and published-with-pending-replacement behavior.
- Local focused frontend: 25 passed; final admin workspace state run: 20 passed
  across mobile/desktop and light/dark.
- Release helper tests: 16 passed. Lint, build and diff checks passed.
- New and guarded rollback images passed isolated PostgreSQL clone checks,
  including all state filters and approved future metadata.
- Live API v0.3.3 confirms state counts, total consistency, approved release
  metadata and unchanged progress fingerprint/legacy counts.
- A final live-bundle browser/static verification attempt was not executed
  because automatic approval review temporarily returned HTTP 503. This was a
  review-infrastructure failure, not a browser or application failure. Local
  tests against the same versioned bundle passed; the separate public resource/
  version check attempted in that step is likewise unconfirmed for v0.3.3.
- No production generation, approval, user writes, paid calls, Git commit or
  task archival occurred.

## Rollback

Only while this release is current:

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-learning-20261106-115332/release_learning.py rollback --release 20261106-115332 --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-learning-20261106-115332 --root /home/zhangzhiwei/apps/easyspeak'
```

Uses the PostgreSQL-tested compatibility backend and old index while retaining
new static assets. It preserves newer database/user data and does not restore the
backup snapshot. A live rollback was not executed.
