# Fish Audio realtime provider — technical design

Status: offline implementation in progress. The discovered Fish Agent was
updated and published as version 4 with a 600-second cap under a separate
explicit user approval; no conversation session was created during that lookup
or configuration work.

## 1. Architecture and boundaries

Use Fish's hosted private-Agent transport rather than adding another audio
relay:

```text
Browser Conversation page
  -> EasySpeak POST /conversation/sessions (JWT)
     -> existing quota/admission lease
     -> Fish POST /v1/agent/sessions (server-only API key)
  <- app session UUID + opaque short-lived Fish session token
  -> @fishaudio/agent-client -> Fish/LiveKit WebRTC

EasySpeak lifecycle worker
  -> Fish GET session: observe pending/active/completed/failed
  -> Fish POST session/end: admitted deadline or explicit account Stop
  -> settle provider-reported duration once
  -> snapshot finalized English user/assistant messages

Read-only history UI
  -> EasySpeak owner-only history list/detail/delete APIs
  -> local transcript snapshot only; no resume and no provider credentials
```

Fish owns microphone capture, WebRTC, playback, full-duplex turn rhythm and
interruption. EasySpeak continues to own admission, the app session ID, tutor
instructions, per-user deadline, remote termination, quota, local text history
and provider selection. Do not copy Qwen's PCM capture/playback or WebSocket
relay into this path.

The provider identifier is `fish_audio`; the bootstrap connection discriminator
is `fish_audio_webrtc`. Existing ElevenLabs/Qwen rows and adapters remain
unchanged. There is no automatic provider fallback or in-call switching.

## 2. Configuration and readiness

Add backend-only settings:

```dotenv
FISH_AGENT_ID=1b3480ded54d471f995371ae199a2390
FISH_AGENT_API_BASE=https://api.fish.audio
FISH_AGENT_ENGINE=live3
```

Reuse `FISH_API_KEY` for Agents REST calls and `FISH_PROXY` for the backend HTTP
client. `FISH_TTS_URL`, sentence models and existing TTS behavior stay separate.
Only `live3` and English are ready for this release; other engine/language values
fail closed rather than silently entering cascade mode.

`provider_config()` adds:

```json
"fish_audio": {
  "ready": true,
  "model": "live3",
  "region": null
}
```

Readiness requires a nonempty `FISH_API_KEY`, `FISH_AGENT_ID`, the exact allowed
engine and a fixed HTTPS API base. It is a local-completeness check only. Admin
GET/PUT types and `ConversationSettingsPanel` enumerate all three providers and
display Fish Audio correctly. Saving never creates a Fish session.

Create a small `backend/app/utils/fish_audio.py` REST boundary for bounded
create/get/end calls, proxy handling, timeouts, payload validation and safe error
classification. Do not log response bodies, participant tokens, prompts or
exception strings that could include upstream content.

## 3. Bootstrap contract and admission

Extend `POST /api/v1/conversation/sessions` compatibly:

```typescript
type FishSessionBootstrap = {
  version: 1
  session_id: string             // EasySpeak UUID, used by all app controls
  provider: 'fish_audio'
  balance_seconds: number
  session_limit_seconds: number
  connection: {
    type: 'fish_audio_webrtc'
    session_token: {
      session_id: string         // Fish ID inside the opaque SDK credential
      expires_at: string
      max_duration_seconds: number
      transport: 'livekit'
      livekit_url: string
      token: string
    }
  }
}
```

The token object is passed unchanged to `AgentSession.start({ sessionToken })`.
It is short-lived and single-use, but still belongs only in the no-store
bootstrap response and in-memory adapter state, never local storage or logs.

Bootstrap sequence:

1. Resolve and validate the global provider. Run the existing start rate limit,
   minimum-balance check, durable `start_attempt_id` fence and atomic admission
   before any Fish request. Pin `provider=fish_audio`, `provider_model=live3`,
   `provider_region=null` and `session_limit_seconds=min(600, balance)`.
2. Before admitting after an expired claim, reconcile any old Fish session. If
   its upstream state is active or cannot be determined, fail closed rather
   than create a second billable Fish conversation. A completed/failed old
   session is settled and cannot hold the new admission.
3. Call Fish `POST /v1/agent/sessions` with:

```json
{
  "agent_id": "<server configured ID>",
  "end_user_id": "easyspeak:<sha256(openid) prefix>",
  "record_audio": false,
  "metadata": { "easyspeak_session_id": "<app UUID>" },
  "overrides": {
    "language": "en",
    "system_prompt": "<server-owned English tutor instructions>",
    "first_message_prompt": "<server-owned short English opener instruction>"
  }
}
```

   The prompt keeps short turns, allows learner pauses, responds meaningfully to
   short answers, gently corrects after the learner finishes and normally ends
   with one specific follow-up question. It does not request Chinese, phoneme
   scores or fabricated learning mastery.
4. Validate response types, nonempty Fish session/token IDs, `transport=livekit`,
   HTTPS/WSS field shapes and expiry/duration values without logging the token.
   Store Fish `session_id` only in `provider_session_id`, not the legacy
   ElevenLabs `conversation_id`. Store the join deadline in
   `transport_expires_at`; leave the billable `started_at`/`deadline_at` unset
   until Fish reports an active call.
5. Extend only the application admission lease for setup plus the admitted
   limit. Under the quota lock, recheck the exact live claim after the upstream
   await. If Stop/cancellation won, do not return or start the credential;
   remotely end the newly created Fish session and reconcile it.
6. On malformed/error responses, release only the owned setup claim. If a Fish
   session was created, best-effort remote cleanup and later provider
   reconciliation are mandatory; do not pretend an unknown upstream call cost
   zero.

The published Agent v4 has Live 3, English, interruption, no recording and a
600-second maximum. The per-session API does not support a duration override;
EasySpeak's smaller balance deadline remains a separate server responsibility.

## 4. Browser adapter

Pin `@fishaudio/agent-client@1.0.0`. Add `fishAudioConversation.ts` behind the
existing `useConversation` provider seam and lazy-load it only for a Fish
bootstrap. Do not add Fish's React provider around the shared page.

Normalize SDK behavior into existing callbacks:

| Fish SDK | EasySpeak behavior |
| --- | --- |
| `AgentSession.start` | Create microphone/WebRTC session for the current generation |
| `statusChange` | connecting/connected/reconnecting/ended state and cleanup |
| `modeChange` | listening/thinking/speaking, including `isSpeaking` |
| `userTranscript` | Upsert the full replaceable user segment by `segmentId` |
| `agentResponseDelta` | Upsert agent segment text synchronized to audible playback |
| `agentResponse` | Finalize existing segment; do not append a duplicate |
| `message` | Not additionally consumed when segment events already cover both roles |
| `disconnect` | Common ended handling and server termination/settlement |
| `error` | Safe fixed-code diagnostics and actionable common error state |
| `setMicMuted` | Existing mute button |
| `end` | Immediate local invalidation and graceful SDK teardown |

Use a generation/epoch guard before and after dynamic import, session creation,
permission and reconnect awaits. Late sessions from an old generation are ended
without invoking current callbacks. `endSession` invalidates callbacks before
calling SDK `end()` and clears local refs/state. Preserve the existing account
Stop request independently of local SDK closure.

Fish does not replay events during reconnect. Add an optional transcript
snapshot callback to the adapter contract. On return to `connected` after
`reconnecting`, call `getTranscript()` and replace the current Fish transcript
with the ordered segment snapshot. ElevenLabs/Qwen keep their existing update
paths. The UI may show a reconnecting state but never claims lossless events.

Call `startAudio()` when required by browser autoplay policy and retain an
actionable retry. Test the actual click -> bootstrap -> dynamic import -> SDK
start sequence on iOS Safari and Android Chrome. Microphone denial maps to the
existing permission UI. No audio, participant token or Fish URL is persisted in
browser storage.

Add fixed Fish browser diagnostic codes through the existing allowlist. Reports
may contain stage, SDK status and sanitized same-origin frames, never raw error
messages, transcripts, LiveKit URL, participant token or API key.

## 5. Remote termination and server deadline

### Explicit account Stop

Keep the existing database revocation ordering:

1. Local adapter silences/releases the current browser immediately.
2. `terminate_session` durably revokes the targeted app session, invalidates an
   unused credential and releases only its own admission lease.
3. For `fish_audio`, backend calls
   `POST /v1/agent/sessions/{provider_session_id}/end` using the stored pin.
   A 204 or provider history proving `completed` sets `transport_closed_at`.
   Network/unknown states remain `unconfirmed`; do not copy ElevenLabs'
   unconditional-unconfirmed behavior to Fish.
4. Settlement runs independently and idempotently. A delayed callback from an
   old SDK cannot terminate or mutate a newer app session.

The next Start reconciles any old Fish transport before admission, even if its
application lease was already released. This prevents an unconfirmed old Fish
call from overlapping a new one. No fallback to another provider occurs.

