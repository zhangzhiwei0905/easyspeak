# Realtime Conversation Contract

## 1. Scope / Trigger

Read before changing `/conversation`, its authenticated token proxy, SDK
lifecycle, or PWA caching. MVP targets Web PWA, not Capacitor audio.

## 2. Signatures

- `POST /api/v1/conversation/sessions` requires JWT and returns a version-1
  provider-discriminated bootstrap with app UUID `session_id`, provider, balance,
  grant and `connection.type` (`elevenlabs_webrtc`, `qwen_relay` or
  `fish_audio_webrtc`). See §9 and §11.
- Legacy `GET /api/v1/conversation/token` still requires JWT and serves ElevenLabs.
- Response: `{ token, conversation_id, balance_seconds, session_limit_seconds }`;
  insufficient quota returns 402 with a dict detail
  `{ message, code: "quota_exhausted", balance_seconds }` (see §8).
- Settings: `ELEVENLABS_API_KEY`, `ELEVENLABS_AGENT_ID`,
  `ELEVENLABS_API_BASE` (default `https://api.elevenlabs.io`).
- Installed `@elevenlabs/react@1.20.3` uses `ConversationProvider` and
  `useConversation`. Its `startSession` and `endSession` return `void`;
  connection failures arrive through `onError`, not an awaited rejection.

## 3. Contracts

- Token success and setup/upstream errors use `Cache-Control: no-store`.
- Workbox routes `/api/v1/conversation/` through `NetworkOnly` with
  `fetchOptions.cache = 'no-store'` BEFORE the general API cache rule.
- Never log upstream response bodies or error text that may contain secrets.
  Log status or exception type instead.
- Participant names use a SHA-256-derived pseudonymous identifier; do not send
  raw phone numbers or SMS openids to the SDK or participant-name field.
- A new start is allowed from SDK `disconnected` OR `error`, not just the
  former. Clear pending-start state on connection, disconnection and error.
- Invalidate pending token fetches on cancel, unmount and `pagehide`. Provider
  cleanup cannot prevent an application fetch from starting a later session.
- SDK errors must release existing SDK resources as well as display feedback.
- Render muted, speaking, listening, connecting, ended and failure states.
  Ending before the first transcript still counts as ended.
- Before a call, prioritize the remaining-time clock, available provider and
  Start. Do not render an empty transcript in setup. Setup may scroll on short
  viewports so notices and controls remain reachable.
- From pending Start through account-stop acknowledgement, hide setup and give
  transcript priority over the compact status and clock. Do not unlock provider
  selection merely because the local adapter disconnected. Keep two call actions
  side by side at ordinary phone widths; support an accessible short-view fallback.
- The call and review views are viewport bounded. On mobile subtract bottom
  navigation (including its border/safe area); normally only
  `.conversation-transcript` scrolls, not the header, status or call actions.
  Once ending is acknowledged, a nonempty transcript remains available for
  immediate read-only review until the learner explicitly returns to setup.
- Render both user and agent transcripts. On transcript updates use a layout
  effect to scroll the region, not the window. Observe region/content resize
  so late fonts, connection-state changes and viewport resizing cannot leave
  the latest reply below the visible region. Disconnect ResizeObserver on cleanup.
- Client timer stops at the admitted `session_limit_seconds` (= min(600, balance),
  fallback 600). A minimum balance of 60 is required by default. ElevenLabs Agent
  must also have its 600-second cap configured; its browser timer is not a trusted
  billing cap. Qwen enforces an independent server monotonic deadline from ready.
  Practice-time provenance and provider billing telemetry are distinct (§9).
- Suppress update prompts on `/conversation`. Existing global PWA activation
  behavior remains a separate concern; do not promise uninterrupted upgrades.
- ElevenLabs/Qwen live transcripts stay in memory. Fish finalized English text
  has the separate owner-history contract in §11. Provider-side retention
  depends on Agent settings; never claim that ElevenLabs cannot store audio.
- The voice page and Profile entry must also work with the tracked base
  theme. New palette variables need fallbacks to existing tokens; do not
  pull an unrelated theme redesign into a voice-only commit. Login-gate
  tests assert the gate form, not an SMS-specific button label.
- Multi-provider voice requires a **full backend release**, including new models,
  admin/quota/relay utilities, migration and `websockets==15.0.1`, plus the relay
  nginx upgrade location. The historical three-file `release_conversation.py`
  layer is insufficient; do not use it for this change. See
  `docs/qwen-realtime-operations.md`. Keep credentials private and ElevenLabs
  selected until separately approved rollout/paid validation.
