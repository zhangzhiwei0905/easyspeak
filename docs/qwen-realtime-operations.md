# Realtime voice providers — operation and validation

## What changes (not a deployment authorization)

The administrator's independent **语音对话供应商** section selects the provider for
**new** calls. It persists `conversation.provider` in `app_settings`. An absent
setting means ElevenLabs; text/image settings and environment credentials are not
changed. Saving only checks local configuration, **not** credential validity,
network connectivity, model permission, cost, or physical-device speech quality.
Offline implementation validation used mocked providers and no deployment.
A later user-authorized minimal probe (2026-11-09) reused the deployed text/image
Aliyun key: model listing returned HTTP 200, the target realtime model returned
`session.created`, and the actual tutor configuration returned `session.updated`.
Zero audio frames or response-generation requests were sent; full speech quality
and invoice cost remain untested. The resolver now supports that exact shared
Beijing endpoint when the workspace ID is empty, as a bounded configuration
compatibility path. The probe and this follow-up did not change production
credentials, deploy code or change the global provider selection.
Evidence: `.trellis/tasks/11-09-qwen-realtime-provider-switch/research/existing-aliyun-key-probe.md`.
The page notice follows the session's pinned provider. Qwen is attributed without
claiming any unverified retention policy; only ElevenLabs mentions Agent settings.

Qwen is a backend-owned WebSocket relay, not direct browser-to-Qwen WebRTC. The
browser receives a 30-second, single-use random ticket; only its SHA-256 hash is
stored. It sends that ticket in its **first WebSocket frame**, never in a URL,
subprotocol, access log, or local storage. The long-lived API key never leaves
the backend. JWT bootstrap/end and admin API-key auth use the existing application
boundaries. The unauthenticated socket requires an exact allowed Origin and
limits pending admissions to four per remote IP **per worker**. This is not a
replacement for ingress-wide connection/IP limits.

## Playback-burst patch evidence (2026-11-09; not deployed by this patch)

0.5.0 is live and ElevenLabs remains the global default. The first separately
authorized, isolated Qwen synthetic smoke received 305 input frames (195,200 bytes)
and nine output frames (138,240 bytes, 2.88 seconds of 24 kHz PCM), a correct first
English user transcript and a partial assistant transcript. It ended after
7.202924 relay-clock seconds / eight practice-quota seconds, before a second turn,
observed interruption during playback or complete usage. The browser waited about
44 seconds unaware of that early end. Its basic-only exit code zero was **not**
duplex acceptance or an invoice measurement.

An offline actual-adapter regression, imported through Vite with mocked media and
relay, reproduced `Audio output overload` for nine 320 ms chunks against the old
two-second browser scheduler. The finite browser-only policy below addresses that
confirmed failure; it does not establish that every live failure has been removed.
Deterministic tests cover burst admission, played-only cumulative acknowledgments,
interruption/capture continuity, continuation, pre-allocation limits and teardown.
The patch is not a deployed or live-duplex result. A separately approved bounded
paid test must still verify a second turn, interruption after audio starts,
continuation, settlement/lease cleanup and usage completeness. Physical/manual
speaker echo, perception, pronunciation and WebView quality remain separate gates.

## Configuration and infrastructure prerequisites

Use `backend/.env.example` (never browser `VITE_*` credentials):

