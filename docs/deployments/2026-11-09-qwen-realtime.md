# 0.5.0 release — Qwen provider integration and authentication restoration

Historical release record: **superseded by deployed 0.5.1** at 2026-11-09 17:33:57 Asia/Shanghai. See `docs/deployments/2026-11-09-qwen-realtime-0.5.1.md`. The patch's public synthetic test observed playing interruption and second-turn continuation, but its strict combined gate still failed because supplier usage was incomplete. ElevenLabs remains default; no exact cost/device-quality acceptance is claimed. Evidence below describes 0.5.0, not the current binary.

## Release status

- Production: `https://easyspeak.amazingzz.xyz`.
- Version: `0.4.1` → `0.5.0`.
- Authoritative API activation: **2026-11-09 16:32:33 Asia/Shanghai**, taken from the recreated production container's `StartedAt`.
- Atomic web release: `web-20261109-163233`, derived from that activation evidence. Earlier preparation identifiers `20261109-142823` and `20261109-155704` are not activation timestamps.
- Authenticated practice/profile restoration: **passed online automated acceptance**.
- Global voice provider: **ElevenLabs, unchanged**.
- Live Qwen duplex acceptance: **not passed**. Initial real audio worked, but playback ended prematurely; a separately reviewed browser-buffer patch is being prepared for 0.5.1. Do not enable Qwen globally on the strength of the first smoke.

The feature and authentication work commits were `a9adac8`, `bddfc1d`, `4a0e808` and `8c6d38c`. Backend source was packaged from `8c6d38c2ca88bbf02efccda14bd3dc43bcab791b`; the web additionally contains the permitted same-version changelog timestamp correction to the actual activation time. That correction and this evidence await the approved release-evidence commit. No amend or push was performed.

## Published artifacts and configuration

- API image: `sha256:e40974ea4f5327f9011a0fc11750804d2da16e2499168ac8462fe43c9e72e44d`, tagged `easyspeak-api:qwen-20261109-155704` and activated through the server's existing Compose configuration.
- Backend release directory: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261109-155704`.
- Web directory: `/home/zhangzhiwei/apps/easyspeak/releases/web-20261109-163233`.
- Web archive SHA256: `a714a23e36a8b87b5ad65a19f58790ae21a749dc64c8ce8fd12072f34c55914e`.
- Public `index.html` SHA256: `ae01d43e375a97c3268cf73f27e13a7e27193b5adc7630d755440e78173240a5`; verified against the prepared artifact after atomic activation.
- Exact Qwen model: `qwen3.8-omni-flash-realtime`; Beijing, empty workspace, fixed shared DashScope compatibility endpoint. The existing verified Aliyun key was explicitly copied into independent realtime environment configuration **inside the server**. Runtime application code does not inherit text/image credentials. Existing JWT/admin/ElevenLabs credentials and text/image configuration were preserved.
- Allowed browser Origin: `https://easyspeak.amazingzz.xyz`. Secrets were not returned to local logs, committed or exposed to the browser.

The shared Beijing endpoint was empirically verified; it is not a promise of future upstream feature support. Workspace-specific and Singapore live paths were not exercised.

## Database and nginx safeguards

A fresh protected PostgreSQL dump was restored to isolated `qwen_rehearsal_20261109_155704`. The new image ran model table creation and the additive conversation upgrade twice without starting application lifespan/autofill/provider activity. Verification passed for all **19 existing table row counts**, quota account balances and ledger, legacy ElevenLabs backfill and the new session fields. The clone was dropped. The live upgrade was additive; no quota reset or destructive database restore occurred.

The operator, not the agent, installed the prepared exact relay location into `/etc/nginx/conf.d/easyspeak.conf` using sudo in their terminal. Existing TLS/Certbot configuration was retained. The resulting configuration SHA256 was `2fd325b20c12537f018ec65f61bafee54ff421c1b47de57e50d937004e63568e`, with one exact `/api/v1/conversation/relay` location, HTTP/1.1 Upgrade forwarding, 45-second transport timeouts, no proxy buffering and no relay access log. Syntax validation and reload succeeded. The agent neither obtained root nor bypassed denied sudo permissions.

## Verification evidence

### Offline checks (distinct runs, not additive totals)

- Compatibility backend baseline: **299 passed**; parent focused backend: **60 passed**.
- Authentication fix: writer **74 actual-module auth tests** plus **84 existing-page tests**; parent **74 auth**, lint/build and **3 changelog tests**.
- Pre-release focused browser checks: **51 passed**; final timestamp correction: lint/build and **3 changelog tests passed**.
- Repeated read-only independent reviews closed the feature and auth findings. Review acceptance is not device/provider quality acceptance.
- Contained runs checked **394 design files**, with no new byte changes. Earlier overwritten screenshots were disclosed and the user waived restoration; original bytes were not restored. No `design/` files were staged or deployed.