- Opt-in paid smoke: `node deploy/verify_conversation_live.mjs
  --allow-paid-session`. It requires the local Vite proxy and a free port
  8000, runs isolated login/data, caps the call and tears down the backend.
  Synthetic capture verifies signal/control/lifecycle, not physical speech.

## 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Missing key or Agent ID | 503 setup message, no upstream request |
| Upstream HTTP/network failure | Generic 502, no secrets in logs or response |
| Empty/invalid token or non-string conversation ID | Reject upstream payload |
| Permission denied | Specific microphone feedback and retry without reload |
| Late token after cancel/route exit | No SDK start |
| SDK status `error` | Release resources and allow a fresh start |
| Connected + muted | Visible muted status |
| Session limit timer (min(600, balance)) | End session; wording distinguishes the 10-minute cap from quota exhaustion |
| Token 402 `quota_exhausted` | Show backend message + "go recharge" path to `/recharge`; start button disabled as 额度不足 |
| Session ended (disconnect / manual / pagehide / unmount) | Stop local media immediately; target `/conversation/sessions/terminate` by attempt/session, require server acknowledgment before offering fresh Start; `/conversation/sessions/{session_id}/end` separately settles, with bounded retries/keepalive on exit |

## 5. Good / Base / Bad Cases

- Good: reject permission, allow permission, retry in the same page.
- Base: fetch one JWT-authorized token, connect, mute, end.
- Bad: cache a token for 24 hours using the general read-only API rule.
- Bad: leave the page during token fetch, then start a hidden microphone session.

## 6. Tests Required

- `backend/tests/test_conversation.py`: authentication, no-store, bounded
  upstream request, malformed payloads, safe logging and timeout mapping.
- `web/tests/conversation.spec.ts`: real SDK setup-error page; simulated paid
  SDK boundary for retry, cancel, stale token, transcript, mute, limit and exit.
  Check no overflow at 360/390/768/1024/1440/1920px.
- `npm run lint`, `npm run build`, `npm test`; inspect generated `dist/sw.js`
  to confirm `NetworkOnly` precedes the general API cache.
- From `deploy/`: `python3 -m unittest test_release_conversation.py
  test_release_web.py`; reject unrelated/incomplete backend patches.
- Real permission grant, microphone capture, playback, interruption and billing
  still require a configured Agent and a short human audio test. Mock SDK
  tests do not satisfy those acceptance criteria.

## 7. Wrong vs Correct

```ts
// Wrong: retry is permanently disabled after SDK onError.
const canStart = status === 'disconnected'

// Correct: a failed session can be replaced.
const canStart = !starting && (status === 'disconnected' || status === 'error')
```

## 8. Conversation Quota & Billing

ElevenLabs charges conversational AI purely per call second (~410 credits/min
measured; no per-session fixed fee). The quota system mirrors that in seconds.

- Tables: `user_quota` (balance/gifted/consumed seconds), `quota_transactions`
  (kind grant|consume|redeem|adjust, signed amount, balance_after, verified),
  `conversation_sessions` (conversation_id unique, status pending →
  settled_unverified → settled), `redeem_codes`. Created by `create_all`;
  never alter them without a migration story.
- Lazy grant: first touch of `/quota/me` or token issuance creates the account
  and grants `conversation_gift_minutes` (AppSetting key, default
  `CONVERSATION_GIFT_MINUTES=15`) exactly once (dialect-specific
  `INSERT ... ON CONFLICT DO NOTHING` + rowcount).
- Token issuance requires balance ≥ `CONVERSATION_MIN_START_SECONDS` (60) and
  creates the pending session row with the upstream `conversation_id`.
- Settlement authority order: ElevenLabs
  `GET /v1/convai/conversations/{id}` `call_duration_secs` (verified) →
  client-reported duration clamped to [0, 660] (settled_unverified) → stay
  pending. Settlement is idempotent per conversation_id; re-reporting an
  unverified session retries upstream and adjusts (多退少补) with an `adjust`
  transaction. Deduction clamps balance at 0; excess goes into the note.
- `backend/scripts/reconcile_conversation_usage.py` (has `--dry-run`) settles
  orphaned pending/unverified sessions from the conversations list API; run it
  after any window where clients could not report (old frontend, crashes).
