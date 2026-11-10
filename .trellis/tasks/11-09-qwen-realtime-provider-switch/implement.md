# Implementation plan — 0.6.0 live; supplier/device acceptance remains open

Current: the user approved R1/R2 and PostgreSQL-gated deployment on 2026-11-10. Work commit `8426ce8` shipped R8; API activation was 2026-11-10 09:38:00 Asia/Shanghai and canonical web `20261110-093800` is live. Actual populated/fresh PostgreSQL execution and public no-paid account-control/UI/auth verification passed. The administrator's Qwen selection was preserved. See `docs/deployments/2026-11-10-account-session-termination.md`. The earlier 0.5.1 strict combined paid smoke still exits 1 with incomplete supplier usage; preserve that failure and keep the broader task in progress. No additional paid retry. Older sections below are historical snapshots.

## Follow-up: explicit account termination and fresh restart — published in 0.6.0

R8 delivers owner-only recovery after refresh/409, durable cancellation before bootstrap, independent application/transport/settlement states and an explicit fresh Start using the current provider. The user approved the ElevenLabs physical-closure boundary; acknowledgment does not establish remote supplier disconnection or stopped billing. No real user's session was forcibly cleared and no provider setting was changed.

- [x] Confirm the ElevenLabs remote-termination product boundary recorded in `research/account-session-termination.md`; finalize the PRD/design contracts losslessly before implementation.
- [x] Specify owner-only active-session discovery, targeted idempotent termination, separate application/transport/settlement states and a durable attempt fence that works when Stop arrives before bootstrap. Preserve legacy caller compatibility; require additive migration tests for the selected durable implementation.
- [x] Implement backend control independent of billing fetches, durable owner-scoped attempt cancellation, Qwen setup/active persisted-stop observation, separate transport liveness and conditional old-lease release. Cross-worker behavior is mocked; production multi-worker verification remains open.
- [x] Implement Stop while starting/connected/failed and recovery after reload or 409. Invalidate old local work immediately, retain retry after unacknowledged/offline stop, and make explicit Start obtain a fresh session from the current provider.
- [x] Exercise causal stop/start races, delayed credentials/capture/SDK callbacks, duplicate/foreign/stale stop, asynchronous settlement and provider changes with actual application modules and mocked suppliers. Latest focused backend: 50 passed; new termination browser: 10 passed; related browser: 166 passed; broader browser: 137 passed before timeout plus the remaining 14 passed sequentially. Lint/build passed; 394 original design hashes unchanged.
- [x] Complete offline quality verification and final independent recheck. The P2 pre-handler validation/no-store fix is independently closed with no new issue. After the implicated generation-job module passed 40 tests, the unchanged full backend suite passed 310 tests in 42.77s using process-local `SQLITE_CONFIG_SERIALIZED` before the first SQLite import. This isolates the existing native `THREADSAFE=2` / shared-connection test risk without changing application code, assertions, installed libraries or production. Preserve the earlier default-mode crash and the narrower date-cutoff findings; do not call the default runner repaired. At that offline checkpoint actual PostgreSQL execution was pending; the later release-image populated/fresh rehearsal passed before activation, as recorded in the deployment report. Multi-worker relay and device acceptance remain open. The initial local rehearsal stopped at missing installed `psycopg2` before application setup; its owned container was removed and nothing was installed.
- [x] Obtain the new exact-path R1/R2 approval, commit the 19-file work group before deployment and publish minor version 0.6.0 with immutable backup/rollback inputs. Actual production-clone/fresh PostgreSQL migrations ran twice and preserved all old data; public API/UI checks passed without supplier connections. Preserve Qwen selection and separately open supplier/device/multi-worker gates. No additional paid tests, supplier upgrades or forced real-user session clearing.

## Follow-up: workspace-less Beijing compatibility (2026-11-09)

- [x] Reuse one endpoint resolver for readiness and relay: valid workspace retains
  dedicated host; empty workspace + Beijing uses only the verified shared host.
- [x] Keep malformed workspace, unsupported region/model, and workspace-less
  Singapore fail-closed; no runtime retry, arbitrary URL or credential inheritance.
- [x] Regress resolver/readiness, admin selection and bootstrap/relay admission;
  retain existing ElevenLabs and workspace behavior.
- [x] Update `.env.example`, operations/spec/research notes to distinguish live
  initialization evidence from still-pending full speech/deployment acceptance.
- [x] Run offline focused/full backend tests and diff checks; frontend suites only
  if frontend contracts or code change. Never write screenshots into `design/`.

## Release-blocking auth follow-up (2026-11-09)

- [x] Regress stale legacy access-code recursive 401 and premature protected-route mounting, matching the bounded production-browser reproduction.
- [x] Fix bounded/single-flight auth recovery, session-race isolation, SMS legacy-code cleanup, startup/favorites gating, pending explicit ownership and animation reset without redesign or backend changes.
- [x] Cover successful code/SMS auth, concurrent 401, network/5xx tolerance, logout and old-request/new-login races: 74 auth and 84 existing browser tests; lint/build passed. Parent independently reran 74 auth tests plus 3 changelog tests.
- [x] Independently review the auth fix (all three findings closed) and obtain user approval for its additional exact-path commit groups before staging.
- [ ] Resume release and verify affected protected pages live; offline success is not production restoration.

