# v0.14.1 learning completion, audio and mobile polish release - 20261113-101400

Date: 2026-11-13 10:14:00 Asia/Shanghai

## Authorization and identity

The user explicitly authorized deployment, the reviewed task commits and task
archival. No Git push, native sync, paid provider call, production learning write
or unrelated receipt-repair deployment was performed.

- Public application: https://easyspeak.amazingzz.xyz
- Previous/candidate version: **0.14.0 -> 0.14.1** (PATCH for learning UX fixes).
- Feature commit: `bc697d0` (`fix(learning): polish completion audio and mobile experience`).
- Release preparation: `757598d` (`chore(release): prepare v0.14.1 learning experience update`).
- Web release and changelog identity: `20261113-101041` /
  **2026-11-13 10:10:41 Asia/Shanghai**.
- API container started: `2026-11-13T02:13:31.444012933Z` =
  **2026-11-13 10:13:31.444012 Asia/Shanghai**.
- Web symlink changed: **2026-11-13 10:14:00.599084 Asia/Shanghai**.
- Final release phase: **live**; public and server-local health both return
  `{"status":"ok","version":"0.14.1"}`.

## Shipped behavior

Single-type Learn completion now identifies the finished phrase/word check-in
and guides the learner to the other available type. Only the server's explicit
daily completion flag produces the daily title. Home shows Continue Learning
when valid progress exists, while more specific draft, pending-save, review and
repractice labels retain priority.

Exposure prefetches the current and next example bodies with bounded URL-deduplicated
requests. Only stage one chains target pronunciation to its matching example;
manual playback changes, item changes and recall do not replay stale examples.
Answer media rejection, synchronous errors, aborts and a stalled play promise
release one queued Continue. Recall controls are equal and centered, long mobile
word spelling stays on one line without overflow, and Review sessions omit the
opening memory badge while the two-state overview remains.

There is no API schema, learning rule, memory schedule, database migration,
production backfill, native or provider change.

## Guarded deployment

Used the reviewed versioned `deploy/release_simplified_learning.py` flow. Its
three-file package contained `app/config.py`, `app/routers/review.py` and
`app/schemas/user.py`; only `app/config.py` differed from the live runtime. The
staged runtime audit recorded exactly `runtime_changed_files: [app/config.py]`.
The unrelated dirty `app/routers/learn.py` and its tests were not included.

Prepare verified exact archive membership/digests, all static hashes and the
config/manifest version. The environment was preserved except APP_VERSION. API
activation passed the admission/transport idle guard and wrong-version
restoration remained available. Production sequence: **prepare -> build ->
network-disabled candidate smoke -> idle-guarded backend activation -> 0.14.1
health verification -> static hash verification -> atomic Web activation**.

- Remote root: `/home/zhangzhiwei/apps/easyspeak`
- Private upload/tools: `/tmp/easyspeak-learning-polish-release-20261113-101041`
- Release state/backup: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261113-101041`
- Previous backend/Web: `backend-20261112-161229` / `web-20261112-161229`
- Current backend/Web: `backend-20261113-101041` / `web-20261113-101041`
- Candidate image: `sha256:3f073c8d34b3063c7fe843499bbcc9996b77aa493f7d69ead2bf6ca969cf49a0`
- Previous image: `sha256:a062015ced141548a8e8b6444a00141e2ec65f39c6566059c52a4017941ec937`
- Rollback tag: `easyspeak-api:rollback-20261113-101041`
- Backend archive SHA256: `3d512e96ce9fc35ee3dc6ec6baeb60418db62b2d68966c8eb638ccfefc3df200`
- Web archive SHA256: `6fa556e573ce25c9fe89c7a7860a4badc032420e99db6c2562e4cb0ced062ed8`
- Web index SHA256: `3730aae0f675071df62c6da6a3df5b52921beb9c731df3a77d661be8aad7da6b`

## Backup and rollback

The validated PostgreSQL custom-format backup is
`/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261113-101041/database.dump`,
**324,224 bytes**, mode `0600`, SHA256
`683db5a8b5f6ebaa9b457a799bae21a48aae0a0133d01baa3cccb1c8f442a907`.
`pg_restore --list` passed during preparation and post-deploy verification. No
migration or restore was performed.

If rollback is required, inspect that this release remains active and all
admission/transport leases are idle, then run on the server:

```sh
python3 /tmp/easyspeak-learning-polish-release-20261113-101041/release_simplified_learning.py rollback \
  --release 20261113-101041 \
  --folder /tmp/easyspeak-learning-polish-release-20261113-101041 \
  --root /home/zhangzhiwei/apps/easyspeak
```

The guarded rollback restores the previous backend/image/environment and prior
Web entry while retaining both asset generations. It refuses stale targets and
does not restore the database dump over newer user data.

## Live evidence

- Pre-deploy live version: **0.14.0**; post-deploy live version: **0.14.1**.
- Frontend lint/build passed; only the existing large-chunk advisory remained.
  Local full Web suite: **514/514 passed**. Release-notes suite: **12 passed**.
- Release tooling: **80 passed**, including exact scope, environment retention,
  idle guards, wrong-version restoration and stale rollback rejection.
- Candidate network-disabled SQLite smoke passed; no production database or
  provider credentials were used.
- **95/95 public resources** matched the committed build manifest. **6/6 previous
  hashed/workbox resources** remained byte-identical. Settings and administrator
  changelog content matched version, timestamp and summary at 390px and 1440px
  with no page errors. Invalid voice authentication was rejected.
- Published-bundle learning/completion/audio/review/changelog suite: **120/120
  applicable checks passed**. Two development-only direct `/src/*.ts` prefetch
  module checks were excluded and passed in the local 514-test suite.
- API startup logs are clean. Browser business APIs were mocked and service
  workers blocked: **0 production writes, 0 paid calls**.

Evidence is under `/tmp/easyspeak-learning-polish-release-20261113-101041`;
published Playwright output is under `web/test-results/`. Physical-device audio
autoplay, silent-mode/interruption behavior and real network caching remain
outside this browser-emulation evidence and require manual device validation.