- `/api/v1/quota/` must stay `NetworkOnly` no-store in the SW, before the
  general API cache rule, or balances render stale.
- Redeem: codes are `ES-` + 10 chars from a 32-char unambiguous alphabet;
  plaintext is returned only at generation; admin lists mask as
  `ES-****-<last4>`. Redeem endpoint is rate-limited 5/min/user and answers
  invalid/used codes with one identical message. Code rows are locked
  `with_for_update` during redemption.
- Do not display client-timer duration as billed usage without marking it
  unverified; the server-verified number is the only billable truth.


## 9. Backend-owned Qwen relay (2026-11-09)

### Bootstrap / ownership / admission

- Admin GET/PUT `/api/v1/admin/conversation/config` uses existing `verify_admin`;
  provider choices are `elevenlabs|qwen|fish_audio`. The DB key `conversation.provider` is separate
  from text/image settings and defaults to ElevenLabs. Readiness is a local
  configuration check, never a paid test. A setting change affects new calls only.
- Sessions durably pin provider/model/region, app UUID and optional upstream ID.
  Legacy rows migrate as ElevenLabs. A per-user database quota lease admits at
  most one call across providers/workers; use atomic locks, not a process map.
- The Qwen connection contains relative relay `path`, opaque `ticket`, `expires_at`.
  Construct the socket on the API origin. Ticket is 256-bit random, DB SHA-256
  hash only, one use/30 seconds, and the **first frame** must be
  `{"type":"authenticate","ticket":"..."}` within three seconds.
  Never place tickets/JWT/keys in URLs, subprotocols, logs or persistent storage.
- Exact Origin allowlist and per-worker pending-IP bound protect unauthenticated
  sockets; deployment-wide rate/concurrency control remains an ingress concern.
- POST `/conversation/sessions/{session_id}/end` verifies JWT ownership and stored
  provider. Qwen end persists a stop request, not client duration. The response can
  still be pending while the relay owner tears down. Refresh quota on settlement.

### Provider and audio protocol

- Model is exactly `qwen3.8-omni-flash-realtime`. A valid nonempty workspace
  retains the regional WS endpoint:
  `wss://{workspace}.{cn-beijing|ap-southeast-1}.maas.aliyuncs.com/api-ws/v1/realtime?model=...`.
  Empty workspace + Beijing alone uses the verified shared endpoint
  `wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime`.
  Readiness and relay share endpoint validation. Invalid nonempty workspace,
  unsupported region/model or workspace-less Singapore fail closed: no arbitrary
  URL or runtime host/region/model/provider fallback. Explicit realtime key and
  allowed origins remain required; no text/image credential inheritance.
  Keys stay backend-only; bootstrap/admission contracts are unchanged. Official
  docs favor workspace hosts; the shared-host zero-audio initialization probe
  proves neither newer-feature support nor full speech quality/cost.
- Wait for `session.created`, send server-owned `session.update`, then wait for
  `session.updated`; **no capture PCM is forwarded before normalized ready**.
  Initialization is bounded (five-second connection + five-second readiness).
- Nested input/output PCM configuration: mono PCM16LE 16 kHz input / 24 kHz
  output, `qwen3-asr-flash-realtime` ASR, `semantic_vad`, voice `Tina` and short
  English tutor prompt. Clients cannot override prompt/model/VAD/session options.
- The server-owned Qwen `TUTOR_INSTRUCTIONS` require every normal completed turn
  to end with exactly one specific, easy follow-up question. Short answers such
  as `yes`, `no`, `maybe` or one word are meaningful and must continue the
  conversation; explicit stop/goodbye turns are exempt. This is prompt-only:
  it cannot make a pre-model filtered turn reach the model or prevent an
  echo-triggered `speech_started` from canceling playback. Tests assert the
  exact instructions and that `turn_detection` remains `{"type":"semantic_vad"}`.
- Browser `web/public/conversation-pcm.js` AudioWorklet converts actual device
  rate (including 44.1/48 kHz) to mono 16 kHz with streaming fractional phase;
  frames are 20 ms/640 bytes. Silence on mute, capture stays active during output.
  Playback schedules 24 kHz buffers through AudioContext device resampling.
