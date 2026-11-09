# Live playback-burst blocker — 0.5.1 deployed; supplier usage open

## Current result

User approved the patch/evidence commit groups before staging. `c170f47` was published as 0.5.1, API activated 2026-11-09 17:33:57 Asia/Shanghai; atomic web and public checksums match. The strict live retest no longer disconnected on the burst and observed both English turns, one interruption during actual output playback, 22 continued audio frames in a new epoch and zero relay errors. Trusted settlement/lease cleanup passed (36.31609251199916 relay seconds, 37 practice seconds).

The original strict result remains **exit 1 / `duplex_acceptance=false`** because it required two usage notifications and received one; `usage_complete=false` is correctly retained. This supports functional synthetic duplex behavior, not complete cost certification. Missing usage cannot be attributed definitively to a particular turn from this evidence. The Omni event page describes usage but does not establish cancellation completeness; a different Qwen-Audio page's completed-only rule is not sufficient proof for Omni. Do not weaken the saved test or claim a full invoice. No further paid retry; the two server caps total 105 seconds within the authorized cumulative two minutes. Global provider stays ElevenLabs. Exact results and source/rollback evidence: `docs/deployments/2026-11-09-qwen-realtime-0.5.1.md`.

The following sections preserve the pre-deployment diagnostic history.

## Evidence and scope

0.5.0 is live; profile/practice authentication acceptance passed and ElevenLabs remains globally selected. The first isolated paid Qwen session returned English ASR and 24 kHz audio but ended prematurely (7.202924004999659 relay seconds / 8 quota seconds). It received nine frames totaling 138,240 PCM16 bytes / 2.88 seconds. No second turn, interruption during output or complete usage was observed. Its basic-only harness exit zero was not duplex acceptance. See `docs/deployments/2026-11-09-qwen-realtime.md` for the complete release record.

The original actual adapter rejected scheduled audio above two seconds. Before changing it, a Vite-loaded `QwenConversation` test supplied nine immediate 15,360-byte / 320 ms chunks, with only media/transport boundaries mocked. It failed with:

```text
actual Qwen adapter accepts nine 320ms output chunks without disconnecting
Error: expect(received).toEqual(expected) // deep equality
- Array []
+ Array [
+   "Audio output overload",
+ ]
1 failed
```

This confirms a realistic-burst bug. It supports the suspected live mechanism but does not exclude other live failures.

## Implemented offline policy

- Browser: 24,000 Hz output; unchanged 96,000-byte maximum PCM16 frame; at most 30 seconds scheduled audio and 1,024 outstanding source nodes. The proposed incoming duration/node capacity is checked before `createBuffer`/`createBufferSource`. Float32 scheduled PCM is at most approximately 2.88 MB plus bounded node/temporary decode overhead. Zero/odd/oversized data remain handled safely.
- Server: unchanged two-second transport queue, input limits, upstream reader, practice quota, hard cutoff and accounting. Do not pace/block the upstream reader behind audio because that would defer speech-start/cancellation events.
- Interruption advances epoch and clears/stops/disconnects outstanding playback immediately; capture stays live. Stale epochs/callbacks cannot reintroduce audio or mutate the replacement session.
- Advisory acknowledgments remain globally throttled at 100 ms and cumulative **played samples**, including elapsed partial playback, not queued duration. End/error/restart discard pending controls and release resources. An obsolete timer now checks generation before clearing the timer handle; heartbeat callbacks also check generation.
- This is finite burst headroom, not permission for unlimited buffering or an end-to-end latency guarantee. No provider/API/schema/fallback/billing behavior changed.

## Verification and independent review

Worker evidence: `/tmp/easyspeak-qwen-burst.hL0BnZ`.

- Expected pre-fix actual-adapter failure above.
- Post-fix Qwen tests: **29 passed (31.3s)**.
- Qwen + existing conversation + actual-module auth + changelog: **134 passed (1.4 min)**.
- Lint/build and diff check passed. The initial post-fix run had two test-harness assertion defects (mutable returned array and an unpaused exact-time boundary); both were corrected without removing regressions.
- Parent independently reran **29 Qwen tests (31.3s)**, log `/var/folders/m4/ztyxx6hn5hz2vnwmjzkwfrl80000gn/T/easyspeak-parent-qwen-burst-asbx3ipi/qwen.log`.
- Both worker and parent verified **394 design files unchanged**, fresh temporary screenshot/output paths and restored ignored `web/test-results`. No staging or commit occurred.

Fresh read-only independent reviewer: **no issues found; OK with notes for narrow code scope**, not live acceptance. It inspected source, tests and saved red/green evidence without executing tests or remote operations. Artifact `/Users/zhang/.pi/agent/sessions/--Users-zhang-Documents-VscodeFiles-easyspeak--/subagent-artifacts/outputs/dc532b45-5a9d-4e9f-bc4e-9683715bd715/qwen-playback-burst-independent-review.md`.

Key anchors: `web/src/lib/qwenConversation.ts:15-18,124-154` (bounds and completion), `web/src/lib/qwenConversation.ts:158-194` (advisories/interruption), `web/src/lib/qwenConversation.ts:203-233` (teardown); `web/tests/qwen-conversation.spec.ts:124-155,174-340` (burst/partial interruption/callback isolation/boundaries) and `web/tests/qwen-conversation.spec.ts:440-500` (actual backend control replay).

## Still required

Explicit approval of the new exact-path commit plan, 0.5.1 release preparation/versioning and rollback-safe publication are pending. There has been **no second paid call** and no patch activation. Repeat testing must fit within the user's total two-minute paid authorization, with a conservative server cap and no automatic provider retries.

The repeat harness must fail unless it sees a second final English user turn, an interruption after playback has begun, subsequent nonzero audio, authoritative settlement and released lease. Detect early ended/error/local-disconnect states immediately; do not keep reporting browser wait time as connected duration. Record actual usage completeness and numeric upstream counters if available; do not invent zero cost or equate practice seconds with an invoice.

Human-device echo, playback perception, learner-pause/continuation, PWA/WebView/permissions and unsupported history-truncation limitations remain separate. Keep ElevenLabs selected until these rollout gates are satisfied; a code-review OK is not authorization to enable Qwen globally.
