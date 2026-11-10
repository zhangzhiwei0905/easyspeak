# Learning mix and proactive Qwen 0.7.0 - 20261110-105515

Date: 2026-11-10 10:55:15 Asia/Shanghai

## Release disposition

The user approved committing, deploying and archiving the completed
learning-mix and Qwen conversation work on 2026-11-10.

- Work commits: `9f9a67a` (`feat(content): generate ten phrases and ten
  words`), `7ec08e5` (`feat(conversation): require proactive Qwen follow-up
  questions`) and `2bb639a` (`chore(release): prepare v0.7.0`).
- Pre-deployment production health: `0.6.0`.
- Post-deployment public and server-local health: `0.7.0`.
- API activation: **2026-11-10 10:55:15 Asia/Shanghai**, converted from the
  final container's `StartedAt` of
  `2026-11-10T02:55:15.211461312Z`.
- Web release: `20261110-105515`, live at
  `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-105515`.
- API image: `sha256:1004b8d966b9359860b870db9d47de0863a50ce73c97736710aafe890deece58`,
  tagged `easyspeak-api:learning-mix-20261110-105515`.

No database migration, content inventory edit, provider selection change,
credential rotation or paid voice call was performed.

## Delivered behavior

New AI-generated daily content uses exactly ten phrases and ten words.
Default and persisted prompt templates receive the same authoritative counts;
`validate_day` rejects any other count and the existing bounded retry path
retries stale twenty-word output. The rule is generation-only. Existing hidden
future courses and pending revisions remain stock, and existing twenty-word
lessons remain publishable and readable without migration or trimming.

The server-owned Qwen tutor prompt now requires exactly one specific, easy
follow-up question at the end of every normal turn. It treats `yes`, `no`,
`maybe` and other short answers as meaningful and exempts explicit
stop/goodbye turns. `semantic_vad`, interruption cancellation, playback,
admission, quota and settlement behavior are unchanged.

The prompt-only Qwen change does not make acoustically filtered short speech
reach the model and does not prevent echo or noise from causing an active
response to be canceled. Those remain physical-device validation gates.

## Deployment incident and correction

`./deploy.sh --backend` built and started a new container, but its immediate
readiness probe printed a warning before the API was ready. The container then
reported healthy. The first new container still returned `0.6.0` because the
protected server-side `backend/.env` explicitly set
`APP_VERSION=0.6.0`, overriding the source default.

The environment file was backed up to
`/home/zhangzhiwei/apps/easyspeak/backups/env-20261110-105430/backend.env`.
Only `APP_VERSION` was changed to `0.7.0`; the API was force-recreated from the
same image with no rebuild. The final container returned `0.7.0` from both
server-local and public health endpoints. No secret value was printed,
transferred or committed.

The full-release frontend step synchronizes into the live release directory in
place. Therefore the canonical `0.6.0` web directory was overwritten before
the versioned static helper ran. The static rollback tree
`web-rollback-20261110-105515` restores the pre-correction full-deploy
candidate, not a canonical `0.6.0` frontend. An exact frontend rollback requires
rebuilding from commit `bd722fc` and publishing that build through
`deploy/release_web.py`.

## Immutable artifacts and rollback inputs

- Web manifest: 92 files; archive SHA-256
  `59165e0e7b90fb763f01853f276066c9b31d3dc6330f182994727218c52b5855`.
- Public and prepared index SHA-256:
  `1b971932217a35575c3d4407837a46ad85816ecb95236aa99c24150d7714739a`.
- Uploaded helper:
  `/home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-web-20261110-105515`.
- Versioned web release:
  `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-105515`.
- Static rollback candidate:
  `/home/zhangzhiwei/apps/easyspeak/releases/web-rollback-20261110-105515`.
- Previous API image:
  `sha256:3d463b863b66b76abfd38e63baf226f994fc468e97112927da3e5257809e1cd4`,
  tagged `easyspeak-api:qwen-20261110-093647`.
- Protected environment backup:
  `/home/zhangzhiwei/apps/easyspeak/backups/env-20261110-105430/backend.env`.

API rollback is a tagged-image and environment restoration operation after
draining active conversations; it must not blindly restore a database dump.
Web rollback must use `release_web.py`, verifying the manifest and preserving
the current live directory until atomic activation succeeds. The current
release has no schema rollback requirement because it adds no migration.

## Verification

- Full backend suite: **316 passed**.
- Content-focused backend suite: **81 passed**.
- Qwen/conversation/quota focused suite: **72 passed**.
- Frontend lint and production build passed.
- Changelog browser suite: **6 passed** locally before final build.
- The same 6 changelog tests passed against the actual public HTTPS deployment
  at 390 px and 1440 px.
- Public `index.html` SHA-256 exactly matched the prepared manifest.
- The live web symlink points to `releases/web-20261110-105515`.
- Public and server-local `/api/v1/health` both returned
  `{"status":"ok","version":"0.7.0"}`.
- `git diff --check` passed before deployment.

## Remaining acceptance

No new paid Qwen session was run for implementation or release. No physical
microphone, speaker, headphone, echo, silent-playback or human barge-in test was
performed. The deployed prompt may improve follow-up behavior only after a
learner turn reaches the model. Short-answer VAD filtering and false
echo-triggered interruption remain unverified in production and must not be
reported as fixed.

The existing seven-day twenty-word inventory remains intentionally unchanged.
The first new ten-plus-ten replenishment is expected only after current stock
no longer covers a runway date.
