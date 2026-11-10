# Realtime provider switching — technical design

Current status: **0.6.0 is deployed**, actual API activation 2026-11-10 09:38:00 Asia/Shanghai and canonical web `20261110-093800`. Owner-scoped account termination/fresh restart passed actual populated/fresh PostgreSQL execution and public API/UI/auth checks without paid voice. Qwen selection was preserved. Supplier usage/invoice, physical devices, multi-worker runtime and unconfirmed cross-device ElevenLabs physical closure remain open. See `docs/deployments/2026-11-10-account-session-termination.md`.

Historical 0.5.1 release snapshot: 0.5.1 was deployed (API activation 2026-11-09 17:33:57 Asia/Shanghai), following 0.5.0 authentication restoration and the reviewed playback-burst patch. Public synthetic speech observed two English turns, interruption during actual playback, continuation and trusted quota settlement/lease release. The strict combined test still exits 1 because supplier usage is incomplete; full costs/manual devices/multi-worker runtime remain gates. The administrator explicitly selected Qwen at 19:19:27 Asia/Shanghai; this does not resolve the incomplete supplier-usage gate. The task stays in progress. Exact deployment and limitations are in `docs/deployments/2026-11-09-qwen-realtime-0.5.1.md`. The user selected backend relay; original official/probe evidence remains in the research files. Subsequent historical no-deployment statements describe earlier snapshots, not current production.

### Endpoint amendment — 2026-11-09

The user cannot access the supplier console to obtain a workspace ID. Superseding
the workspace-required statements below: use the existing validated workspace
host when an ID is present; with an empty ID and `cn-beijing`, construct only
`wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime`.
An invalid nonempty workspace, unsupported region/model, or workspace-less
Singapore remains invalid; do not mask invalid configuration with a fallback.
Readiness and relay connection must share the same endpoint validation. No new
arbitrary-URL configuration, automatic text-key inheritance, cross-provider or
runtime retry fallback is introduced. This is a deliberately bounded compatibility
path validated for initialization, not a guarantee of long-term provider support
or complete voice quality. Existing workspace deployments retain their endpoints.

### Release-blocker amendment — authentication lifecycle

Keep startup protected routes gated until authentication resolves; subscribing to
a default `gateNeeded = false` must not override an in-flight startup check. Only
load favorites after authentication. Credential-exchange endpoints must never
invoke the generic 401 relogin interceptor. Coalesce concurrent silent relogin,
bound retry to one recovery per protected request, and invalidate old recovery
results when explicit SMS/code login or logout changes the session. A delayed old
401/recovery must not clear/overwrite a newly authenticated session or reopen its
gate. Successful SMS login discards a stale legacy access code. Preserve existing
network/5xx offline tolerance and login success animation; no backend/auth contract
or visual redesign is required. Tests must exercise actual request/auth modules
and route-mount timing, not only fabricate page-success responses.

Current-session authenticated notifications may retire superseded startup work without bypassing a current pending startup check or the SMS animation. Pending explicit login owns its revision: protected requests using the retained old token cannot cancel or silently overwrite that replacement. Completion/failure/new attempts/logout release or supersede ownership with revision guards. An invalidated success animation must cancel its timer and restore a usable form. Actual-App regressions keep obsolete startup responses pending until the replacement session mounts, then release late 200/401 responses; they exercise both explicit/protected response orders and subsequent login after animation invalidation. All three seams passed independent follow-up review.

## Account-session termination amendment — approved (2026-11-09)

R8 adds explicit account-owned termination and fresh restart, not automatic provider fallback or in-call switching. See `research/account-session-termination.md` for current code anchors, production evidence and verified supplier limitations. The control contract separates (a) admission/application revocation, (b) transport shutdown acknowledgment and (c) asynchronous usage settlement. An account exit must not await an ElevenLabs cost/detail lookup, and pending settlement must not keep the old lease occupied.

Discover the authenticated account's current session after reload or 409. Termination must be idempotent, scoped to the expected session/admission generation and serialized with bootstrap; a stop while the create request is in flight must prevent delayed credentials, lease writeback and callbacks from resurrecting that session. Preserve the legacy routes and compare-and-release guard. Do not set accounting-final `ended_at` prematurely: old-session teardown and reconciliation must still persist trusted duration exactly once without affecting a newer session's lease or UI.