- Relay permits even 640–6400-byte PCM frames with a 32 KB/s bucket, bounded
  controls and an unchanged **2-second server transport queue**. Never pace/block
  the upstream reader behind browser playback; that delays cancellation events.
  Browser input bufferedAmount remains bounded at 64 KB. Browser playback has
  separate finite burst headroom: **30 seconds of scheduled 24 kHz audio** and
  **1,024 outstanding source nodes**, retaining **96,000 bytes per PCM16 frame**.
  Reject duration/node overflow before AudioBuffer/source allocation. Scheduled
  Float32 PCM is about 2.88 MB at the duration cap, plus bounded node/temporary
  decode overhead. Completion disconnects nodes; interruption releases all
  outstanding nodes immediately without disabling capture, and rejects old epochs.
  Stop/error/restart clear nodes, timers and positions; stale callbacks cannot
  affect a later session. Overflow/errors close and release mic/context/socket,
  never silently accumulate or retry/fallback. Server clocks, cost and session
  caps are unchanged. Heartbeat ten seconds; stale client closes at 30.
- Qwen turn-detection evidence must distinguish a model turn that completed
  normally from an active response canceled by `speech_started`. The 2026-11-10
  synthetic probe missed a short `Yes.` under `semantic_vad` and
  `semantic_vad_ec`, but direct WebSocket audio did not exercise speaker echo or
  physical barge-in. A later user report described Qwen stopping while the
  learner was silent. Do not equate that report with the short-reply VAD miss.
  Capture metadata-only phase, transcript-presence, cancellation/completion and
  device context; never retain raw audio or transcript content in those logs.
  Do not switch to the more sensitive `server_vad` until silent assistant
  playback, headphones, speakers and genuine interruption have been tested.
- Browser relay/audio failures must use the fixed
  `reportBrowserException()` catalog and remain subject to local dedupe and
  batching. The server records its own relay failure first; a received
  `{type:"error"}` must not be re-reported as a browser WebSocket failure.
  Never include raw error messages, audio, transcripts, ticket/JWT, query
  strings or upstream frames. See
  `.trellis/spec/backend/user-exception-diagnostics.md`.
- `speech_started` cancels active generation, advances epoch, drops stale queued
  audio and stops browser sources. `played_samples` is cumulative per response,
  counts elapsed 24 kHz playback (not queued samples), and is advisory only, never
  billing authority. Aggregate partial sources and throttle globally to one control
  per 100 ms, including across response IDs/interruption bursts. Teardown discards
  pending advisory positions rather than delaying stop. The last assistant line
  shows interrupted.
- **No documented Qwen history truncation/delete event was verified.** Do not send
  `conversation.item.truncate` or claim model context was rewound. Unplayed content
  may remain in context after local playback cancellation; disclose this limitation.
- Transcript deltas/finals normalize by role+item ID and replace an existing line;
  do not append duplicate final lines or add invented pronunciation scoring.

### Settlement / uncertainty / tests

- Qwen trusted monotonic ready-to-close time is rounded up and capped at
  `min(600, admitted balance)`, settled once under DB quota lock. Five-second trusted monotonic elapsed-seconds
  checkpoints + renewed lease permit recovery through last persisted activity only.
  Recovery source `relay_recovery` is unverified; a crash may undercount the last
  unpersisted interval. Fresh lease must be rechecked under the settlement lock.
- Qwen per-response token usage (`response.done`, dedup by response ID), completeness,
  ElevenLabs credits/fiat and application practice seconds are separate fields.
  Missing/cancelled terminal usage is uncertain, **not free or confirmed zero**.
  `relay_clock` practice duration is not a provider invoice measurement.
- ElevenLabs reconciliation filters `provider=elevenlabs`. Missing upstream ID uses
  app-UUID ledger-key client-unverified bounded fallback, not fabricated provider
  duration; without upstream identity later provider reconciliation is unavailable.
- Stable test seams: `web/src/lib/elevenLabsConversation.ts` (SDK wrapper), exported
  `QwenConversation` transport, actual public worklet source and mocked upstream
  event fixtures. Do not mock Vite optimized dependency filenames.
- `web/tests/qwen-conversation.spec.ts` imports the actual Vite adapter with media
  mocks: nine 320 ms chunks reproduce the former `Audio output overload`, then
  verify finite burst admission, partial-playback interruption/capture, continuation,
  duration/node boundaries before allocation, per-frame rejection and stop/error/
  restart callback isolation. These offline tests do not establish live duplex or
  physical/manual speech quality. The first authorized synthetic live smoke saw
  ASR plus 2.88 seconds of output but no second turn/interruption/complete usage;
  its basic-only success exit was not duplex acceptance. Keep these gates distinct.
