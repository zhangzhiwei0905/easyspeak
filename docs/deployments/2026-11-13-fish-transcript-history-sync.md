# v0.15.1 Fish transcript history sync release - 20261113-143245

Date: 2026-11-13 14:34:39 Asia/Shanghai

## Authorization and scope

The user explicitly authorized the reviewed three-commit deployment plan. No
Git push, task archival, new paid session, production learning write or
provider switch was performed. The administrator had selected Fish Audio
before this release; **Fish Audio remains selected**.

- Public application: https://easyspeak.amazingzz.xyz
- Previous/candidate version: **0.15.0 -> 0.15.1** (PATCH for transcript repair).
- Fix commit: `b1ce514` (`fix(conversation): repair Fish transcript history sync`).
- Release preparation: `57ecde6` (`chore(release): prepare v0.15.1 Fish transcript fix`).
- Release/changelog identity: `20261113-143245` /
  **2026-11-13 14:32:45 Asia/Shanghai**.
- API container started: `2026-11-13T06:34:18.338998166Z` =
  **2026-11-13 14:34:18.338998 Asia/Shanghai**.
- Web symlink changed: **2026-11-13 14:34:39.413942 Asia/Shanghai**.
- Final release phase: **live**; public and server-local health return
  `{"status":"ok","version":"0.15.1"}`.

## Root cause and shipped fix

Read-only live inspection found that Fish's completed session history returns
message text in `items[].content`, while v0.15.0 read the early fixture's
`items[].text`. It therefore skipped every real user/assistant message. Fish
can also briefly return `items=[]` after completion; v0.15.0 sealed that empty
page as ready and removed it from the retry scan.

The fix reads the real `content` field with a bounded legacy `text` fallback.
A completed positive-duration call with no messages stays pending, prior
non-empty text is retained, and the worker retries legacy empty-ready rows
with positive duration. Settlement remains independent and idempotent. No
schema, browser, prompt, provider or accounting-rule change was required.

## Guarded deployment

Used the existing `deploy/release_fish_audio.py` versioned flow. Preparation
verified exact archive membership/digests, all 97 Web files, release identity
and version. The staged runtime audit recorded exactly:
`runtime_changed_files: [app/config.py, app/utils/fish_audio.py]`. The
unrelated dirty Learn/memory files were not packed.

An active Fish admission initially blocked activation. Preparation, build and
network-disabled smoke continued without interrupting it; backend activation
ran only after the admission/transport counts reached **0/0**. The environment
was preserved except `APP_VERSION`, and automatic old-image restoration
remained available.

- Remote root: `/home/zhangzhiwei/apps/easyspeak`
- Private upload/tools: `/tmp/easyspeak-fish-transcript-release-20261113-143245`
- Release state/backup: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261113-143245`
- Previous backend/Web: `backend-20261113-141404` / `web-20261113-141404`
- Current backend/Web: `backend-20261113-143245` / `web-20261113-143245`
- Candidate image: `sha256:0f1e4efa21ff1669ef7f6f06f380c4af06ec98d0dfac1d00659c823f8d0596cb`
- Previous image: `sha256:0757c2c600fe9c05b9ab1ac94257a7ccae6ad808f126904f95fd6d1d381e19d3`
- Rollback tag: `easyspeak-api:rollback-20261113-143245`
- Backend archive SHA256: `e96766cd640ef4442286122c326b2ce997c367f5446344ea2e03e3fdac0ef1d4`
- Web archive SHA256: `d421f33f7b63bc04dcf65fcb3cc82378e923160a126a2d59ef3f1c8d37c673fe`
- Web index SHA256: `914acd75dd3cc227d8f231639b91005f3c2d38d447750daaefe2a3699328efa3`

## Backup and rollback

The validated PostgreSQL custom-format backup is
`/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261113-143245/database.dump`,
**326,286 bytes**, SHA256
`c33e5bbaeaa5f3118c46a25d3fcfdb49a64f4710a7c07690c47d6c1a8e5371c9`.
`pg_restore --list` passed during preparation. No migration or database restore
was performed.

If rollback is required, confirm this release remains active and all
admission/transport leases are idle, then run:

```sh
python3 /tmp/easyspeak-fish-transcript-release-20261113-143245/release_fish_audio.py rollback \
  --release 20261113-143245 \
  --folder /tmp/easyspeak-fish-transcript-release-20261113-143245 \
  --root /home/zhangzhiwei/apps/easyspeak
```

Rollback restores the previous backend/image/environment and prior Web entry
while retaining both asset generations. It refuses stale targets and does not
restore the database dump over recovered transcript text or newer user data.

## Live evidence

- Pre-deploy provider: **Fish Audio**; post-deploy provider: **Fish Audio**.
- The originally affected settled session changed from an empty ready snapshot
  to **28 English messages**, retaining `136` provider-reported seconds and
  exactly **one** consume transaction.
- The following settled session contains **83 English messages**, `447`
  provider-reported seconds and exactly **one** consume transaction. Neither
  session was recreated and no duration was re-debited during transcript repair.
- Two failed/unjoined zero-duration sessions retain their valid empty snapshots
  and are not included in the legacy positive-duration repair scan.
- Public `/api/v1/health` is `0.15.1`; `/conversation/history` returns HTTP 200.
  Public index hash matches the manifest and the published main bundle contains
  `0.15.1`. Missing Authorization on the history API retains HTTP 422 and the
  no-store route behavior. No user transcript text was printed or copied into
  logs, tests, commits or this record.
- Candidate network-disabled smoke passed. API startup logs are clean. No new
  Fish session, paid call, audio stream or transcript deletion was created.
- Focused Fish suite: **18 passed**. Complete backend suite: **435 passed, 34
  skipped**. Release tooling: **83 passed**. Frontend lint/build passed and
  changelog suite: **12 passed**.

The data-level history synchronization defect is closed. Physical device audio,
mainland WebRTC quality, real interruption, provider cost, authenticated
history-page rendering, reconnect gap repair and persistent deletion remain
separate live acceptance gates. The task stays active and unarchived.