## Pre-start gates

- [x] User selected backend-owned WebSocket relay on 2026-11-09; direct Qwen WebRTC is out of scope.
- [x] Verify workspace-specific WS endpoints, PCM16LE 16/24 kHz, transcript/usage events and the current nginx upgrade gap; record Qwen's undocumented history-truncation limitation.
- [x] Converge PRD requirements and define bootstrap/session/settlement contracts in `design.md`.
- [x] Curate real spec/research entries in both context JSONL files and validate paths.
- [x] Final artifacts approved by user; parent started task before implementation (session-fallback identity). Overall task remains `in_progress`.

## Ordered execution

1. **Schema and settings foundation**
   - Add global provider resolver and separate admin GET/PUT resource using existing admin auth and `AppSetting`.
   - Add environment configuration/readiness validation; no paid test on save. Explicitly declare a tested WebSocket client dependency rather than relying on uvicorn's transitive install.
   - Add provider/session snapshots and accounting fields; migrate historic rows as ElevenLabs.
   - Test old/fresh/repeated schema upgrade and selected-provider validation before changing transport.
2. **Session and quota boundary**
   - Define provider-discriminated bootstrap response and app/provider session identities, preserving existing ElevenLabs clients.
   - Pin provider at creation; add authenticated, ownership-checked session lifecycle and concurrency controls.
   - Dispatch settlement and reconciliation by persisted provider, not global setting.
   - Test duplicate/concurrent settlement, invalid ownership, abandoned calls and in-flight admin switches.
3. **Qwen transport**
   - Implement the reviewed relay: one-use first-frame ticket admission, server-owned prompt/VAD, bounded bidirectional forwarding, server deadline, cleanup and usage persistence. Use the validated endpoint policy in the follow-up amendment (workspace first, shared Beijing only when empty).
   - Add representative upstream event fixtures from the verified event schemas, including mixed transcript deltas/finals and cancelled-response usage; never invent OpenAI-style truncation events.
   - Test initialization failure, missing readiness, upstream rejection, deadline, disconnect, queue pressure, process/orphan recovery, and no-secret logging with mocked upstream events.
4. **Frontend transport adapters**
   - Isolate ElevenLabs adapter and add Qwen adapter without changing page layout.
   - Normalize user/assistant transcript deltas/finals and interruption events. Implement correct PCM/resampling/playback if relay is selected.
   - Preserve mute, permissions, stale-start invalidation, pagehide/unmount cleanup, retry and quota messaging; introduce a stable adapter test seam.
5. **Admin selector and integration**
   - Add independent voice provider section with effective selection, readiness, save feedback and new-session-only explanation.
   - Test admin auth, invalid selections, persistence and immediate effect on new sessions. Verify old calls retain their provider and model snapshot.
6. **Verification, documentation and rollout**
   - Run backend, frontend and release-helper checks; update `.trellis/spec/frontend/realtime-conversation.md` with the reviewed multi-provider contracts.
   - Add relay-specific HTTP/1.1 WebSocket upgrade/timeouts in `deploy/nginx-easyspeak.conf`; test deployment helpers without deploying.
   - Document environment configuration, regional prices plus relay bandwidth, usage provenance, proxy prerequisites, interruption-context limitations, rollout and rollback.
   - Keep ElevenLabs selected until explicitly enabled. A paid Qwen call or live deployment is a separate opt-in, not implied by test commands.

## Validation commands and coverage

Run from the repository root unless noted. Confirm the project's Python environment before invocation; do not install new dependencies silently.

```bash
cd backend && python -m unittest tests.test_conversation tests.test_quota
cd web && npm run lint
cd web && npm run build
cd web && EASYSPEAK_SCREENSHOT_DIR=$(mktemp -d /tmp/easyspeak-conversation-check.XXXXXX) npm test -- tests/conversation.spec.ts
```

Add focused backend/admin/migration/relay and frontend/admin tests to the applicable suites. Run the full applicable regression suites after focused tests pass. Confirm existing release-helper unittest entry points before executing them, especially if release layering changes.

Browser checks: 360, 390, 768, 1024, 1440 and 1920 widths; fake microphone/transport by default. Verify mobile WebView support if the shared page is packaged for iOS/Android; do not claim native physical-device validation from browser mocks. Real full-duplex checks must include slow learner pauses, mid-sentence interruption, speaker echo, stale audio suppression, transcript ordering and ten-minute deadline. Report whether validation is mocked, synthetic paid audio or human/device testing.

## Risky integration points