Local Stop immediately silences output, releases microphone/worklet/WebRTC/WebSocket resources and invalidates old asynchronous work. Await an authenticated server acknowledgment before claiming account-wide revocation; retain an actionable retry state on network failure. Discover/terminate only the owner's session and keep all lifecycle responses no-store and credential-free. New Start resolves the currently saved provider, obtains new credentials and a new session identity; no old provider token/ticket is reused.

Qwen termination must work during upstream connection, readiness and active conversation, using process-local signaling plus persistent multi-worker stop/recovery. Return transport confirmation honestly, with bounded waiting rather than promising instant closure during an outage. The supplier-controlled direct ElevenLabs transport is a product boundary: disconnect the owning SDK and notify cooperative other clients, but do not equate database revocation with verified remote physical disconnection. Official remote `end_call` is Enterprise-only and availability here is unverified. **The user confirmed this compatibility boundary on 2026-11-09:** application termination/fresh admission is guaranteed after server acknowledgment; unconfirmed cross-device ElevenLabs closure and possible continued supplier charges must be explicit. Strict no-overlap billing, Enterprise upgrade and transport migration are out of scope. R8 implementation is approved; new commits, deployment and paid validation remain separately gated.

### R8 implementation/control protocol

- Add JWT-authenticated, no-store `GET /conversation/sessions/active` for safe owner-only discovery, including an expired/pending lease target when useful for recovery. It returns application state, a safe target session ID/provider and separate transport/settlement states; no token, relay ticket or raw upstream identity is returned.
- Add idempotent `POST /conversation/sessions/terminate`, targeting an explicit owner session ID or the caller's UUID `start_attempt_id`. Never implement an untargeted delayed stop that could terminate whichever new session happens to be active. Return the targeted application state and separate upstream/settlement acknowledgment; preserve unknown/unconfirmed states.
- Extend `POST /conversation/sessions` compatibly with an optional UUID `start_attempt_id`. New clients create it before issuing bootstrap and retain it until server acknowledgment. Durably fence cancellation of this identifier even when termination reaches the server before bootstrap/admission. Use a small database-owned attempt/cancellation record (or an equivalent proven durable generation fence), serialized with quota admission; a process map or browser AbortController alone is insufficient. Legacy callers without the field retain their existing request/response shape; do not claim cancellation-before-unknown-admission guarantees for them.
- A repeated start/stop attempt must be owner-checked and idempotent, must not create another paid upstream session, and must not extend an old lease. A newer explicit Start uses a different attempt ID. A delayed terminate targeting old session/attempt A must never terminate B. Bound validation, cancellation records and abuse using existing authenticated controls; include additive SQLite/PostgreSQL migration and repeated/fresh/populated startup coverage if fields or a table are added.
- Persist revocation separately from accounting-final `ended_at`. Invalidate unused tickets and condition all post-await ElevenLabs credential/lease writes, relay ready/checkpoints and local callbacks on the targeted claim still being live. If credentials arrive after cancellation, discard them rather than return/start the stale connection. Old-session settlement remains idempotent and cannot unlock new-session admission.
- Termination commits application revocation and matching-claim release before billing lookup. Signal Qwen immediately in the owning worker; other workers observe persistent revocation, including while upstream connect/readiness awaits. Bound transport-confirmation waiting independently of application acknowledgment. Recovery must not finalize a live old Qwen relay prematurely merely because the account has admitted B; preserve its shutdown/final usage path and honestly mark orphan uncertainty.
- Active cooperative clients observe their own session's revocation via bounded authenticated status checks, with generation/session/account guards, and close their local adapter. Pending/offline Stop silences local resources immediately, offers an explicit retry, and does not falsely report server completion. Stop never automatically starts another call; explicit Start fetches current state/provider and fresh credentials. Existing late-settlement UI guards and quota provenance remain intact.

Mechanical type/field naming can be refined during implementation, but all of these causal/ownership semantics and the corresponding adversarial tests are required. Final code, API types, migrations and operations/spec documentation must agree.

## 1. Boundaries and provider selection

Reuse the conversation page, quota ledger, admin authentication and `AppSetting`. Keep realtime configuration independent of text/image model resolution.

