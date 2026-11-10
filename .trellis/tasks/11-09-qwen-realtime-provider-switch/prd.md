# Qwen Realtime with administrator-controlled voice provider switching

## Current delivery status (2026-11-10)

**0.6.0 is live**, actual API activation 09:38:00 Asia/Shanghai and canonical web `20261110-093800`. R8 account discovery/targeted termination, durable pre-start cancellation and explicit fresh Start shipped after exact R1/R2 approval, work commit `8426ce8` and successful populated/fresh PostgreSQL rehearsal. Public API and deployed UI/auth checks passed without microphone/WebSocket/paid voice calls; Qwen selection and real-user sessions were preserved. Application acknowledgment does not establish supplier physical closure or finished accounting. Full supplier usage/invoice, real-device and multi-worker acceptance remain open, so the broader task stays in progress. See `docs/deployments/2026-11-10-account-session-termination.md`.

## Historical 0.5.1 delivery status (2026-11-09)

0.5.1 is deployed (actual API activation 17:33:57 Asia/Shanghai), including the independently reviewed playback fix; 0.5.0 authentication restoration remains verified online. Administrator selection/readiness is available. ElevenLabs remains the fallback default without a stored selection; the administrator explicitly selected Qwen at 19:19:27 Asia/Shanghai (read-only verification at 19:36:58). This selection does not imply that complete supplier costs have been accepted. The actual public-WSS synthetic test observed two English turns, interruption while AI audio played, continued speech and trusted settlement/lease release. **The strict combined gate still failed**: one usage record for two audio responses, `usage_complete=false`; complete supplier costs, physical/manual quality and multi-worker runtime are not accepted. Keep the task in progress; do not fabricate completion or silently enable Qwen. See the 0.5.1 deployment record. User approved the exact P1/P2 groups before staging.

## Goal

Add Qwen realtime English speaking practice while retaining ElevenLabs. Administrators can select the global provider in the existing admin console without redeploying. Preserve a full-duplex experience while keeping practice-time accounting and operating cost controllable.

## Background and confirmed decisions

The current page uses the ElevenLabs React SDK over WebRTC. Session records, settlement and reconciliation assume ElevenLabs. Existing admin authentication and database settings are reusable; code anchors and official documentation evidence are in `research/realtime-provider-contracts.md`.

Official documentation verified on 2026-11-09 identifies `qwen3.8-omni-flash-realtime` as the newest realtime model. Its 600-second audio history window is not a session duration limit.

The user selected **backend relay** on 2026-11-09, accepting the extra forwarding bandwidth and implementation complexity to permit backend-enforced Qwen cutoff and trusted practice-time accounting. Direct browser-to-Qwen WebRTC/AOQ is not part of this release.

## Follow-up constraint — no supplier-console access (2026-11-09)

The user cannot obtain a workspace ID from the supplier console. An authorized
zero-audio probe with the existing Aliyun key verified the exact target model
and actual tutor `session.update` on Beijing's shared compatibility endpoint.
Support this known endpoint when workspace ID is absent, without requiring a new
API key or console access. Prefer the workspace-specific endpoint when a valid
workspace is configured. Restrict compatibility mode to the empirically verified
Beijing host; Singapore without a workspace remains not ready until separately
verified. Never accept arbitrary upstream URLs or silently retry another region,
model or provider. Keep realtime credentials explicitly backend-configured;
existing text/image settings remain untouched. No deployment or new paid speech
test is authorized by this follow-up. Full voice quality/cost remain release gates.

## Release-blocking authentication incident — 2026-11-09

Offline closure: expanded actual-module authentication regressions **74 passed**, existing page regressions **84 passed**, lint/build passed; independent follow-up review closed all three lifecycle findings. Parent reran 74 tests and the three changelog checks. The user approved the additional exact-path commit groups before staging. Production restoration remains to be verified after release; these results do not establish affected-browser recovery.

The user reported that practice and profile fail to load after online login and
asked to fix the problem while proceeding with deployment. Read-only production
checks show valid authenticated requests succeed, while missing Authorization
returns 422. A bounded browser reproduction with a stale legacy access code
matches those failures: failed web-login recursively invokes silent relogin and
protected pages mount before startup authentication finishes. Fresh SMS login
works in an isolated browser. This is an existing authentication defect, not a
failure introduced by deploying this task (deployment has not occurred).