- Run browser regression with `EASYSPEAK_SCREENSHOT_DIR` pointing to a fresh `/tmp`
  directory; existing screenshot tests otherwise overwrite dirty design assets.
  Real provider/device/echo/continuation and PostgreSQL tests remain separate gates.

## 10. Account termination and fresh explicit Start (R8, 2026-11-10)

- `POST /conversation/sessions` accepts optional UUID `start_attempt_id`; choose a
  fresh UUID **before** every explicit Start. Version 1/provider-discriminated
  bootstrap and legacy no-attempt callers remain compatible. Never reuse an
  attempt to obtain another paid credential: duplicate/previously cancelled
  attempts return 409. Legacy callers cannot cancel an unknown future admission.
- JWT owner-only, `Cache-Control: no-store` controls:
  - `GET /conversation/sessions/active` discovers the current claim, including an
    expired actionable claim. No credentials are returned; auth/network failure
    is **not** an empty account.
  - `POST /conversation/sessions/terminate` requires exactly one UUID
    `session_id` or `start_attempt_id`. Never send an untargeted delayed Stop.
    A nonexistent/foreign explicit session returns 404; repeated owned targets
    are idempotent. Owner+attempt tombstones may exist before any bootstrap.
  - Result fields: nullable `session_id`, `start_attempt_id`, `provider`;
    `application_state=none|active|expired|revoked|ended`,
    `transport_state=not_started|closed|unconfirmed`, and `settlement_state`
    (`not_started` or the stored accounting status). These are separate facts.
- `conversation_start_attempts` durably serializes owner+UUID cancellation and
  admission under the same quota write lock. A process-local abort/map alone
  cannot fence a bootstrap arriving after Stop. Stop commits revocation, invalidates
  unused tickets and compare-releases only its session's admission **before**
  waiting for transport or any supplier detail/cost. Revocation does not set
  accounting-final `ended_at`. Token completion must recheck the live claim.
- Qwen observers start before connect/readiness and read persisted revocation
  every 200ms, including another worker's Stop; local signaling additionally
  bounds the REST closure wait to 750ms. Independent transport liveness
  (`transport_expires_at`) preserves draining A after B admission; recovery and
  finalizers must not prematurely settle A or release B. A broken worker may
  still lose final usage; recovery remains explicitly unverified.
- On entry/409, show discovered old call with an actionable account-end button.
  Pending bootstrap Stop targets its UUID; connected/discovered Stop targets
  the pinned app session. Stop never auto-starts. Unknown/offline/500 Stop keeps
  the same retriable target and reports only local media stopped, not account
  revocation. Fresh Start after acknowledgment uses the **current saved** admin
  provider and new credentials, including same-provider restart.
- Bound status waits to five seconds; cooperating active clients check every two
  seconds for at most the call limit plus 30 seconds. Revocation closes only
  their own adapter/target, never the account's replacement B. Cancel/guard
  checks, status waits and settlement retries on exit/restart/account change.
  Do not keep protected-path polling after leaving. Late A token/media/SDK
  callback/transcript/disconnect/settlement/quota responses cannot mutate B.
  Each ElevenLabs call has an isolated SDK provider; effect replay cannot start
  and cancel one pending SDK lock. Qwen PCM/transcript/playback rules above stay
  unchanged.
- ElevenLabs acknowledgment confirms application revocation only. The owning
  client ends its SDK connection; cross-device physical disconnection and stopped
  supplier billing are **unconfirmed**. Enterprise remote `end_call` availability
  has not been verified. Display this uncertainty distinctly, never “billing
  stopped.” Real-device/supplier and production multiworker gates remain open.
- Regression sources: `backend/tests/test_qwen_realtime.py` (durable pre-admission
  stop, duplicate/concurrent attempts, delayed token, persisted cross-worker stop
  through connect/readiness/active, ticket replay, ownership, draining accounting,
  migrations/provider changes); `web/tests/account-session-termination.spec.ts`
  exercises actual page/adapters with only external SDK/media/API fixtures.

## 11. Fish Audio Live 3 and owner transcript history (2026-11-13)

### 1. Scope / Trigger

Applies to the third provider `fish_audio`, its backend Agents REST boundary,
browser WebRTC adapter, lifecycle/settlement worker and read-only English
history. Fish uses hosted Live 3 full duplex through
`@fishaudio/agent-client@1.0.0`; do not copy Qwen's PCM relay into this path.
Deployment, global activation and paid acoustic tests require separate approval.