- Persist `conversation.provider = elevenlabs | qwen`; absent means ElevenLabs. Resolve it from the database at each new session, not a process-only cache.
- `GET /api/v1/admin/conversation/config` returns the effective provider, source and per-provider readiness plus non-secret model/region. Readiness means local configuration is complete, not that a paid upstream handshake succeeded.
- `PUT /api/v1/admin/conversation/config` accepts only `{ "provider": "elevenlabs" | "qwen" }`. Require existing admin authentication; validate before committing. Invalid/incomplete provider selection leaves the previous value intact. No paid test on save.
- Add an independent voice section to admin settings; saving must not touch text/image settings. Explain that only new calls change.
- Snapshot provider/model/region on each session. Neither runtime control nor settlement re-resolves the global selection. Retrying means an explicit new session using the then-current provider. No automatic cross-provider fallback.

## 2. Provider-aware HTTP contract

All conversation bootstrap, configuration-dependent and settlement responses remain non-cacheable. Preserve existing service-worker NetworkOnly rules.

### POST `/api/v1/conversation/sessions`

Require user JWT; apply existing start rate limit (10/minute/user), minimum-balance check, configuration validation and atomic session admission before any paid connection. Response is discriminated by provider:

```typescript
interface SessionBase {
  version: 1
  session_id: string
  provider: 'elevenlabs' | 'qwen'
  balance_seconds: number
  session_limit_seconds: number
}
type SessionBootstrap =
  | (SessionBase & { provider: 'elevenlabs'; connection: {
      type: 'elevenlabs_webrtc'; token: string; conversation_id: string | null
    } })
  | (SessionBase & { provider: 'qwen'; connection: {
      type: 'qwen_relay'; path: string; ticket: string; expires_at: string
    } })
```

`session_id` is an opaque application UUID, never an upstream ID. `path` is a fixed same-origin API path. Keep the existing `GET /conversation/token` response shape as an ElevenLabs-only compatibility route, using the same admission service. It must not silently become a Qwen endpoint. New clients exclusively use provider-aware bootstrap.

### POST `/api/v1/conversation/sessions/{session_id}/end`

Require JWT and ownership; unknown and foreign session IDs get the same rejection. Optional `client_duration_seconds` is fallback evidence only. Return existing settlement fields plus `session_id`, `provider` and `duration_source`. For Qwen, request closure of its relay and return current persisted state; a browser end report alone cannot mark a live relay finally settled. Repeated calls poll/return the same state without another charge. Preserve legacy `/conversation/session-end` for existing ElevenLabs clients and tests; dispatch using the stored session provider, never global config.

## 3. Qwen backend relay

The approved path is browser <-> application WebSocket <-> Qwen WebSocket. Direct browser-to-Qwen WebRTC/AOQ is not part of this task.

### Endpoint and credentials

Model: `qwen3.8-omni-flash-realtime`.

- Beijing: `wss://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime`
- Singapore: `wss://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime`

A valid nonempty workspace takes precedence and uses the corresponding host above.
With empty workspace + Beijing, use only the verified shared compatibility URL
`wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime`.
Invalid nonempty workspace and workspace-less Singapore fail closed. Official
workspace guidance remains preferred for new capabilities; shared initialization
is not a newer-feature or speech-quality guarantee. Build the host with the
shared readiness/relay validator, not arbitrary administrator-supplied URLs.
Use explicit server-only Bearer authorization; never inherit text/image keys.

Server configuration: `QWEN_REALTIME_API_KEY`, `QWEN_REALTIME_WORKSPACE_ID`, `QWEN_REALTIME_MODEL` (default model above), `QWEN_REALTIME_REGION` (default Beijing). Existing ElevenLabs variables remain unchanged. No implicit credential inheritance from text/image settings. No admin key/voice/prompt editing in this version.

### Admission, readiness and deadline

- Bootstrap returns a random 256-bit relay ticket with a 30-second lifetime; store only its hash. Bind to the authenticated user and app session in shared database storage. Consume once atomically, rechecking balance and session state.
- Browser connects to `/api/v1/conversation/relay` and sends the ticket in the first JSON frame, not a URL query, JWT subprotocol or cookie-only identity. Require that frame within 3 seconds; cap unauthenticated connections per IP. Validate Origin against web origins and explicitly configured mobile WebView origins. No upstream socket opens before valid admission. Never log frames/tickets.
- Claim one application-managed active session per user with a database compare-and-set lease, including both provider bootstrap routes. Keep pending setup bounded at 30 seconds; release on failed setup. Reconcile stale leases before reuse. Existing old-client ElevenLabs behavior must remain documented: a previously issued provider token is not made revocable by our lease.
- Connect upstream with a 10-second initialization budget. Wait for `session.created`, send server-owned `session.update`, wait for `session.updated`. Do not forward microphone audio until ready.
- At model readiness record trusted start time and establish a monotonic `min(600, allowed balance)` deadline. Setup failure before readiness costs zero practice seconds. At deadline, disconnect, error or explicit stop, cancel active output and close the upstream socket; do not extend the limit during reconnect/retry.
- Persist trusted activity every 5 seconds and poll a persisted stop request on that cadence, allowing other HTTP workers to stop a relay. Deadline uses the owning worker's monotonic clock independently of browser timers or heartbeat polling. On graceful application shutdown, close upstream connections and finalize. Crash recovery uses last trusted activity, not an assumed completed ten-minute call.