| Setting | Meaning |
| --- | --- |
| `QWEN_REALTIME_API_KEY` | Explicit backend-only region/workspace-compatible key; no text/image key inheritance |
| `QWEN_REALTIME_WORKSPACE_ID` | Workspace host label (1–100 letters, digits, hyphens); optional only for Beijing |
| `QWEN_REALTIME_REGION` | `cn-beijing` or `ap-southeast-1` |
| `QWEN_REALTIME_MODEL` | Exactly `qwen3.8-omni-flash-realtime` |
| `CONVERSATION_ALLOWED_ORIGINS` | Comma-separated exact browser origins; production HTTPS origin, no `*`, path or trailing slash |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_AGENT_ID`, `ELEVENLABS_API_BASE` | Existing ElevenLabs credentials/agent; retain for rollback |

The server constructs, rather than accepting from a client:

```
wss://{workspace}.{cn-beijing|ap-southeast-1}.maas.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime
```

A valid nonempty workspace always takes precedence and retains the regional
`maas` host above. With an empty workspace and `cn-beijing`, the server constructs
only this verified shared compatibility URL:

```
wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime
```

Readiness and relay use the same endpoint validator. Invalid nonempty workspace
IDs (including whitespace/host/URL inputs), unsupported models/regions, and
workspace-less Singapore fail closed; there is no arbitrary endpoint field,
runtime retry, or automatic host/region/model/provider fallback. The Singapore
shared host is not verified and is not allowed. Explicit `QWEN_REALTIME_API_KEY`
and nonempty `CONVERSATION_ALLOWED_ORIGINS` remain required in both modes. The
same existing Aliyun key may be explicitly configured by an authorized operator;
the application never reads it from text/image configuration.

Official guidance favors workspace-specific hosts for current capabilities;
shared-host initialization evidence does not guarantee newer features, ongoing
support, speech quality or invoice cost. Where configured, workspace/key/region
must agree. Drain active calls before changing endpoint/credential configuration.
Qwen outbound connections deliberately do not inherit a process HTTP proxy. Install the declared, tested direct dependency
`websockets==15.0.1` in the backend image; an existing uvicorn transitive extra is
not a substitute. The approved local environment-only installation used
`backend/.venv/bin/python -m pip install websockets==15.0.1`; it succeeded from a
cached wheel without unrelated dependency upgrades.

Serve the frontend on HTTPS (localhost is a development exception). Microphone,
AudioContext and AudioWorklet support are required. The worklet is the same-origin
`/conversation-pcm.js`. Update any external CSP to allow same-origin `wss:` and
AudioWorklet modules if applicable. There is no silent fallback to a paid provider.

Apply the relay-specific location in `deploy/nginx-easyspeak.conf`: HTTP/1.1,
Upgrade/Connection forwarding, no buffering/access logging, 45-second read/send
timeouts. Browser pings every ten seconds keep idle relay sessions alive. The
application closes a stale client after 30 seconds. Confirm load balancers/CDNs
also support WebSocket upgrades and timeouts. The lease is database-owned, so
sticky routing is not required for correctness; a REST end request on another
worker persists a stop request which the owner polls within five seconds.

## Schema, rollout and rollback (operator actions, not performed here)

1. Back up the database and private environment using the normal operations
   procedure. Keep ElevenLabs selected. This is a **full backend** change: models,
   quota utilities, admin routes, relay utilities, dependency and startup migration
   must all travel together. The historical three-file
   `deploy/release_conversation.py` layer is **not suitable for this rollout**.
   Use the approved full backend release process; never mix a new router with an
   old quota model or omit the WebSocket dependency. Do not run a release command
   merely to validate this document.
2. Startup runs an additive SQLite/PostgreSQL migration after `create_all`.
   Historic rows get unique app UUIDs and provider `elevenlabs`; upstream IDs and
   ledger entries are retained. Additive columns include snapshots, hashed-ticket
   lifecycle, DB lease, trusted activity/deadline and usage provenance. PostgreSQL
   `status` widens to VARCHAR(32) for `settled_unverified`. Repeat startup is safe.
   SQLite old/fresh/repeated migrations were tested; a real PostgreSQL migration
   remains an operator validation gate, not a claimed result.
3. Ship the frontend/backend/proxy together, validate admin authentication,
   readiness, database migration, no-secret responses and upgrade routing before
   changing the provider. Existing active calls stay pinned to their stored
   provider/model/region. Do not change a workspace's credentials while calls for
   that workspace are active.
4. A real paid smoke is a **separate explicit approval**. Verify `session.updated`,
   English ASR, slow learner pauses, speaker echo, interruption continuation,
   mute, cancellation, network loss, server deadline, browser/WebView lifecycle
   and multi-worker recovery on target devices. Browser mocks and synthetic PCM
   tests do not prove any of these acoustic/device/credential properties.
5. Roll back **new calls** using authenticated admin PUT with
   `{"provider":"elevenlabs"}` (or the selector). Existing Qwen calls retain their
   pins and can finish or be ended. Drain them before rolling back binaries or
   removing Qwen configuration. Retain additive schema and ledger data; do not
   reverse migrations or reset leases to pretend a call never happened.

## Protocol, bounded traffic and accounting

`POST /api/v1/conversation/sessions` returns version 1 with app `session_id`,
`provider`, `balance_seconds`, `session_limit_seconds` and either
`connection.type=elevenlabs_webrtc` (token, nullable conversation_id) or
`connection.type=qwen_relay` (path, ticket, expires_at). The existing
`GET /conversation/token` and `POST /conversation/session-end` retain their
ElevenLabs response shapes. When an ElevenLabs token omits its upstream ID,
legacy `conversation_id` is a usable **app-session end handle**, not a fabricated
provider ID. Submit it unchanged to legacy session-end; ownership and the stored
ElevenLabs provider are checked before using the unverified fallback. Genuine
provider IDs keep their existing settlement semantics. The new bootstrap still
reports `connection.conversation_id=null` for missing upstream identity; the app
handle is never stored as provider identity or sent to vendor detail/reconciliation.
New-page end uses JWT-authenticated
`POST /conversation/sessions/{session_id}/end`; ownership failures are uniform
403. No tokens/bootstrap responses may be cached.

A per-user DB lease serializes **both** providers. Qwen authenticates within
three seconds, opens upstream within five seconds, waits at most another five
seconds for `session.created` → server-owned `session.update` →
`session.updated`. No input audio is forwarded before ready. Session options use
nested PCM formats, 16 kHz mono PCM16LE input / 24 kHz output, voice `Tina`,
`qwen3-asr-flash-realtime` input transcription and `semantic_vad`. The proactive
English tutor prompt and VAD are server-owned; client prompt/config events are
rejected. A normal tutor turn must end with exactly one specific, easy follow-up
question, and short answers such as `yes`, `no` or `maybe` must continue the
conversation. Explicit stop/goodbye turns are exempt. Mute sends silence, not a
stopped capture graph; capture keeps listening while assistant playback is
active.

Input PCM frames must be 20–200 ms (640–6400 bytes), even-length, with a 32 KB/s
bucket and 6400-byte burst. Control frames are at most 4 KiB / 20 per second.
Upstream frames are bounded at 160 KB; client queue has at most 100 events and
48,000 output samples (two seconds at 24 kHz), and writes time out after one
second. These are **server transport** limits, not browser playback headroom;
the upstream reader is not paced or blocked behind playback. Browser input
bufferedAmount remains bounded at 64 KB. Browser playback accepts finite
faster-than-realtime bursts: at most **30 seconds of scheduled 24 kHz output**
and **1,024 outstanding AudioBufferSource nodes**, with a **96,000-byte per-frame**
PCM16 limit. Duration/node overflow is rejected before AudioBuffer or source
allocation. Scheduled Float32 PCM is about 2.88 MB at the duration limit, plus
bounded node and temporary decode overhead. Completed sources disconnect;
interruption immediately clears outstanding sources and drops old epochs without
disabling capture. Stop, error and restart release the playback graph and timers;
old callbacks cannot mutate a new session. Genuine overflow still fails closed;
there is no unbounded queue, enlarged frame allowance or silent retry/fallback.
Server queue bounds, quota clocks, hard duration caps and cost accounting are
unchanged. Browser playback positions count **played, not merely queued** samples,
are cumulative per response and coalesced to at most
one advisory control every 100 ms (ten/second), leaving room for genuine ping/stop
controls under the relay's 20/second envelope. Interruption aggregates partially
played sources rather than sending a frame per source. Shutdown/failure discards
unsent advisory positions instead of delaying stop; all acknowledgment timers and
positions are cleared before another session.

The server's monotonic deadline is `min(600, admitted balance_seconds)` beginning
at readiness. Heartbeats persist trusted activity every five seconds and renew a
15-second lease. Qwen practice seconds are rounded up, capped at the grant, and
settled once under the quota row lock. Neither a browser end duration nor a
playback acknowledgment can manufacture trusted Qwen duration. REST end can
initially return `pending`/zero while the owner closes. The browser does not render
that zero as final consumption: it polls the idempotent end endpoint with a
one-second retry delay, up to ten attempts and a 15-second overall deadline
(including transient failures). Only `settled`/`settled_unverified` renders a
summary, followed by an authoritative quota refetch rather than an additive local
deduction. Timeout shows a deferred-settlement notice; server accounting/recovery
continues independently. Pagehide, unmount and a new session cancel polling and
invalidate in-flight end/quota results. Leaving sends a best-effort keepalive stop,
not a final consumption summary. Orphan recovery charges only through the **last persisted trusted
monotonic elapsed-seconds checkpoint**, not a presumed ten minutes; it explicitly marks `relay_recovery`,
`settled_unverified` and incomplete usage. A crash can undercount the unpersisted
activity interval. Recovery re-checks lease freshness under the settlement lock.

`duration_source=relay_clock` is trusted **application practice time**, not a
provider invoice duration. Qwen `response.done` token breakdowns are retained by
response ID with duplicate replacement, separately from ElevenLabs credits and
fiat. Missing/unfinished telemetry sets `usage_complete=false`; absent cost is
**unknown, not zero confirmed cost**. Interrupted/cancelled responses can still
incur provider usage. Shutdown or a broken upstream can lose terminal usage.
ElevenLabs reconciliation filters `provider=elevenlabs`. Existing provider-reported
duration and client-unverified temporary deduction rules remain. If an ElevenLabs
token omits its upstream conversation ID, app-session end uses the existing
bounded client-unverified fallback with the app UUID as ledger key; no provider
identity/duration is invented. Such a row cannot later be queried against a
provider API without an upstream identity and remains explicitly unverified.

## Interruption and costs: do not overclaim

`speech_started` cancels the active response, increments an audio epoch and clears
backend/browser pending playback. Already scheduled sources are stopped and stale
frames are discarded. Transcript updates replace the same role/item identity;
the last assistant line is marked interrupted. Playback acknowledgments count
actually elapsed samples at the provider's 24 kHz rate, but are advisory only.
The verified Qwen documentation does **not** specify `conversation.item.truncate`,
item deletion or another history-edit operation. None is sent. Unplayed assistant
content may remain in model context, even though local playback stopped; the tutor
prompt warns against assuming it was heard. Human continuation quality is a
release gate, not something tests or this prompt can guarantee.

### 2026-11-10 short-reply probe and silent-playback report

A user-approved three-session synthetic probe used the actual
`qwen3.8-omni-flash-realtime` model for 79.036 seconds total. Full synthetic
sentences produced completed replies with relevant follow-up questions. A
synthetic `Yes.` produced no `speech_started`, `speech_stopped`, commit,
transcript or response under three combinations: current prompt plus
`semantic_vad`, proactive prompt plus `semantic_vad`, and proactive prompt plus
`semantic_vad_ec`. The probe used direct WebSocket audio and does not prove
browser microphone, speaker echo or playback behavior. Evidence:
`.trellis/tasks/11-10-qwen-proactive-conversation/research/live-probe-2026-11-10.md`.

The user subsequently reported that Qwen often stops and waits when the learner
is not speaking. This may be a false `speech_started` caused by echo/noise, or a
normally completed tutor turn. The two cases must be separated. Do not treat
`server_vad` as the fix before testing silent assistant playback with both
headphones and speakers; it is more acoustically sensitive than the current mode
and may increase false interruptions. Do not remove `response.cancel` handling
without evidence because that would delay genuine barge-in and allow stale audio
to overlap. The implemented prompt-only change adds one follow-up question per
normal turn and keeps `semantic_vad` plus interruption behavior unchanged. It
does not claim to fix filtered short speech or echo-triggered cancellation;
those remain live-validation gates.

Research checked 2026-11-09 lists Beijing prices per million tokens: audio input
CNY 6 / output 12; text input 1.5 / output 4.5. Accompanying output text is charged
separately. Historical context and ASR can add costs; verify the current ASR and
regional price/eligibility in the provider console. Singapore prices were **not**
independently verified and must not be inferred from Beijing. These are research
figures, not a bill or measured per-minute saving. Raw fully active PCM is 32 KB/s
input + 48 KB/s output (~48 MB per ten minutes), before base64/transport overhead;
relay bandwidth, server capacity and provider tokens are distinct expenses.

## Offline regression commands

```sh
cd backend
DATABASE_URL=sqlite:////tmp/easyspeak-qwen-regression.db .venv/bin/python -m unittest discover -s tests
cd ../web
npm run lint
npm run build
EASYSPEAK_SCREENSHOT_DIR=$(mktemp -d /tmp/easyspeak-qwen-browser.XXXXXX) npm test
cd ../deploy
python3 -m unittest discover -p 'test_*.py'
```

Use a fresh temporary SQLite path and screenshot output directory for a new run.
Capture and compare SHA-256 for every file under `design/` before/after browser
commands; do not restore, delete or regenerate existing assets. The known earlier
overwrite incident remains unresolved even if the new run changes zero hashes.
The Qwen regression suite also invokes `backend/.venv/bin/python` to replay actual
adapter control traces through the real relay with a mocked offline upstream;
the installed backend test environment is required.
The screenshot environment override prevents existing browser tests from
modifying tracked design assets. Do not claim a successful opt-in paid call,
PostgreSQL deployment, real device session or nginx reload from these offline
checks. See the active task's implementation report for actual counts and the
separately disclosed screenshot-preservation incident from the earlier run.

## R8 account termination / restart compatibility boundary (2026-11-10)

This is implemented application control, **not** deployment authorization or proof
that supplier billing has ceased. End application admission, physical transport
closure and accounting settlement are separate facts.

The authenticated owner can GET `/api/v1/conversation/sessions/active`, including
an expired claim after refresh, and POST `/api/v1/conversation/sessions/terminate`
with exactly one UUID `session_id` or `start_attempt_id`. Both are no-store and
return credential-free `application_state`, `transport_state`, `settlement_state`
plus target/provider identity. Unknown/foreign explicit session IDs return 404;
owner attempt cancellation is idempotent even without a session. Never substitute
an untargeted account-wide Stop for an explicit old target: a delayed A Stop must
not revoke B.

New clients select a new UUID before POST `/conversation/sessions` and pass optional
`start_attempt_id`. The new `conversation_start_attempts` table has composite
owner+UUID primary key, nullable app session, cancellation timestamp and creation
timestamp. Admission and cancellation use the **same quota-row serialization**:
Stop before admission leaves a durable tombstone; bootstrap seeing any processed
attempt returns 409 without issuing another supplier credential. Stop after
admission records revocation, invalidates unused Qwen tickets and releases only
that session's admission, committing before transport waits or cost/detail calls.
ElevenLabs token completion rechecks its still-live claim and discards credentials
if revoked/replaced. No-attempt and legacy token/end APIs retain their contracts,
but cannot promise cancellation before an unidentified future admission.

The additive SQLite/PostgreSQL schema path adds
`conversation_sessions.transport_expires_at` / `transport_closed_at`, separate
from accounting-final `ended_at`, and creates the attempt table idempotently.
Fresh/legacy/repeated SQLite paths and PostgreSQL DDL compilation are tested;
this does **not** replace executing migration on a representative PostgreSQL
instance under operator approval. Attempts/tombstones currently have no pruning
job: do not delete them while late bootstrap requests might replay.

Qwen begins a persisted-stop observer before upstream connection/readiness, checks
at 200ms, and cancels those stages as well as active relay work. Same-worker Stop
signals promptly and waits at most 750ms for closure; acknowledgment can therefore
still say `transport_state=unconfirmed`. Recovery uses each relay's independent
20-second initialization / 15-second renewed transport lifetime, not just the
account's current admission: admitting B must not finalize draining A and discard
its last trusted time/usage. Old finalization compare-releases A only. Revocation
alone does not declare accounting final; shutdown/crash may still leave incomplete
usage and recovery-unverified duration.

The page discovers an old account claim on entry/409, offers explicit account End,
and offers a **fresh explicit Start only after server acknowledgment**. Offline
Stop immediately silences local media but retains the same retriable target and
reports account revocation as unconfirmed. It does not wait for provider cost
lookup to release admission and never auto-starts. Active cooperating clients
check their pinned session every two seconds (five-second status timeout, bounded
by grant plus 30 seconds), close their own adapter when revoked/replaced, and
cancel/guard polling on leaving/account change. New Start uses the current saved
admin provider and new credentials; old SDK/media/token/settlement results cannot
change the replacement call.

For ElevenLabs, owning-client SDK disconnect is implemented. Other-device physical
ElevenLabs disconnection and stopped provider billing remain explicitly
**unconfirmed**; Enterprise remote `end_call` entitlement/API availability is not
verified. Do not describe application acknowledgment as supplier end confirmation.
Qwen backend transport closure is controlled, but final usage completeness remains
independent. The existing incomplete supplier usage evidence (one record/two
outputs), manual-device quality and production multiworker acceptance remain
open; mocked control tests do not close them. Full backend validation also retains
unresolved pre-existing content/quiz/favorites failures and a later Python runtime
segfault; see the implementation handoff rather than treating this patch as
release-ready.