### 2. Signatures

- Backend-only env: `FISH_API_KEY`, `FISH_AGENT_ID`,
  `FISH_AGENT_API_BASE=https://api.fish.audio`, `FISH_AGENT_ENGINE=live3`;
  optional existing `FISH_PROXY`. These never become `VITE_*` values.
- Bootstrap `connection.type=fish_audio_webrtc` contains only the opaque
  short-lived `session_token` (`session_id`, `expires_at`,
  `max_duration_seconds`, `transport=livekit`, `livekit_url`, `token`). The
  long-lived Fish key and server tutor prompt are never returned.
- Fish uses `conversation_sessions.transcript_status` (`pending`, `ready`,
  `failed`, `deleted`), `transcript_json`, `transcript_synced_at` and
  `transcript_deleted_at`. See §12 for the other providers and additive columns.
- JWT/no-store owner APIs: `GET /conversation/history?page=1&size=20`,
  `GET /conversation/history/{app_session_id}` and `DELETE` on the same detail
  route. Without `view=unified` these remain the legacy Fish-only APIs.
  There is no resume/restore credential or action.

### 3. Contracts

- Admit quota/start-attempt ownership before `POST /v1/agent/sessions`. Send a
  pseudonymous user ID, app metadata, `record_audio=false`, `tool_events=false`
  and server-owned English Live 3 overrides. Recheck the exact live claim after
  upstream await; remotely discard late credentials after cancellation without
  releasing a replacement session's lease.
- The app UUID and Fish `provider_session_id` are distinct. Explicit Stop first
  revokes the app session, then remotely ends the pinned Fish ID. Only a
  successful end or completed provider history confirms physical closure.
- Observe provider activation before starting the server deadline. Enforce
  `min(600, admitted balance)` independently of Fish's 600-second Agent cap.
  Completed `duration_seconds` settles once as verified `provider_reported`;
  failed/unjoined is zero, while active/pending/unknown remains unsettled.
  Preserve actual cutoff overrun and missing-cost uncertainty.
- Reconcile `getTranscript()` after browser reconnect. Fish events during
  reconnect are not replayed. Reset mute and invalidate old generations on a
  fresh Start; no credential or transcript is persisted by the live adapter.
- Provider history returns message text in `items[].content` (the early beta
  fixture used `text`; the normalizer may retain that fallback). Replace one
  normalized whole snapshot of English user/assistant messages. Filter prompts,
  tools, errors, analysis and recordings. A completed positive-duration call
  with `items=[]` is still synchronizing, not ready: keep it pending and retry,
  and never replace prior non-empty text with that transient empty page. Include
  legacy empty-ready positive-duration rows in the retry scan so v0.15.0 records
  can self-heal. Transcript-sync failure must not block valid duration
  settlement and remains retryable after settlement.
- History is owner-only/read-only. Delete clears only local review text and
  leaves a tombstone; quota/ledger rows are unchanged and Fish cloud deletion is
  not claimed. Delete and snapshot sync share the quota lock so a stale worker
  cannot reimport deleted text. Foreign/unknown/deleted IDs return uniform 404.

### 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Missing/invalid Fish env | Unready/422 on selection; no paid request or provider replacement |
| Invalid/malformed join token | Safe setup failure; no token/body/key logging |
| Stop while create is pending | Late token is not returned/started; exact Fish session is remotely discarded |
| Old upstream active or unknown | Block replacement Start; do not assume local lease expiry stopped billing |
| Provider duration unavailable | Remain pending/retryable; never promote client timer to verified usage |
| Transcript unavailable after completed duration | Settle duration, retain previous snapshot, retry pending/failed text |
| Completed with duration but `items=[]` | Keep/revert empty snapshot to pending; retry without another deduction |
| Message has `content` but no `text` | Normalize its string content; never seal all messages as an empty ready transcript |
| Older backend omits `providers.fish_audio` | Admin renders Fish as unconfigured and disables selection; never crash |
| Deleted/foreign history ID | Uniform 404; later workers/reconciliation cannot reimport a tombstone |

### 5. Good / Base / Bad Cases

- Good: a completed call settles 13 provider seconds once under concurrent
  workers, then exposes two ordered English messages to its owner only.