### Active observation and cutoff

Add a bounded Fish lifecycle worker alongside, not inside, Qwen's relay loop.
It uses independent database sessions and is safe if multiple workers observe
the same row:

- Every few seconds, inspect unended Fish rows with provider IDs. Read-only
  duplicate observations are harmless; mutations use conditional updates or
  the existing quota lock. Remote-end duplicates are idempotent, and settlement
  remains ledger-idempotent.
- For `pending`, honor Fish's join expiry. Query history after expiry; a
  provider `failed`/unjoined session settles at zero. Unknown states remain
  retryable rather than becoming free.
- On the first provider `active` observation, persist its `started_at` and set
  `deadline_at = started_at + session_limit_seconds`. If the provider omits a
  usable start time, use the first server observation conservatively and mark
  that fact in provider metadata, not as verified invoice time.
- At the deadline, persist stop/revocation and call Fish remote end. The
  provider's 600-second cap is the final backstop. Polling/network delay is
  measured and settled from actual provider duration, never hidden by clamping
  the invoice to the user's grant.
- Stop/expiry/recovery paths all close or reconcile the same pinned Fish ID.
  Worker shutdown does not mark live upstream sessions completed without
  evidence.

The browser countdown remains useful UX and local stop behavior. It is not the
trusted cutoff. Starting the server deadline from observed provider activation
avoids charging microphone-permission/setup time against conversation duration.

## 6. Settlement and reconciliation

Extend provider-aware end handling with a Fish branch:

- `GET /v1/agent/sessions/{provider_session_id}` is the authority for
  `status`, `started_at`, `ended_at` and `duration_seconds`.
- `completed` plus a valid nonnegative duration settles with
  `duration_source=provider_reported`, `verified=true`, and
  `server_duration_seconds=duration_seconds`. Debit the actual provider duration
  once under the quota lock, including any small cutoff overrun; balance clamps
  and excess notes follow existing ledger behavior.
- `failed` with proof that no conversation occurred settles at zero. `pending`
  or `active` remains unsettled. Provider/API uncertainty remains pending and
  retryable; client duration never becomes verified Fish usage.
- Store only duration/status provenance in `provider_usage`. Fish token/fiat
  completeness is unknown unless separately supplied, so missing cost is not
  represented as zero and ElevenLabs credits fields are not reused.
- Repeated end calls return the same settled result. Concurrent worker/client
  calls settle only the difference from `accounted_seconds`, exactly once.

Update `session_result` so Fish `provider_reported` is verified just like the
existing provider-authoritative paths. Extend the reconciliation script with a
Fish branch that queries stored Fish IDs; keep ElevenLabs filtering and Qwen
recovery disjoint. No Fish ID is sent to ElevenLabs or Qwen APIs.

## 7. Local English transcript persistence

Use provider history as the complete post-session source instead of accepting
browser transcript uploads. This avoids trusting clients and naturally repairs
events missed during reconnect/page exit.

Add nullable additive columns to `conversation_sessions`:

```text
transcript_status       VARCHAR(16)   -- pending | ready | failed | deleted
transcript_json         TEXT          -- one normalized whole-session snapshot
transcript_synced_at    TIMESTAMP
transcript_deleted_at   TIMESTAMP
```

New Fish rows start as `pending`; existing ElevenLabs/Qwen rows remain null and
never appear in Fish history. Update `ensure_conversation_schema` for fresh,
populated and repeated SQLite/PostgreSQL startup, plus an appropriate
owner/provider/history index. No separate message table is needed because there
is no message-level editing or search in this release.

When Fish session detail is available, replace the entire snapshot atomically:

```json
{
  "version": 1,
  "messages": [
    {
      "sequence": 0,
      "turn_id": 1,
      "role": "user",
      "text": "Hello.",
      "created_at": "..."
    },
    {
      "sequence": 1,
      "turn_id": 1,
      "role": "agent",
      "text": "Hi! How are you today?",
      "created_at": "..."
    }
  ]
}
```

Filter to `items[].type=message` and roles `user|assistant`; map `assistant` to
UI role `agent`. Preserve provider order and text. Exclude system prompts, tool
calls/results, provider errors, recordings, credentials and analysis. Whole
snapshot replacement makes repeated sync idempotent without inventing message
IDs. Fish history does not provide a reliable per-message interruption marker,
so none is fabricated; the saved agent text already reflects the provider's
final transcript.