Repair bounded/single-flight relogin, startup gating and stale-auth isolation;
SMS login must not retain an invalid legacy access code. Defer protected favorite
loading until authenticated. Preserve current login UX and tolerate offline/server
errors as currently intended. Add regression coverage for stale credentials,
concurrent 401s, explicit login/logout racing old requests, and existing SMS/code
flows before resuming rollout. Do not claim the user's browser is repaired until
release verification. Record evidence in `research/online-auth-incident.md`.

## Requirements

- **R1 — Admin switching:** add a separate voice settings section for `elevenlabs | qwen`, authenticated with existing admin controls. Keep ElevenLabs as default. Save only the provider selection; expose safe readiness information, never keys. Do not make a paid call when saving.
- **R2 — Session pinning:** global selection affects new calls immediately. Active calls retain their original provider/model/region. No in-call switch or automatic provider fallback; retry explicitly creates a new call.
- **R3 — Qwen conversation:** use `qwen3.8-omni-flash-realtime` through a backend-owned WebSocket. English tutoring, user and assistant transcripts, continuous listening during assistant output, interruption, mute, stop and retry are required. Reuse the current page rather than redesigning it. A later model successor requires explicit verified documentation and a recorded model choice before use.
- **R4 — Cost and quota:** preserve the existing practice balances/redemption flow and ten-minute limit. Qwen deadline and practice seconds must be controlled/observed by the backend. Setup failures before readiness consume no practice seconds. Admit at most one application-managed call per user. Token/currency usage is separate from practice seconds and ElevenLabs credits; unknown usage is not verified zero cost.
- **R5 — Compatibility and recovery:** migrate old sessions as ElevenLabs, preserve legacy endpoints while new clients migrate, and reconcile by persisted provider. Duplicate end/close/recovery events must not double-charge. Preserve ElevenLabs authoritative duration corrections and mark uncertain Qwen crash recovery honestly.
- **R6 — Security:** server-only provider credentials and prompts; JWT-authenticated bootstrap and end, short-lived one-use relay admission, ownership enforcement, no-store responses, bounded traffic/queues and complete resource cleanup. Do not log audio, transcript, tickets or upstream secrets.
- **R7 — Quality and operations:** mock both provider paths and admin switching, document regional costs plus relay traffic, and separate mocked/synthetic/human quality evidence. Keep ElevenLabs selected until Qwen is explicitly enabled after appropriate validation.

- **R8 — Explicit account-session termination and fresh restart:** the authenticated user can actively terminate their own current application session while connecting, connected, failed or returning after refresh, without waiting for the old admission lease to expire. Termination invalidates the old application session and releases only its own admission claim, independently of delayed cost reconciliation. A subsequent explicit Start creates a new session using the administrator selection resolved for that new request; never reuse the old token, relay ticket or provider snapshot. Duplicate or delayed stop/callback/settlement events must not terminate, unlock, extend or charge the new session incorrectly. Scope is the account, including an old session held in another tab/device, not just a local component ref. Supplier transport termination and application-session termination are separate states. The user confirmed the ElevenLabs compatibility boundary on 2026-11-09: acknowledged application exit/fresh admission is guaranteed, while unconfirmed cross-device ElevenLabs physical disconnection and possible billing overlap remain explicit rather than falsely guaranteed.

## Acceptance criteria

- [ ] **R1:** authorized admin can view/save the provider; unauthorized users cannot; invalid/unconfigured selection preserves the previous setting; existing text/image settings are untouched.
- [ ] **R2:** new calls use the saved provider without redeploy; a switch during a call neither interrupts nor changes settlement of that call.
- [ ] **R3:** both adapters support connection, retry, permissions, mute, user/assistant transcript replacement, interruption and teardown. Qwen clears stale queued output without disabling microphone input during speech.
- [ ] **R3:** record the selected model and region per Qwen call. Record Qwen's undocumented history-truncation limitation; manual quality tests must not reveal unusable interruption/continuation behavior before production enablement.
- [ ] **R4:** Qwen upstream closes at its server-owned `min(600, allowed balance)` deadline; client timers are not the enforcement mechanism. Pre-ready failures consume zero practice seconds; simultaneous admission cannot bypass the one-call policy.
- [ ] **R4/R5:** duplicate reports and concurrent finalization debit once. Qwen usage and provenance do not enter ElevenLabs credits; missing terminal usage stays incomplete.
- [ ] **R5:** fresh database, populated legacy database and repeated startup migration succeed. ElevenLabs reconciliation excludes Qwen; Qwen crash recovery uses trusted observations, not a fabricated full-session duration.
- [ ] **R5/R6:** preserve compatible ElevenLabs routes; invalid ownership, ticket replay, expiration and failed initialization are covered in tests.
- [ ] **R6:** no long-lived API key or JWT appears in frontend responses, WebSocket URLs or logs. Cancellation, page exit, errors and worker shutdown release audio/transport resources.
- [ ] **R7:** backend/admin/migration/relay tests and frontend lint/build/conversation/admin tests pass; responsive and WebView risks are checked and truthfully reported. No paid/manual test is silently invoked.