- Base: a failed first transcript sync leaves a settled record in the retry
  scan and becomes ready without a second consume transaction.
- Bad: marking a timed-out Fish call free/closed, returning its LiveKit token in
  history, resuming an old session, or deleting only the JSON without a durable
  tombstone and lock ordering.

### 6. Tests Required

- `backend/tests/test_fish_audio.py`: config/readiness, private request shape,
  no-store bootstrap, cancellation with late credentials, remote Stop, active
  deadline/overrun, failed/completed idempotency, old-session overlap guard,
  history ownership/delete, malformed transcript recovery, real `content`
  normalization, delayed empty pages, legacy empty-ready repair and
  post-settlement retry. Existing ElevenLabs/Qwen suites must stay green.
- Real PostgreSQL rehearsal: fresh/populated/repeated additive migration and
  concurrent settlement create one consume row; SQLite alone is not proof.
- `web/tests/fish-audio-conversation.spec.ts`: live partial/final upsert,
  reconnect snapshot, mute/fresh Start, permission/SDK failure, history
  list/detail/delete/empty states and responsive overflow. Existing admin
  fixtures without Fish readiness verify rolling-deploy compatibility.
- Run complete backend/frontend/deploy regressions, lint/build and inspect SW
  NetworkOnly ordering. Real English turns, interruption, mobile autoplay,
  mainland WebRTC connectivity, remote Stop, low-balance cutoff and provider
  billing remain separately approved live gates.

### 7. Wrong vs Correct

```python
# Wrong: transcript failure prevents authoritative usage settlement forever.
snapshot = normalized_transcript(detail)
settle_completed_duration(detail["duration_seconds"])

# Correct: preserve prior text/retry state and settle valid duration independently.
try:
    snapshot = normalized_transcript(detail)
except FishUpstreamError:
    retain_prior_snapshot_and_retry()
settle_completed_duration(detail["duration_seconds"])
```

```tsx
// Wrong: a rolling-deploy response without the new provider crashes Admin.
config.providers.fish_audio.ready

// Correct: absence means not configured; the backend still validates selection.
config.providers.fish_audio?.ready ?? false
```

Operations and rollout details: `docs/fish-audio-realtime-operations.md`.

## 12. Learner provider selection and unified transcript history (2026-11-18)

### 1. Scope / Trigger

Applies to the Web/PWA pre-call provider selector, admin voice policy, and
owner-only review of new calls. The app stores bounded original speech text,
not recordings. No historical transcript backfill; eligible older calls can
appear with unavailable text or model information. §9–11 still govern
transport, account-level stop, quota, and Fish snapshot behavior.

### 2. Signatures

- Admin `GET/PUT /api/v1/admin/conversation/config`: PUT body
  `{provider, enabled_providers?}`; response `{provider, source,
  enabled_providers, explicit_policy, providers}`. `provider` is the default;
  IDs are `elevenlabs | qwen | fish_audio`. `providers` is the admin readiness
  map (`ready`, `model`, `region` per entry). Persist default in
  `conversation.provider` and explicit enablement as a JSON array in
  `conversation.enabled_providers`.
- JWT `GET /api/v1/conversation/providers` returns `{default_provider,
  providers, history_view: "unified"}`, where `providers` is an array of
  offered IDs, with no credentials or provider configuration. JWT `POST
  /api/v1/conversation/sessions` accepts `{start_attempt_id?: UUID,
  provider?: ConversationProvider}`; bootstrap stays version 1 and returns
  the resolved provider for adapter validation.
- JWT history list, detail and delete use the §11 routes with `?view=unified`
  (combine with `page` and `size` for the list). Summary fields are `session_id`,
  `provider`, nullable `started_at`, `ended_at`, `duration_seconds`,
  `transcript_status`, `message_count`, `model_ids`, `model_attribution_complete`.
  Detail alone adds `messages` (`role: "user" | "agent"`, `text`, optional
  `sequence` / `interrupted`). Delete returns `{deleted: true}`.
- `ensure_conversation_schema(engine)` adds `transcript_message_count`,
  `transcript_models_json`, `transcript_attempts` (default `0`),
  `transcript_next_attempt_at`, and `history_duration_seconds` to
  `conversation_sessions` without rewriting old calls or their accounting.

### 3. Contracts

- Offered = enabled ∩ locally ready. Before any explicit list is saved, only
  the current default is implicitly enabled. Default-only legacy writes keep
  an explicit list unchanged; explicit writes serialize with legacy writes
  and validate the list and default before committing both. A previously
  enabled non-default may remain enabled when unready, but is not offered.
