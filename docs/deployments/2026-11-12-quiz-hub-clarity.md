# v0.13.3 Quiz hub clarity release - 20261112-142028

Date: 2026-11-12 14:20:28 Asia/Shanghai

## Authorization and identity

The user explicitly authorized deployment, the reviewed commit plan and task
archival. No Git push, native sync, paid provider call or unrelated receipt-repair
deployment was performed.

- Public application: https://easyspeak.amazingzz.xyz
- Previous/candidate version: **0.13.2 -> 0.13.3** (PATCH for a UI clarity fix).
- Feature commit: `035f6ee` (`fix(quiz): clarify answer totals and review entry`).
- Release preparation: `49daf6c` (`chore(release): prepare v0.13.3 quiz hub update`).
- Web release and changelog identity: `20261112-141638` /
  **2026-11-12 14:16:38 Asia/Shanghai**.
- API container started: `2026-11-12T06:19:47.598121562Z` =
  **2026-11-12 14:19:47.598121 Asia/Shanghai**.
- Web symlink changed: **2026-11-12 14:20:28.043006 Asia/Shanghai**.
- Final release phase: **live**; public and server-local health both return
  `{"status":"ok","version":"0.13.3"}`.

## Shipped behavior

The Quiz hub now distinguishes `累计答题` from `本周已答`. The existing cumulative
65 answers and current-week 30/50 remain unchanged, including the 60% progress
track and Shanghai calendar-week boundary. The Quiz-page spaced-review prompt
and `/review` shortcut are removed; lightning, theme and wrong-answer Quiz modes
remain available. Review, Home and Learn completion navigation was not changed.

There is no statistics, QuizRecord, memory schedule, database schema, native or
provider change.

## Guarded deployment

Used the reviewed versioned `deploy/release_simplified_learning.py` flow. Its
three-file package contained `app/config.py`, `app/routers/review.py` and
`app/schemas/user.py`; only `app/config.py` differed from the live runtime. The
staged runtime audit recorded exactly `runtime_changed_files: [app/config.py]`.
The unrelated dirty `app/routers/learn.py` was not included.

Prepare verified exact archive membership/digests, all static hashes and the
config/manifest version. The environment was preserved except APP_VERSION. API
activation passed the admission/transport idle guard and wrong-version
restoration remained available.

- Remote root: `/home/zhangzhiwei/apps/easyspeak`
- Upload/tools: `/tmp/easyspeak-quiz-hub-release-20261112-141638`
- Release state/backup: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261112-141638`
- Previous backend/Web: `backend-20261112-110500` / `web-20261112-110500`
- Current backend/Web: `backend-20261112-141638` / `web-20261112-141638`
- Candidate image: `sha256:453f1d5884068907bae5d7e293b5c09395bc72b756daea13dca4107a0220568d`
- Previous image: `sha256:63f52811eff0eb1932b6dd147218f3ff0ad75995c1a407634199fd768230ff65`
- Rollback tag: `easyspeak-api:rollback-20261112-141638`
- Backend archive SHA256: `344fa8cc625248eb2b8fbd76595f9241103165820a01d41b31b019d085b56502`
- Web archive SHA256: `6aac7faecd2e59eda52a702ddc08d2587223cf4bccbeebe78da012bb470ad180`
- Web index SHA256: `0f219328d741593b477b5069461eb0ad7beb495711772ab543591d77ffad9a1c`

## Backup and rollback

The validated PostgreSQL custom-format backup is
`/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261112-141638/database.dump`,
**288,769 bytes**, SHA256
`5322cee9196931ae7cff0a68218be3c68fdb20f7fcb45a60d5bda36ba210ad64`.
No migration or restore was performed.

If rollback is required, inspect that this release remains active and all
admission/transport leases are idle, then run on the server:

```sh
python3 /tmp/easyspeak-quiz-hub-release-20261112-141638/release_simplified_learning.py rollback \
  --release 20261112-141638 \
  --folder /tmp/easyspeak-quiz-hub-release-20261112-141638 \
  --root /home/zhangzhiwei/apps/easyspeak
```

The guarded rollback restores the previous backend/image/environment and prior
Web entry while retaining both asset generations. It refuses stale targets and
does not restore the database dump over newer user data.

## Live evidence

- Pre-deploy live version: **0.13.2**; post-deploy live version: **0.13.3**.
- Frontend lint/build passed; only the existing large-chunk advisory remained.
- Local Quiz browser suite: **15 passed**; release-notes suite: **12 passed**.
- Release tooling: **76 passed**, including exact scope, environment retention,
  idle guards, wrong-version restoration and stale rollback rejection.
- Candidate network-disabled SQLite smoke passed; no production database or
  provider credentials were used.
- **95/95 public resources** matched the committed build manifest. Settings and
  administrator changelog content matched version, timestamp and summary at
  390px and 1440px with no page errors. Invalid voice authentication was rejected.
- Published-bundle Quiz/style suite: **15 passed** at
  360/390/768/1024/1440/1920px in light/dark mode with reduced motion. Mobile
  and desktop Quiz screenshots were visually inspected.
- API startup logs are clean. Browser business APIs were mocked and service
  workers blocked: **0 production writes, 0 paid calls**.

Evidence is under `/tmp/easyspeak-quiz-hub-release-20261112-141638`; published
Playwright output is under `web/test-results/`.
