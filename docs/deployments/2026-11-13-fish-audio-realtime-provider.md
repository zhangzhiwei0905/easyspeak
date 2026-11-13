# v0.15.0 Fish Audio realtime provider release - 20261113-141404

Date: 2026-11-13 14:18:11 Asia/Shanghai

## Authorization and provider boundary

The user explicitly authorized deployment and the reviewed three-commit plan.
No Git push, task archival, paid provider session, production learning write or
global provider switch was performed. **Qwen remains the selected provider.**
Fish Audio is configured and ready locally, but readiness is not live audio,
device, cost or quality acceptance.

- Public application: https://easyspeak.amazingzz.xyz
- Previous/candidate version: **0.14.1 -> 0.15.0** (MINOR for a new provider and
  read-only English conversation history).
- Feature commit: `ae121ac` (`feat(conversation): add Fish Audio realtime provider`).
- Release preparation: `2b7ade0` (`chore(release): prepare v0.15.0 Fish Audio update`).
- Release/changelog identity: `20261113-141404` /
  **2026-11-13 14:14:04 Asia/Shanghai**.
- API container started: `2026-11-13T06:17:36.650302499Z` =
  **2026-11-13 14:17:36.650302 Asia/Shanghai**.
- Web symlink changed: **2026-11-13 14:18:11.298229 Asia/Shanghai**.
- Final release phase: **live**; public and server-local health return
  `{"status":"ok","version":"0.15.0"}`.

## Shipped behavior

Fish Audio is available as the third administrator-selectable English realtime
provider beside ElevenLabs and Qwen. It uses Live 3 WebRTC, the pinned official
browser SDK, server-issued opaque session credentials, no configured audio
recording, account-level termination, provider-reported duration settlement
and balance deadlines. Provider changes affect new calls only; there is no
automatic fallback or in-call provider switch.

Completed Fish calls can synchronize English user/agent transcript snapshots
into owner-only history list/detail pages. Pagination, reconnection gap repair
and durable local deletion are supported without resume, restore, recording or
old join credentials. Local deletion does not change quota accounting or claim
to delete Fish cloud history.

## Guarded deployment

Used `deploy/release_fish_audio.py` and the existing versioned release flow.
The package contained exactly 11 backend files and 97 Web files. Preparation
verified archive membership, backend/static hashes, release identity and
version. The existing environment was preserved except `APP_VERSION`; the
approved Fish Agent ID, fixed `https://api.fish.audio` base and `live3` engine
had already been added server-side without printing credentials. The prior
environment backup is
`/home/zhangzhiwei/apps/easyspeak/backups/fish-audio-pre-20261113-141404.env`.

Production sequence: **prepare -> build -> network-disabled candidate smoke ->
idle-guarded backend activation -> 0.15.0 health/provider/schema verification ->
atomic Web activation**. The admission/transport idle guard passed before API
replacement. Automatic old-image restoration remained available on activation
failure.

- Remote root: `/home/zhangzhiwei/apps/easyspeak`
- Private upload/tools: `/tmp/easyspeak-fish-release-20261113-141404`
- Release state/backup: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261113-141404`
- Previous backend/Web: `backend-20261113-101041` / `web-20261113-101041`
- Current backend/Web: `backend-20261113-141404` / `web-20261113-141404`
- Candidate image: `sha256:0757c2c600fe9c05b9ab1ac94257a7ccae6ad808f126904f95fd6d1d381e19d3`
- Previous image: `sha256:3f073c8d34b3063c7fe843499bbcc9996b77aa493f7d69ead2bf6ca969cf49a0`
- Rollback tag: `easyspeak-api:rollback-20261113-141404`
- Backend archive SHA256: `2f583ba5acce317f9b22edfffd74cf2dbb1d7e47b33005a00e0f51b5bf862aa7`
- Web archive SHA256: `e358def154717deb39f12af834f5d2badda769a6c4fb9ca05f34000cc34b1058`
- Web index SHA256: `c94f66f77d0d733d6a49d63a73a3a344dadabf0a3b68d174fdfc1747a9750452`

## Backup and rollback

The validated PostgreSQL custom-format backup is
`/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261113-141404/database.dump`,
**324,305 bytes**, SHA256
`200d32f59d2278dbdefacfbf1189eb6246f2e2f27c9c0f31e77a94be9301605a`.
`pg_restore --list` passed during preparation. The live migration was additive;
no database restore or user-data rewrite was performed.

If rollback is required, confirm this release remains active and all
admission/transport leases are idle, then run:

```sh
python3 /tmp/easyspeak-fish-release-20261113-141404/release_fish_audio.py rollback \
  --release 20261113-141404 \
  --folder /tmp/easyspeak-fish-release-20261113-141404 \
  --root /home/zhangzhiwei/apps/easyspeak
```

The guarded rollback restores the previous backend/image/environment and prior
Web entry while retaining both asset generations. It refuses stale targets and
does not restore the database dump over newer user data. Keep the additive
transcript columns, tombstones and accounting rows.

## Live evidence and remaining gates

- Pre-deploy provider: **Qwen**; post-deploy provider: **Qwen**, source
  `database`. ElevenLabs, Qwen and Fish Audio all pass local readiness checks;
  Fish reports model `live3`. No configuration save or provider selection was
  made.
- PostgreSQL contains `transcript_status`, `transcript_json`,
  `transcript_synced_at`, `transcript_deleted_at` and
  `ix_conversation_sessions_owner_history`.
- Candidate network-disabled SQLite smoke passed repeatable schema, fail-closed
  configuration and transcript filtering without production DB or provider
  access.
- Public `/api/v1/health` is `0.15.0`; `/conversation/history` and `/settings`
  return HTTP 200. Public index and Fish adapter hashes match the manifest;
  the published main bundle contains version `0.15.0`.
- Missing Authorization on `GET /api/v1/conversation/history?page=1&size=20`
  returns the project's standard HTTP 422 validation response with
  `Cache-Control: no-store`. No authenticated history or production user text
  was read.
- API startup logs are clean. No Fish session, paid call, audio stream,
  production learning submission or transcript deletion was created.
- Final offline evidence remains **433 backend passed / 34 skipped**, **520 Web
  passed**, **83 release tests passed**, **12 changelog tests passed**, lint,
  production build and isolated PostgreSQL migration/concurrent settlement
  rehearsal.

Real English conversation quality, actual interruption, WebRTC reachability,
physical iOS/Android/desktop behavior, provider duration/cost reconciliation,
finalized owner history and persistent deletion still require the separately
approved bounded live acceptance. Do not select Fish globally merely because
this release is deployed. The task remains active and unarchived.
