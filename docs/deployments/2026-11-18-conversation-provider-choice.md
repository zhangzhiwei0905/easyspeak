# v0.17.0 conversation provider choice and unified history - 20261118-142252

Date: 2026-11-18 14:22:52 Asia/Shanghai

## Authorization and identity

The user approved the scoped feature commit and production release. No Git push,
provider-policy write, vendor-configuration change, live paid call, or bulk
transcript backfill was included.

- Public application: https://easyspeak.amazingzz.xyz
- Version: **0.16.1 → 0.17.0** (MINOR).
- Feature commit: `7f6751c`.
- Release preparation: `fc15645`.
- Web release ID / changelog time: `20261118-142252` / 2026-11-18 14:22:52 Asia/Shanghai.
- API container started at `2026-11-18T06:32:01.170289494Z` (14:32:01 Asia/Shanghai).
- Web symlink activated at 14:32:48 Asia/Shanghai. Public checks passed after
  the permission correction at 14:33:14 Asia/Shanghai.

## Shipped behavior

Administrators can manage the enabled providers and choose an enabled default.
Learners can select an enabled, configured provider before starting; the call
stays on that provider. A stale choice is rejected rather than silently falling
back. The history lists the provider and verifiable model attribution. New Qwen
and ElevenLabs sessions save available speech from both sides; Fish history is
retained. The release does not add recording or change quota rules, and local
history deletion does not delete provider-side copies.

Production stays **Fish Audio only** by default: `conversation.provider` remains
`fish_audio`, and `conversation.enabled_providers` was not written. All three
providers report locally configured. Admins must explicitly enable Qwen and/or
ElevenLabs before learners can select them.

## Guarded release and rollback

Used `deploy/release_conversation_provider_choice.py` to validate all hashes and
exactly 11 backend patch paths, preserve the running backend and runtime `.env`
except `APP_VERSION`, create and validate a PostgreSQL backup, then run the
candidate smoke in `--network none`. The idle admission/transport check passed
before the API restarted. Public API health and production schema were checked
before Web activation. No unrelated memory, learning backend, or native changes
were shipped.

The Web build used a Git archive of `fc15645` plus only the already-live spelling
layout patch from the previous static release. Its source paths were
`web/src/pages/LearnSession.tsx`, `web/src/styles/experience.css`, and regression
test `web/tests/experience.spec.ts`; patch SHA-256
`08b2aa08663ff3ced63c76e1c6921999d2c348b34a2668484989e50b2200aa15`.
The rebuilt pre-feature baseline matched the live stylesheet byte for byte,
and the entry script matched after normalizing the build minute and three
chunk filenames. Existing spell-layout worktree changes remain untouched.

- Root: `/home/zhangzhiwei/apps/easyspeak`
- Private upload and tools: `/tmp/easyspeak-conversation-provider-choice-20261118-142252`
- State and backup: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261118-142252`
- Previous backend/Web: `backend-20261113-160521` / `web-20261117-193400`
- Current backend/Web: `backend-20261118-142252` / `web-20261118-142252`
- Candidate image: `sha256:62ee293dda42f847b5a3338a4c155edfed3fafbd6f3d0d3965adddbc82a76fb1`
- Previous image: `sha256:d057ae7a798927b94d617db48a28dbfd5038a04fa5d88a352c9230215ee1f212`
- Rollback tag: `easyspeak-api:rollback-20261118-142252`
- Backend archive SHA-256: `96b2155e0213aa7223c808262249242225d9b30dce18904d30d09f0d9cc8b76f`
- Web archive SHA-256: `b788b0c841a96d32c9e3b2ca3f5f6f92c1c16bf39f22f4cc3a64a21483331768`
- Web index SHA-256: `a03c0a81d0ec25da2656cf3696f05c9250babef7f5987da2f05236475b7f2d51`
- `database.dump`: 480,207 bytes, mode `0600`, SHA-256
  `c4249400c1b5f40bd07c09d5df468b515973528ccd2e8ea564f3426281bf5331`;
  `pg_restore --list` passed.

If rollback is necessary, verify that this is still the active release and let
admission/transport leases drain, then run on the server:

```sh
umask 022
python3 /tmp/easyspeak-conversation-provider-choice-20261118-142252/release_conversation_provider_choice.py rollback \
  --release 20261118-142252 \
  --folder /tmp/easyspeak-conversation-provider-choice-20261118-142252 \
  --root /home/zhangzhiwei/apps/easyspeak
```

Recheck API health and public Web GETs after rollback. The rollback restores the
previous image and Web entry while retaining both asset generations; the additive
schema is left in place. Do not restore the database dump over ongoing user data.

## Verification and live evidence

- 103 pre-release backend tests including all three providers passed; 53 Qwen
  and unified-history tests were rerun from the release archive. The disposable
  PostgreSQL 16 migration and delete-vs-sync tests also passed.
- 91 release tooling tests passed. Lint, TypeScript and PWA build passed. The
  worker keeps conversation API requests NetworkOnly.
- 94 isolated browser cases passed (90 in the main dev run and all four
  real-relay-envelope cases after attaching the isolated Python runtime). Tests
  that intercept `/src/*.ts` require Vite dev, not a static bundle. 21 static-safe
  browser cases passed against both the candidate and public Web, with browser
  API mocks; these cover admin controls, changelog, unified history and spelling.
- The server candidate image passed network-disabled SQLite smoke for explicit
  selection, owner-only history, both transcript writers and deletion protection.
- Production has the five new transcript columns and `ix_conversation_transcript_due`.
  Both local and public health return `{"status":"ok","version":"0.17.0"}`;
  startup logs showed no tracebacks or errors. Unauthenticated provider-discovery
  and unified-history calls with an invalid token returned `401`.
- Public Web and service worker respond with `200` and `Cache-Control: no-cache`.
  All **97/97** public static files match the manifest by SHA-256.
- Immediately after switching Web, Nginx returned `403` for about 27 seconds:
  `umask 077` had created the staged static directories as `0700`. Corrected only
  the verified public static directory modes to `0755` (files were `0644`), with
  backup and environment modes remaining `0600`. API health stayed `200`.
  The release spec now requires a staging/rollback umask and explicit Web mode
  and public GET checks.
- Read-only ElevenLabs agent settings and conversation-list metadata returned
  HTTP 200 using the existing server credential: Zero Retention Mode off,
  transcript deletion off, retention `-1`, voice recording off. No existing
  transcript body was fetched. The actual terminal transcript of a new paid
  call, physical-device audio and provider-side billing remain unverified.
