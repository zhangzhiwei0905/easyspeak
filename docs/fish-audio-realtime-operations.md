# Fish Audio realtime conversation operations

## Release status and provider boundary

Fish Audio is EasySpeak's third realtime provider, alongside ElevenLabs and
Qwen. The database setting `conversation.provider` changes **new calls only**.
Existing calls retain their stored provider, model and upstream session ID.
There is no automatic provider fallback or in-call provider switch.

Version **0.15.0** was initially deployed on 2026-11-13 with Qwen selected. The
administrator subsequently selected Fish. Version **0.15.1** repaired live
transcript synchronization while preserving that Fish selection. Release
evidence and rollback identities are recorded in
`docs/deployments/2026-11-13-fish-audio-realtime-provider.md` and
`docs/deployments/2026-11-13-fish-transcript-history-sync.md`. Further provider
changes and paid acceptance remain separate operations decisions.

Fish uses `@fishaudio/agent-client@1.0.0` and Live 3 full-duplex WebRTC. It does
not reuse Qwen's PCM relay. The Agent is configured for English, interruption,
no audio recording and a 600-second final cap. EasySpeak still enforces the
smaller per-user balance deadline because Fish does not accept a per-session
duration override.

## Backend configuration

Set these only in the backend environment, never as browser `VITE_*` values:

| Setting | Required value / meaning |
| --- | --- |
| `FISH_API_KEY` | Existing backend Fish key; also remains independent from Fish TTS behavior |
| `FISH_AGENT_ID` | Approved private Fish Agent ID |
| `FISH_AGENT_API_BASE` | `https://api.fish.audio` |
| `FISH_AGENT_ENGINE` | Exactly `live3` |
| `FISH_PROXY` | Optional existing backend HTTP proxy; it does not proxy browser WebRTC |

Readiness is only a local configuration-completeness check. Saving the admin
selection does not call Fish or validate credentials, cost, browser network
reachability or audio quality. Invalid engine/API-base configuration fails
closed and does not replace the saved provider.

## Bootstrap, termination and accounting

`POST /api/v1/conversation/sessions` performs the existing quota/start-attempt
admission before creating a private Fish Agent session. The server sends a
pseudonymous user identity, `record_audio=false`, `tool_events=false`, English
tutor overrides and app-session metadata. The browser receives only the opaque,
short-lived session token in a no-store `fish_audio_webrtc` bootstrap. The Fish
API key and tutor prompt never enter browser configuration or persistent
storage.

The application session UUID is not the Fish session ID. Store the latter only
in `provider_session_id`; all account controls use the app UUID. A late create
response rechecks admission and remotely discards its exact Fish session if
Stop already won. A new Start reconciles unresolved old Fish sessions instead
of allowing an active/unknown overlap.

Stop releases browser media immediately and durably revokes the app session.
The backend then calls Fish's remote end endpoint. Only a successful end or
completed provider history confirms transport closure. Network uncertainty
remains `unconfirmed`; it is never presented as confirmed zero usage.

The lifecycle worker observes provider pending/active/completed/failed states.
It starts the balance deadline from observed activation, remotely ends due
sessions and settles actual `duration_seconds` once under the quota lock.
Completed duration is `provider_reported` and verified practice time. Failed,
unjoined sessions settle at zero; pending/active/unknown states remain
retryable. Actual cutoff overrun is retained in the session and ledger notes,
not hidden by clamping provider evidence to the grant.

## Transcript review and deletion

Fish English user/assistant messages are synchronized from provider history
after the call. Prompts, tools, errors, analysis and recordings are excluded.
Whole-snapshot replacement is idempotent and can repair reconnect gaps.
Transcript failure does not block valid duration settlement; a prior good
snapshot is retained and the worker retries pending/failed synchronization.
Message text is read from the history API's `items[].content` field. A completed
positive-duration response with no items is treated as delayed history, not an
empty ready conversation; the worker keeps it pending and retries. The retry
scan also includes legacy empty-ready positive-duration rows so the initial
v0.15.0 empty snapshots can be repaired without another quota deduction.

Owner-only no-store APIs:

```text
GET    /api/v1/conversation/history?page=1&size=20
GET    /api/v1/conversation/history/{app_session_id}
DELETE /api/v1/conversation/history/{app_session_id}
```

The list/detail UI is read-only: no resume, restore, edit, export or old join
credential. Foreign/unknown/deleted IDs return the same 404. Delete clears only
EasySpeak's local review text and writes a tombstone. It does not alter quota
settlement and does not claim to delete Fish cloud history. Later settlement,
workers and reconciliation must not reimport a tombstoned transcript.

No audio recording is configured, but Fish may retain transcript text. Never
log API keys, participant tokens, LiveKit URLs, prompt text, upstream bodies,
audio or transcript content. Browser diagnostics use fixed allowlisted codes.

## Schema and deployment shape

Startup adds `transcript_status`, `transcript_json`, `transcript_synced_at` and
`transcript_deleted_at` to `conversation_sessions`, plus the owner/history
index. Existing ElevenLabs/Qwen transcript fields remain null. Migration is
additive and repeatable; rollback retains the columns and tombstones.

This is a full backend + frontend release. The old three-file
`deploy/release_conversation.py` patch scope is insufficient. Do not deploy
only the router, only the browser adapter, or a frontend that assumes an older
backend already returns Fish readiness. During a rolling deploy, missing Fish
readiness renders as unconfigured rather than crashing the admin page.

Before activation, run the required backend/frontend/deploy regressions and
fresh/populated/repeated PostgreSQL migration plus concurrent settlement
rehearsal. Keep the previous provider selected during deployment. Inspect
`dist/sw.js`: `/api/v1/conversation/` must remain NetworkOnly/no-store before
the general API cache rule.

## Separately approved live gates

Use an isolated account and a bounded paid session to verify:

1. Real English turns, short answers, learner pauses, short tutor turns and a
   relevant follow-up question; actual speaker interruption and continuation.
2. Desktop plus physical iOS Safari and Android Chrome on target mainland
   networks: microphone permission, autoplay, playback, mute, reconnect,
   background/foreground behavior and the returned LiveKit edge.
3. Stop during create and playback, cross-device remote Stop, fresh restart,
   no old-callback mutation and no overlapping active/unknown upstream call.
4. A low-balance account's server cutoff, provider duration, actual overrun,
   one-time ledger deduction and reconciliation after uncertain responses.
5. Finalized English history after leaving/reload, reconnect gap repair,
   pagination, responsive detail, local delete/tombstone and no resume path.

Backend TTS proxy success is not evidence for browser WebRTC connectivity.
Mocked SDK tests are not evidence of acoustic quality, device behavior or
provider billing. If any connectivity or acoustic gate fails, leave Fish
disabled; do not silently select another provider or add an unplanned relay.

## Rollback

Select the previous provider through the authenticated admin configuration for
new calls. Drain and reconcile existing Fish calls before reverting runtime
support. Keep the additive schema, local history/tombstones and ledger rows;
never reset usage or drop user data to simulate a clean rollback.