Set `ready` after a validated snapshot, including an empty actual conversation.
Malformed/temporarily unavailable data sets/retains a retryable state without
destroying a prior good snapshot. `deleted` is a tombstone: later settlement,
workers and reconciliation must never reimport deleted text.

This feature intentionally stores transcripts in the database. The logging ban
remains: transcript content must not appear in application logs or exception
diagnostics.

## 8. Owner-only history APIs and read-only UI

Add JWT-authenticated, no-store routes under the existing conversation API:

```text
GET    /api/v1/conversation/history?page=1&size=20
GET    /api/v1/conversation/history/{session_id}
DELETE /api/v1/conversation/history/{session_id}
```

- List only the authenticated owner's Fish sessions that actually joined and
  are not deleted, newest first. Return app session ID, provider, start/end,
  duration, transcript state, message count and a short plain-text preview.
  Pending synchronization is represented honestly; no AI summary is generated.
- Detail returns the ordered normalized English messages and session facts.
  Foreign, unknown and deleted IDs receive the same 404 response.
- Delete is allowed only for an owned, ended Fish session. In one transaction,
  clear `transcript_json`, set `transcript_status=deleted` and
  `transcript_deleted_at`. Do not alter quota transactions, provider duration or
  settlement. Do not claim to delete Fish's cloud transcript.
- Responses never include `provider_session_id`, LiveKit URL, participant token
  or a resume credential. `POST .../end` remains the only settlement path;
  history routes cannot resume or modify the old call.

Add `/conversation/history` and `/conversation/history/:sessionId` behind
`__CONVERSATION_ENABLED__`, with an entry from the conversation page:

- List rows show Shanghai-local session time, Fish Audio, duration, preview and
  synchronization state. Use pagination, loading/empty/error/retry states.
- Detail shows the ordered user/agent English messages and session metadata.
  There is no resume, restore-context, edit or export control.
- Delete requires clear confirmation and explains that only EasySpeak's local
  review text is removed. Remove the row after success and make detail's deleted
  state navigable back to the list.
- Reuse existing page headers, responsive shell, semantic buttons and compact
  repeated rows. Validate 360/390/768/1024/1440/1920 layouts and long-message
  wrapping. Do not change the current conversation layout.

## 9. Compatibility, security and operations

- Existing ElevenLabs token/end routes and Qwen relay contracts are untouched.
  Provider checks become explicit so a new provider cannot accidentally enter
  Qwen finalization or ElevenLabs reconciliation.
- The additive migration runs before new Fish bootstrap code. Rollback keeps the
  columns and history tombstones; it never downgrades or drops user data.
- `Cache-Control: no-store` applies to bootstrap/control/history responses.
  Existing service-worker `NetworkOnly` already covers `/api/v1/conversation/`.
- API keys, tutor prompt, Fish Agent ID configuration and provider history stay
  server-side. Pseudonymous user identity is used upstream. Transcript text is
  returned only through owner-authenticated local history routes.
- Fish recording remains false. Disabling audio does not disable Fish transcript
  storage; local deletion does not promise provider-side deletion.
- Agent APIs are Public Beta. Treat reconnect gaps, SDK/API changes and actual
  mobile network behavior as release risks. No production SLA is inferred.
- Existing Fish TTS proxy success does not prove browser access to the returned
  LiveKit edge. Mainland desktop/mobile connectivity is a hard live gate.
- No pronunciation score, learning mastery, review schedule or achievement is
  inferred from transcript text.

## 10. Rollout and rollback

1. Land additive schema/backend support and frontend while the current global
   provider remains unchanged. Configure the known Agent ID and engine through
   the server environment; do not expose them as browser build variables.
2. Run offline regressions and fresh/populated/repeated PostgreSQL migration
   rehearsal. Deploy with a MINOR version bump and changelog under a separate
   deployment approval.
3. Perform no-audio checks for admin readiness, bootstrap validation, remote
   cleanup and owner-only history without activating Fish globally.
4. With separate paid-test approval, use an isolated test account and a bounded
   session to validate real English turns, learner pauses, barge-in, mute,
   reconnect, mobile playback, remote Stop, cutoff, provider duration,
   transcript synchronization and local delete/tombstone.
5. Enable Fish only through the existing admin selector after acceptance.
   Rollback selects the previous provider for new calls. Existing Fish calls
   remain pinned and are remotely drained; do not roll back binaries until they
   are closed and reconciled.

If browsers cannot reach Fish/LiveKit reliably from target networks, keep Fish
disabled. A backend WebRTC relay, alternate edge or self-hosted LiveKit is not
silently introduced; it would require a new design decision.
