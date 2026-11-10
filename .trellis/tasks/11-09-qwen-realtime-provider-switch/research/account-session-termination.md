# Explicit account-session termination and fresh restart

Status: user-approved R1 work commit `8426ce8` published **0.6.0**, API activation 2026-11-10 09:38:00 Asia/Shanghai; actual populated/fresh PostgreSQL and public account-control/UI/auth verification passed. The administrator's Qwen selection was preserved; no real-user forced termination or new paid voice call occurred. Application termination/fresh admission follows server acknowledgment; unconfirmed remote supplier closure and possible billing overlap remain explicit. Full supplier usage/invoice, physical devices and multi-worker runtime remain independently open. See `docs/deployments/2026-11-10-account-session-termination.md`.

## User goal

A user can actively terminate their account's current conversation at any point, then explicitly start a fresh conversation using the currently saved voice provider. They must not wait approximately eleven minutes for an abandoned ElevenLabs admission lease. Stop must be available after refresh/failed connection as well as on the page that originally opened the conversation.

## Read-only production evidence

- The user-specified phone suffix 7088 matched exactly one phone-login account. No full phone number, JWT, ticket or raw session identifier was recorded.
- Its only stored session was ElevenLabs: issued 19:18:22, started 19:18:23 Asia/Shanghai; no end or stop report, `pending`, session limit 600 seconds. Its lease expired at 19:29:23, and was already invalid at inspection 19:36:58.
- The administrator's global setting became Qwen at 19:19:27. The old session retained ElevenLabs, by design. No successfully created Qwen session existed for this account at inspection.
- `backend/app/utils/conversation_sessions.py:127-133` atomically claims the account's quota-row lease or returns 409 `已有进行中的对话，请结束后重试`. A different phone account admitted new calls while the old lease was valid: this is not a global lock.

## Historical pre-R8 implementation gaps (0.5.1 source at investigation)

- `web/src/pages/Conversation.tsx:262-288` stores the admitted application session identity only in memory. A refreshed page or 409 response does not provide a usable recovery view for an old account-owned session.
- `web/src/pages/Conversation.tsx:309-317` stops the local adapter and reports the locally known session. It cannot discover an old session after losing the ref.
- `backend/app/routers/conversation.py:200-229` combines user stop and settlement. Qwen records a stop request; a running relay may be in another worker and polls every five seconds. ElevenLabs settlement performs a provider detail lookup before releasing admission.
- `backend/app/utils/qwen_relay.py:101-129` owns a process-local `(stop, done)` registry. The normal stop waiter is installed after initialization, at `backend/app/utils/qwen_relay.py:337-341`; setup cancellation and cross-worker stop must also be covered.
- `backend/app/utils/conversation_sessions.py:36-69` uses `ended_at` as the finalization guard. Do not set this to fake a completed settlement when only admission has been revoked, or final trusted duration/usage could be dropped.
- `backend/app/utils/conversation_sessions.py:30-33` releases only a matching old lease. Preserve this compare-and-release property so late session A teardown cannot unlock session B.
- ElevenLabs token issuance occurs across an upstream await before lease-expiry writeback (`backend/app/routers/conversation.py:108-116`); cancellation/restart must fence this delayed write as well as browser callbacks.

## Approved control contract

1. Add authenticated, no-store discovery of the account's active application session with safe ID/provider/lifecycle metadata, including the recovery action after 409. Never expose another account's session, credentials or raw upstream payload.
2. Introduce an explicit, idempotent termination operation that serializes with admission on the quota row. It revokes old credentials/admission, records the stop intent and releases only the targeted claim, without waiting on supplier billing APIs. Use a session/generation fence for starts in flight and late replies; a stale terminate request must not stop a newly admitted session.
3. Return application admission state, transport shutdown confirmation and settlement state independently. Account-wide success requires server acknowledgment. Local audio stops immediately on click; network failure shows local stop plus account termination pending rather than pretending the server received it.
4. Qwen: signal the local relay promptly and persist the request for other workers/recovery. Stop must also cancel connection/readiness setup, invalidate unused tickets and prevent delayed capture/socket callbacks from restarting old work. Bound and report shutdown confirmation; do not claim instantaneous remote closure during a partition. Preserve final trusted old-session settlement and incomplete usage provenance.
5. ElevenLabs: immediately run `endSession()` on the owning client; cooperative active clients may observe the persistent stop intent. Account admission can be revoked independently, but unsupported/unacknowledged cross-device supplier closure must be explicit. Do not silently claim that billing ceased or upgrade the plan.
6. A subsequent explicit Start fetches current account/admission state and resolves the current saved provider server-side. Allocate a fresh application ID and provider credentials. Do not automatically start a replacement as a side effect of Stop, migrate an existing call in place, or reuse the old token/ticket.
7. All retries, ownership, concurrent stop/start, old-session reconciliation, refresh, permission/setup cancellation and account-switch races require deterministic real-module/API tests. Existing quota, reconciliation, legacy routes and one-account-one-admission protection remain intact.

## Supplier evidence and unresolved boundary

Official ElevenLabs real-time monitoring documentation: https://elevenlabs.io/docs/eleven-agents/guides/realtime-monitoring (retrieved 2026-11-09 via fetch_content; direct urllib returned HTTP 403).

- The document explicitly identifies monitoring as Enterprise-only.
- Its monitoring WebSocket accepts `{ "command_type": "end_call" }` to terminate a live conversation.
- The current key's subscription/user read endpoints return `missing_permissions`, so no Enterprise entitlement has been verified. Do not assume this remote control is available.
- Standard client-side SDK termination is documented at https://elevenlabs.io/docs/eleven-agents/libraries/react.

