# v0.17.1 — mobile oral conversation layout

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.17.0 → 0.17.1** (PATCH). Shanghai Web release identity `20261118-170159`; corresponding changelog label `2026-11-18 17:01:59`.
- Commits: layout and regressions `99ea594`; release version and wrapper `425dd57`.
- API container started at `2026-11-18T09:08:26.606663969Z`; Web switched at `17:08:30` Asia/Shanghai.

## Scope

Before a call, show remaining time and the provider picker before secondary links. In call, prioritize both speakers' text with compact status and fixed controls. Provider selection remains locked until the account's stop is acknowledged. The completed transcript is available for immediate review before returning to setup. There are no changes to billing, quota rules, provider configuration, transport or transcript storage. The previously deployed spelling layout was retained byte-for-byte at the source patch level by building with the same three isolated spelling files as v0.17.0; no other dirty-worktree changes were included.

## Guarded deployment

`deploy/release_conversation_mobile_layout.py` packages exactly `app/config.py` for the API; it differs from the running file only in `APP_VERSION`. The wrapper copies the live backend and overlays the version change, verifies the staged diff, archives/manifest and static hashes, preserves runtime environment except its version, and enforces the idle quota lease/transport check before restarting the API. Server preflight counted zero live leases and zero transports. The candidate passed the existing provider-choice and history smoke with networking disabled and SQLite fixtures; no production-data writes or vendor calls in the smoke.

- Release: `releases/backend-20261118-170159`, `releases/web-20261118-170159`; API image `easyspeak-api:achievements-20261118-170159`.
- Rollback: previous targets `releases/backend-20261118-142252`, `releases/web-20261118-142252`; image `easyspeak-api:rollback-20261118-170159`. Use the same wrapper's `rollback` with the idle guard and verify public API/Web afterward.
- Server root `/home/zhangzhiwei/apps/easyspeak`. Release state and verified PostgreSQL dump: `releases/achievement-20261118-170159/`; dump `database.dump` (494664 bytes, mode `0600`, SHA-256 `7696c6c3f3f2d3789c46c759bfcfd85e8545e7ad0c01177b8425bc40b1f1867f`). Staged `.env` was `0600`. Static directories/files validated `0755`/`0644` before switching; old hashed chunks remain available.

## Verification

- Isolated lint, TypeScript and Vite/PWA build passed. **106** browser cases passed across the main run (101) and targeted rerun (5 affected by missing local venv or Vite dependency warm-up; no app source change). Included small light/dark screens, mocked provider lifecycles, independent transcript scroll, stop fencing, actual local Qwen relay envelope and release notes.
- Server-local and public health reported `0.17.1`. Public index and service worker returned `200` with `Cache-Control: no-cache`; **97/97** public files matched the manifest by SHA-256. **10** browser checks passed on the public bundle with mocked APIs, covering setup, short-screen recovery, viewport fit and Settings version/changelog. Invalid-token provider and unified-history requests returned `401`.
- Read-only post-deploy query observed Fish Audio as default, and Fish Audio, ElevenLabs and Qwen in the enabled list. The release did not write these settings. No paid call, device audio validation, billing validation or Git push was performed.