- `backend/app/models/quota.py`, `backend/app/main.py`: legacy schema migration and incompatible rollback.
- `backend/app/utils/quota.py`, `backend/scripts/reconcile_conversation_usage.py`: double charges or wrong-provider reconciliation.
- `backend/app/routers/conversation.py`: authentication, no-store, rate limiting and paid connection admission.
- `web/src/pages/Conversation.tsx`, `web/tests/conversation.spec.ts`: callback semantics, resource cleanup and source-transform mocks.
- `web/src/pages/Admin.tsx`, `backend/app/routers/admin.py`: avoid coupling voice selection to existing text/image config saves.
- `deploy/nginx-easyspeak.conf` and relay worker lifecycle: missing WebSocket upgrade, lost ownership, stalled audio, orphaned paid connections.
- Qwen session schema: workspace host preferred, with only the bounded empty-workspace Beijing exception above; do not reuse Qwen3.5-only config fields. Input ASR is `qwen3-asr-flash-realtime`; capture PCM is 16 kHz and playback PCM is 24 kHz.

Do not touch pre-existing dirty screenshot/design changes. No commit, paid smoke or production switch is authorized by this planning document.


## Execution checklist (2026-11-09)

- [x] Independent persisted admin provider setting and local readiness; default ElevenLabs.
- [x] Durable session/provider/model/region snapshots, legacy compatibility, fresh/old/repeated SQLite migration.
- [x] DB lease across both providers; atomic single-use hash ticket and authenticated owner-checked end.
- [x] Backend Qwen readiness, server-owned tutor/ASR/VAD, bounded PCM/events/queues, deadline and teardown.
- [x] Trusted relay settlement, concurrent/idempotent accounting, orphan lease-race recheck, explicit usage uncertainty.
- [x] ElevenLabs filtered reconciliation and missing-ID explicitly client-unverified fallback (no fake provider duration).
- [x] Frontend adapter seam, real AudioWorklet resampling, bounded playback, interruption, mute/transcripts/quota lifecycle.
- [x] Independent admin selector and nginx upgrade/direct dependency/environment/operations docs.
- [x] Offline backend, focused browser, lint/build, full browser and release-helper regression (ledger in implementation-report.md).
- [x] Factual realtime spec update; undocumented Qwen truncation remains unsupported and disclosed.
- [x] Disclose screenshot-preservation violation and obtain disposition: user accepted screenshot loss and waived recovery on 2026-11-09. Original bytes were not restored. Read-only check found no changed/untracked media/fonts outside design/ or runtime references to affected screenshots. Contained rerun proves no further design changes.
- [x] Independent code review; all three P1 findings and the P2 finding fixed, regression-tested and independently verified. Parent reran 55 focused backend tests successfully.
- [ ] Final Trellis finish gates: full supplier usage/invoice, physical/manual quality and multi-worker runtime remain open; no archive or auto-commit. Asset recovery was waived by the user, not performed.
- [x] Actual PostgreSQL clone/repeated migration, operator-installed ingress, rollback-safe API/web publication, online authentication and bounded paid synthetic speech checks performed; exact partial/failure evidence retained in both deployment records.
- [ ] Complete the remaining device/manual quality, multi-worker runtime and full supplier usage/invoice acceptance; a successful connection or two-turn observation alone is not full acceptance.

See `implementation-report.md` for exact validation counts, deviations, operational
limitations and the separately disclosed design-asset preservation incident.

## Live playback blocker / planned 0.5.1

0.5.0 API and web are now live; online fresh/stale-auth acceptance passed and ElevenLabs stays default. The first isolated Qwen paid session returned ASR/audio but disconnected before a second turn: 2.88 seconds of output received, 7.20 relay seconds / 8 practice-quota seconds, incomplete usage. Its basic-only smoke exit code is not duplex acceptance.

- [x] Reproduce a normal >2-second provider burst against the actual adapter: nine 320 ms chunks fail pre-fix with `Audio output overload`.
- [x] Implement separate finite browser burst headroom (30 seconds plus 1,024 outstanding nodes), reject true overflow before allocation, and preserve immediate epoch clearing/capture/cumulative advisory acknowledgments. The server two-second transport queue and accounting are unchanged.
- [x] Exercise burst playback, partial playback then interruption, node/duration overflow and stop/error/restart cleanup. Worker: 29 Qwen / 134 combined Qwen+conversation+auth+changelog tests, lint/build passed. Parent: 29 Qwen in 31.3s, diff check passed, 394 design files unchanged. Fresh independent read-only review: no issues, narrow code OK; not live duplex acceptance. See `research/playback-burst-blocker.md`.
- [x] Obtain explicit approval for the new batched patch/evidence commit plan before staging; P1 committed as `c170f47`, 0.5.1 prepared, actual 0.5.0 16:32:33 timestamp preserved.
- [x] Publish 0.5.1 rollback-safely (actual activation 17:33:57) and perform the strict isolated paid retest within the cumulative two-minute budget. Observe two English turns, interruption during playback, continuation and settlement/lease cleanup; preserve the strict exit 1 caused by incomplete usage and leave ElevenLabs globally selected.
- [ ] Resolve full supplier-usage/invoice acceptance: only one usage notification for two responses; `usage_complete=false`. Do not change the saved failed test to a pass or substitute practice seconds/partial tokens for an invoice.