Confirmed product boundary: guarantee an acknowledged account/application exit and fresh admission; additionally control Qwen upstream teardown. Keep ElevenLabs compatible but distinguish owning-client disconnect from unconfirmed cross-device physical closure. The user accepted this boundary; strict zero-overlap supplier billing is not promised. See the approved R8 protocol in `design.md` for discovery/targeted termination and a durable pre-bootstrap attempt cancellation fence. No product question remains.

## Local implementation and verification (2026-11-10)

- JWT/no-store `GET /conversation/sessions/active` discovers an owner-scoped safe recovery target. `POST /conversation/sessions/terminate` requires exactly one `session_id` or UUID `start_attempt_id`. Optional UUID attempts on bootstrap remain compatible with legacy callers.
- `ConversationStartAttempt` has owner/attempt composite identity and durable cancellation. Termination serializes with admission, commits revocation before transport/billing work and releases only the matching old lease. Repeated/stale A operations do not release B. A stopped pre-admission attempt cannot issue a later credential.
- Separate `transport_expires_at` / `transport_closed_at` preserve old Qwen accounting while B owns account admission. The persisted-stop observer starts before upstream connection/readiness. Final old-session settlement remains possible; revocation does not fake `ended_at` or supplier usage.
- Frontend recovery, explicit retryable Stop, pending-start UUIDs, generation guards, bounded cooperative active-session checks and isolated ElevenLabs SDK instances cover refresh, 409, delayed credentials/capture/callbacks and offline acknowledgment. Explicit Start resolves the saved provider; no automatic restart/fallback or physical cross-device ElevenLabs closure claim.
- Final code review is OK; the P2 validation-header fix is closed. Red: two header assertions failed; green: those tests plus the focused backend set, **50 passed**. New termination browser: **10 passed**; related browser: **166 passed**; broader selection: **137 before timeout plus remaining 14 sequentially**. Do not sum overlapping runs as unique coverage. Lint/build passed. Original 394 design hashes unchanged, 65 pre-existing dirty design paths untouched, ignored test-results restored, no staged paths.
- Earlier full backend run: 281 passed / 26 failed; baseline HEAD: 273 passed / the same 26 failed. All 26 later passed unchanged after 09:00. A parent cutoff-controlled experiment reproduces only one Favorites case (`visible_before` yesterday fails, today passes); do not generalize it to all 26.
- A separate native full-run failure was `Fatal Python error: Segmentation fault`, in the SQLite/SQLAlchemy generation-job stack. Installed Python **3.9.6**, SQLite **3.54.0**, compile option **THREADSAFE=2**; old `AdminContentAiTest` uses `StaticPool` / `check_same_thread=False` with polling and background work sharing one connection. Existing Python 3.11.15 / 3.12.13 have serialized SQLite but no installed application dependencies; no runtime/dependency installation was attempted.
- Parent process-only mitigation: refuse if SQLite is already imported, load the existing native extension and require `sqlite3_config(3) == 0` (`SQLITE_CONFIG_SERIALIZED`) before importing pytest or application code. Do not call `sqlite3_shutdown`, alter assertions/fixtures or change installed libraries. The implicated module then passed **40 in 0.91s**, followed by the unchanged full suite **310 passed in 42.77s**. Default-mode crash history is retained; this is a safely configured test process, not a product/runtime installation fix.
- Reproducible local artifacts: `/tmp/easyspeak-r8-serialized-sqlite-tests.py`, `/tmp/easyspeak-r8-serialized-state.json`, and `/var/folders/m4/ztyxx6hn5hz2vnwmjzkwfrl80000gn/T/easyspeak-r8-serialized-afm4k3gd/{admin-content-ai.log,backend-full.log}`. The guard/configuration above is the complete mechanism; temporary artifacts are not release inputs.
- SQLite fresh/populated/repeated schema tests and PostgreSQL DDL compilation passed. A cached local PostgreSQL 16 container was attempted for actual execution, but legacy initialization failed at **`ModuleNotFoundError: No module named 'psycopg2'`** before application schema creation. The existing venv omits the declared `psycopg2-binary==2.9.10`. No driver was installed, no image pulled and no production endpoint used; the owned container was removed. Failed setup evidence: `/var/folders/m4/ztyxx6hn5hz2vnwmjzkwfrl80000gn/T/easyspeak-r8-postgresql-mz2wmtob/{seed.log,result.json}`. Do not call this a successful PostgreSQL migration or an application migration failure. Actual populated/repeated PostgreSQL execution is mandatory before activation, using an approved isolated test/release environment with the declared dependencies.

## Release execution and continuing constraints

The user separately approved exact R1/R2 groups and PostgreSQL-gated 0.6.0 publication before staging. The release image's declared driver ran two migration passes on both a restored 19-table production clone and a fresh database, preserving all old row values/counts. Durable cancellation, late-A isolation and concurrent 200/409 admission passed; owned databases/containers were removed. This successful execution supersedes the missing PostgreSQL gate above without erasing its initial failed local setup.

Public HTTPS API and actual deployed Chrome UI verified owner discovery, targeted/idempotent Stop, cancel-before-bootstrap, stale A preserving B, no-store failures, acknowledgment enabling explicit Start, and refresh without a stale target. Tests used isolated identities and unclaimed Qwen app tickets, zero microphone/WebSocket/paid calls; real-user sessions and current provider selection were untouched. Auth recovery checks also passed without real SMS. Original 394 design hashes remain unchanged.

New paid tests, supplier upgrades, provider changes or forced real-user termination are not authorized by publication approval. Continue preserving secrets/assets and retaining separate supplier-cost, physical-device and multi-worker gates. Cross-device ElevenLabs physical shutdown and zero billing overlap remain unconfirmed.