- Omit `provider` for the untouched default; resolve it at Start, not at
  discovery. For an explicit choice, reject a stale selection before
  admission or vendor calls and require a fresh selection/Start. An older
  backend may ignore the new field: if explicit choice differs from bootstrap,
  terminate the issued session without connecting. Discovery `404` alone
  permits old default-only UI and old Fish history. Lock the chooser during
  setup, calls and unresolved stops; never let a choice change start a call.
- Only eligible ended or provider-verified conversations appear, not token
  issuance/setup attempts. Qwen/Fish use pinned session model; for ElevenLabs,
  use verified captured `producing_llm` evidence (possibly multiple models).
  Do not render an Agent ID or substitute current config when evidence is
  absent or incomplete. Use provider-specific duration evidence rather than
  inventing timestamps or promoting a client timer.
- Qwen saves deduplicated finalized speech from the relay, not browser uploads
  or deltas. Capture is bounded (256 messages, 4,000 chars/turn, 64,000 chars
  total) and checkpoints are partial; retry unchanged data on transient write
  failure. A final snapshot can still be partial after interruption, missing
  speech, disconnect or truncation. Abrupt process loss can lose unflushed
  text. ElevenLabs takes terminal REST snapshots only when both the upstream
  session and agent match the issued row; retry delayed data independently of
  settlement using bounded backoff. Do not weaken upstream retention to obtain
  missing text. History reads never contact the provider.
- `no-store` (including learner API errors), with conversation GETs routed
  `NetworkOnly` ahead of general service-worker caches. Delete wipes local
  speech/model evidence, preserves accounting and is not a provider-cloud
  delete. Qwen and ElevenLabs writers serialize with deletion through
  `lock_transcript(db, session_id, openid, provider)`; Fish uses the quota lock.
  Re-read the tombstone under the lock before replacing text.

### 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Invalid provider enum, empty/duplicate enabled list, newly enabled unready provider, or default unready/not enabled | `422`; invalid policy writes leave both keys unchanged |
| Explicit choice becomes disabled or unready | Start `409` (`detail: "provider_unavailable"`); no admission/vendor request/silent fallback |
| Omitted choice with an unavailable default | Start `503`; do not choose a different provider automatically |
| Legacy ElevenLabs token route after explicit ElevenLabs disablement | Reject issuance; policy cannot be bypassed by using the legacy route |
| Missing/foreign/deleted history ID | `404`; late retries cannot resurrect deleted text |
| Truncated or missing speech | Report `partial` for retained incomplete text; absent text may be `pending`, `failed`, or `unavailable`, not a fabricated transcript |

### 5. Good / Base / Bad Cases

- Good: enable Qwen and Fish, keep Qwen default, then explicitly start Fish;
  the call and its history stay attributed to Fish after admin policy changes.
- Base: the admin has not saved a list, so the ready default is the only
  offer. An unmodified learner selection follows the server's current default.
- Bad: assign ElevenLabs history the current Agent ID as an LLM label, read
  transcript text from a browser cache, or let late sync undo deletion.

### 6. Tests Required

- Verify admin auth, readiness and atomic validation, legacy config/start,
  unavailable choice before admission, old bootstrap mismatch and stop locking.
- Verify all providers' ownership, list vs. detail payloads, unavailable model
  evidence, and delete-vs-sync. Execute additive migration on populated
  PostgreSQL and verify both Qwen and ElevenLabs writes wait on a delete lock
  and respect its tombstone; SQLite-only tests do not prove this.
- Test durable Qwen checkpoints, clean/incomplete/disconnected final capture,
  ElevenLabs mismatched identity, delayed/recovered snapshots and quota
  independence. Lint, build, and inspect generated service worker ordering.
- Separately validate target ElevenLabs Agent transcript REST permission and
  retention (including Zero Retention Mode) before relying on live review.
  Local `ready` does not validate live/paid calls, billing, or target devices.

### 7. Wrong vs Correct

```ts
// Wrong: sending an unchanged default pins a stale discovery response.
const body = { start_attempt_id: attemptId, provider: discoveredDefault }

// Correct: a manual choice is pinned; an untouched choice is resolved at Start.
const body = { start_attempt_id: attemptId, ...(explicitChoice ? { provider: explicitChoice } : {}) }
```