### Browser-to-relay wire protocol

- First message: `{ "type": "authenticate", "ticket": "..." }`.
- Subsequent browser input: binary mono PCM16LE, 16 kHz; normal 20 ms frames (640 bytes). Accept bounded batches up to 200 ms (6400 bytes), reject odd-length/oversized frames. Maximum control frame 4 KiB. Do not forward arbitrary provider JSON or browser instructions/tool definitions.
- Allowed controls: `stop`, `ping` and playback acknowledgements tagged with response ID and monotonic played-sample position. Mute is implemented at capture level while retaining receive/playback and transport heartbeat; transmit silence rather than closing microphone listening whenever the assistant speaks.
- Relay events are application-defined `ready`, `transcript`, `audio`, `interrupted`, `usage`, `ended`, `error`, `pong`. Audio event carries response ID, output epoch, sample rate and base64 PCM; transcript carries stable item ID, role, partial/final status and replaceable text. Never forward arbitrary raw upstream envelopes to the UI.
- Maintain bounded server transport audio queues (at most 2 seconds), input rate limits with a small burst allowance, and transport heartbeat (10-second interval, 30-second stale-client cutoff). The browser playback scheduler needs separate finite burst headroom: target at most 30 seconds of scheduled 24 kHz audio and 1,024 outstanding source nodes, retaining the 96,000-byte per-frame limit. This caps scheduled Float32 PCM at about 2.88 MB plus bounded node/temporary decode overhead; release nodes on playback, interruption, error and teardown. Reject before buffer/node allocation when the remaining duration/node budget is exceeded. Do not block the upstream reader to pace audio, because that would delay speech-start/cancellation events behind generated audio. The live 0.5.0 smoke exposed premature disconnect with only 2.88 seconds of normal burst output; confirm the old two-second guard with an actual-adapter regression before adopting this 0.5.1 policy. Server queue, quota clocks and hard duration caps are unchanged. Cancel rather than buffer indefinitely under genuine overload; these bounds are not latency or billing guarantees.

### Model configuration and audio

Server-owned tutor instructions: English conversation practice, short turns, allow learner pauses, gentle correction after the learner finishes. No tools, search, camera or arbitrary client prompt overrides.

Use `modalities: ["text", "audio"]`, `audio.input.format` with PCM/16000 Hz, `audio.output.format` with PCM/24000 Hz, `audio.output.voice: "Tina"`, and `turn_detection.type: "semantic_vad"`. Enable learner transcription via `input_audio_transcription: {"model":"qwen3-asr-flash-realtime"}`; do not invent a different ASR model. Model-level applicability must be exercised with recorded upstream fixtures and eventually opt-in smoke; do not copy Qwen3.5-only fields or undocumented interruption flags.

Frontend uses AudioWorklet-based PCM capture/resampling and scheduled 24 kHz playback rather than assuming MediaRecorder produces raw PCM. Negotiate browser echo cancellation/noise suppression/auto gain and handle AudioContext activation/resume. Keep capture active while assistant output plays. Track output by response/epoch, including resampling and played versus merely queued samples.

Upstream mappings:
- PCM -> `input_audio_buffer.append` with base64 audio; VAD commits input automatically.
- `conversation.item.input_audio_transcription.delta` / `.completed` -> user partial/final transcript.
- `response.audio_transcript.delta` / `.done` -> assistant partial/final transcript.
- `response.audio.delta` -> 24 kHz output, preserving response/item association.
- `input_audio_buffer.speech_started` -> immediately invalidate output epoch, clear playback/queued audio and cancel the active model response with `response.cancel` when one is active. Ignore stale chunks and safely handle the no-active-response cancellation race.
- `response.done` -> deduplicated provider usage, including terminal/cancelled responses when provided.