- [x] **R8:** an owner can discover and terminate their active application session after reload or a 409 conflict, including an expired/pending historical record; another account cannot inspect or terminate it. No-session and repeated stop operations are safe. Verified by mocked regressions and actual public API/deployed no-paid UI checks; remaining device/transport gates below are not implied complete.
- [ ] **R8:** Stop during bootstrap, microphone permission/setup or playback prevents stale work from reconnecting or acquiring/extending a lease after the stop acknowledgment. Late teardown/usage/end reports from session A cannot mutate admission or UI for session B.
- [ ] **R8:** after an acknowledged application stop, Start uses the current saved provider and new credentials/session identity. Cover ElevenLabs→Qwen, Qwen→ElevenLabs and same-provider restart. Pending supplier settlement is visible but does not retain the old application lease. Offline/server failures never falsely claim account-wide termination success.
- [ ] **R8:** Qwen stop reaches the backend-owned relay during setup and conversation; old upstream shutdown and any unconfirmed shutdown are reported honestly. ElevenLabs SDK disconnect is performed on the owning client; remote supplier disconnection must not be claimed without supported evidence/capability.

## Out of scope

- Pronunciation/phoneme scoring, new pricing tiers, automatic failover and UI redesign.
- In-call provider switching, browser-direct Qwen transports and admin editing of API keys, arbitrary endpoints, prompts or voices.
- Claims of exact provider-invoice duration or sample-accurate removal of unplayed Qwen history without a documented provider mechanism.
- Production deployment, paid smoke sessions and production provider activation without separate approval.

## Account termination follow-up — approved for implementation (2026-11-09)

User requested explicit account-level Stop followed by a fresh Start using the current provider. Production inspection found the user-specified phone suffix 7088 held a 19:18:22 ElevenLabs session with no end report until its 19:29:23 lease expiry, despite the 19:19:27 global Qwen selection. The exact 409 originates at `backend/app/utils/conversation_sessions.py:127-133`; it is an account-scoped application guard, not supplier capacity. Findings and the proposed control/settlement split are in `research/account-session-termination.md`.

**Confirmed product boundary:** the user approved immediate, server-acknowledged application-session revocation/release, backend-controlled Qwen shutdown and owning-client ElevenLabs SDK disconnect. Ordinary ElevenLabs client credentials have no verified unconditional cross-device termination facility; documented remote `end_call` monitoring is Enterprise-only and this account's entitlement is unknown. Cross-device ElevenLabs remains compatible with an explicit unconfirmed-upstream state and possible billing-overlap warning, never a false stopped-billing claim. No strict supplier-level no-overlap guarantee, Enterprise upgrade or transport migration is included. Implementation and mocked verification of R8 are now approved; a new exact-path commit plan, versioned deployment and any further paid testing still require the applicable separate approvals. No unresolved product decision remains for this follow-up.

## Planning status — historical 0.5.0 snapshot

Version 0.5.0 is deployed: API activation was 2026-11-09 16:32:33 Asia/Shanghai, the matching atomic web release is live, operator-applied nginx ingress is verified, and authenticated practice/profile plus stale-auth browser acceptance passed. ElevenLabs remains selected globally. Task status remains `in_progress` because live Qwen duplex acceptance has not passed.

### Live Qwen playback release blocker

The first isolated paid smoke returned an exact English user transcript and nonzero 24 kHz output, then ended after 7.20 relay-clock seconds (8 quota seconds). It received 2.88 seconds of output in a burst, no second user turn, no observed interruption during output, and no complete upstream usage. A test process exit code of zero represented only basic connection/audio/settlement checks and is not duplex acceptance. Evidence and the adapter's `Audio output overload` guard implicate its two-second scheduling limit; reproduce with the actual adapter before changing it.

Prepare a 0.5.1 patch with finite browser playback headroom for normal provider bursts, immediate interruption/epoch clearing and capture continuity. Keep server transport bounds, authoritative cutoff, billing and default provider unchanged. Re-run deterministic overload/cleanup regressions and independent review before release. Follow-up paid testing must stay within the user's total two-minute authorization; do not promise an invoice estimate from the incomplete first session. Human-device echo, perception and pronunciation quality remain separate acceptance gates.