### Online authentication and existing-account compatibility

Existing-token public checks returned HTTP 200 for `/auth/me`, review overview/progress and achievements after API replacement. Fresh Chrome tests intercepted only synthetic SMS exchange while using real production read-only APIs. Profile and practice routes mounted without loading-failure states; achievements/quota/favorites/progress/overview returned 200 with Authorization.

Additional contexts started with (a) a stale legacy access code alone and (b) an expired token plus stale code. Each performed exactly one mocked failed legacy exchange, issued **zero protected requests before login**, then used the real SMS UI with an in-memory test token. Successful login removed the stale access code, closed the gate and loaded the real profile APIs with 200 responses. No real SMS was sent; no existing user's credentials were printed or saved. This verifies the reproduced browser failure class, not every user's physical device/PWA state.

### First paid Qwen smoke — basic transport only, duplex failed

The dedicated synthetic identity `release-qwen-20261109-163233` used a real deployed Chrome AudioWorklet, public nginx WSS, real relay and actual Qwen model. Only bootstrap selection was injected to pin this one test session to Qwen without changing the global ElevenLabs setting. Its server session cap was 60 seconds. Input was locally generated non-personal English speech through a synthetic browser MediaStream, not a human microphone or an audio recording.

Observed:

- Ready received; **305 input frames / 195,200 PCM16 bytes** (6.1 seconds at 16 kHz).
- Correct final transcript: `Hi, I'm Alex. Please count from one to twenty slowly.`
- **9 output frames / 138,240 PCM16 bytes** (2.88 seconds at 24 kHz), nonzero peak 18,175, and a partial English assistant transcript.
- Relay ended after **7.202924004999659 seconds**; practice quota settled to **8 seconds**, source `relay_clock`, and the active lease was released.
- No second user turn, no interruption observed after assistant output, no `response.done` usage; `usage_complete=false`, no usage records. Actual invoice cost cannot be calculated from this result.
- The browser harness incorrectly waited about 44 seconds and returned exit zero after checking only basic connection/audio/settlement. **That exit code is not a duplex pass**; the authoritative relay duration was only 7.20 seconds.

The browser's old two-second scheduling guard is consistent with the premature close. A subsequent actual-adapter regression independently confirmed nine immediate 320 ms chunks fail with `Audio output overload`. This establishes a real blocker, not proof that there can be no other live issues. The pending 0.5.1 patch and stricter live criteria are documented in the task's playback research. No repeat paid call has yet been made; any repeat must stay within the user's **total two-minute authorization**.

## Backup, rollback and incident notes

Protected server-only rollback material is under `/home/zhangzhiwei/apps/easyspeak/backups/qwen-20261109-155704` (directory 0700, sensitive files 0600), including the fresh database dumps, original environment/runtime state, previous runtime application archive, nginx snapshot and previous immutable image. The original backend archive captured only a symlink and is **not** a recoverable code backup. This was detected before activation and supplemented with `previous-api-image.tar`, `previous-runtime-app.tar`, `backend.env.previous`, `previous-runtime-env.json` and the permanent image tag `easyspeak-api:rollback-20261109-155704`.

The previous API image is `sha256:79c7ecc12e40d38899a315f334cc04a98cd2f28ad66363108848f6ca1b207342`. Do not trust/rebuild the historical backend symlink target without restoring recovered runtime source/environment: initial staging had written through that symlink, although the old running container had no bind mounts and was unaffected. Roll back using the recorded immutable image and protected original environment, not the symlink-only archive. Web rollback retains `/home/zhangzhiwei/apps/easyspeak/releases/web-20261108-202551` and the release helper's rollback tree. Preserve additive schema and new user writes; do not routinely restore the production database dump.

The first dependency build was slow because upstream downloads ran around 24–27 KB/s, not proven deadlocked. Only identified release-owned build processes were interrupted. The isolated retry used the same requirements and TLS-verified Aliyun PyPI mirror, completed in 108.54 seconds and passed `pip check`; no system pip/network security configuration was changed.

## Remaining gates

- Review/approve/commit/version and release the playback patch as **0.5.1**, not another 0.5.0 application release.
- Strictly bounded repeat smoke: second English turn, interruption during actual output, continued response/audio, correct settlement/lease cleanup and truthful usage completeness. Keep ElevenLabs default.
- Human-device echo, perceived interruption/continuation, learner pauses, permissions/autoplay, PWA/WebView and long-session behavior remain manual gates.
- Supplier invoice/cost reconciliation remains unverified. Practice seconds are not vendor tokens, credits or monetary charges. Local interruption does not establish unsupported upstream history truncation.