The inspected client reference does NOT document `conversation.item.truncate` or an equivalent history-edit operation. Do not invent an OpenAI-style event or claim sample-accurate removal of unplayed Qwen history. Mark interrupted turns in UI/application state and include interruption-awareness in tutor instructions; evaluate repeat/continuation behavior in real quality tests. Record this limitation in release notes. If it makes conversation practice unusable, Qwen is not enabled in production until a supported solution is verified.

## 4. Persistence and accounting

### Session identity and fields

Keep existing integer PK and legacy `conversation_id` for ElevenLabs compatibility. Add:

- `session_id`: unique non-null application UUID, backfilled on old rows.
- `provider`: non-null default `elevenlabs`, explicitly backfill all historic rows.
- `provider_session_id`: nullable Text for opaque upstream identity; copy existing ElevenLabs `conversation_id` without changing legacy lookup.
- `provider_model`, `provider_region`: nullable snapshot fields; required for new Qwen rows.
- `started_at`, `ended_at`, `deadline_at`, `last_activity_at`, `stop_requested_at` and `duration_source`.
- `ticket_hash`, `ticket_expires_at`, `ticket_consumed_at`; secrets are never persisted in plaintext.
- `accounted_seconds`: non-null default 0, and nullable usage JSON plus completeness/provenance. Keep existing status lifecycle and never overload provider tokens into `credits_cost`.

Add `active_session_id` and `active_session_expires_at` to the per-user quota row for the cross-worker admission lease. Atomically claim after quota validation, clear only if still owned by this session. Use a transactional conditional update compatible with SQLite and PostgreSQL, with bounded retries on lock conflicts. This serializes application-managed calls, not a false promise of revoking old ElevenLabs tokens.

### Settlement and recovery

- Practice seconds and token/currency usage are independent. Qwen uses backend-observed elapsed time, rounded up to seconds and clamped to its granted limit, labelled `relay_clock`; ElevenLabs remains `call_duration_secs` labelled `provider_reported`. Client-only fallback remains unverified.
- Final deduction locks/conditionally advances session accounting in the same transaction as quota balance and ledger writes; debit only the difference from `accounted_seconds`. Existing ElevenLabs corrections/refunds remain intact. Cross-worker finalization and duplicate end callbacks must be tested against the same database.
- Qwen HTTP end marks a stop request; only relay teardown or orphan recovery writes trusted duration. A returned `pending` state is not falsely reported as verified final usage.
- Store Qwen audio/text input/output token breakdown by response ID; upsert/deduplicate final records, do not sum repeated events. Partial usage is explicitly incomplete; missing usage is not confirmed zero. If estimating CNY cost, record pricing/model/region/version and exclude unknown items rather than presenting an invoice amount.
- Existing ElevenLabs reconciliation must filter `provider=elevenlabs`. Add Qwen orphan recovery: after trusted lease/deadline expiry, settle only through the last trusted activity with `relay_recovery` provenance and usage uncertainty; clear stale admission leases. Never query Qwen session IDs against ElevenLabs.
- Implement idempotent SQLite/PostgreSQL startup migration for populated tables, including indexes/backfill and repeated initialization; `create_all` alone is insufficient.

## 5. Deployment, capacity and rollback

`deploy/nginx-easyspeak.conf:17` currently proxies `/api/` without explicit WebSocket upgrade headers or realtime timeouts. Add a relay-specific location with HTTP/1.1 Upgrade/Connection forwarding, bounded supported timeouts, no buffering and no ticket/body logging. Align public same-origin WSS routing with the frontend API base; test WebView routing explicitly. Promote `websockets` to an explicit tested backend requirement rather than relying on `uvicorn[standard]` transitively.

PCM traffic alone is about 32 KB/s upstream plus 48 KB/s downstream; a fully active ten-minute duplex session carries about 48 MB of raw media before JSON/base64/TLS overhead. Relay network legs and billable server egress depend on direction and hosting; do not treat Qwen model price as total application cost. Confirm deployment connection capacity before production selection.

Deploy schema/backend/proxy before frontend. Keep ElevenLabs selected initially. A rollback selects ElevenLabs for new sessions; existing Qwen relays keep their snapshots until close. Do not remove columns or kill old relays as a side effect of switching the setting. Deployment and paid/live smoke remain separately authorized operations.
