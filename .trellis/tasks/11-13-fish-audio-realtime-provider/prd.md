# Fish Audio realtime conversation provider

## Goal

Add Fish Audio as EasySpeak's third AI conversation provider alongside
ElevenLabs and Qwen. Reuse the current English speaking-practice page, quota,
administrator selection and lifecycle while adding user-owned English
transcript history for Fish conversations.

The Fish experience uses Live 3 full duplex, live transcripts, mute,
interruption, explicit account-wide termination and fresh restart. Long-lived
credentials never reach the browser. History is read-only and cannot restore an
old conversation.

Offline implementation is now in progress under the approved task. Deployment,
provider activation and paid live-audio tests still require separate approvals.

## Background and confirmed decisions

### Existing application

- `backend/app/utils/conversation_provider.py` resolves a database-owned global
  provider and safe readiness. New calls resolve the selection; active calls
  retain their provider/model/region snapshot.
- `backend/app/routers/conversation.py` and
  `backend/app/utils/conversation_sessions.py` provide provider-discriminated
  bootstrap, quota admission, a per-user lease, durable start-attempt
  cancellation, owner-only discovery/targeted termination and settlement.
- `web/src/lib/conversation.ts` is the stable frontend adapter seam.
  `web/src/pages/Conversation.tsx` owns common transcript, timer, cancellation
  and settlement behavior; no redesign is needed.
- `web/src/components/ConversationSettingsPanel.tsx` and the admin routes
  currently enumerate ElevenLabs/Qwen. Fish selection must remain independent
  of text/image settings.
- The project already has backend `FISH_API_KEY` and `FISH_PROXY` for Fish TTS.
  Fish documents the same standard API key for Agents. Existing TTS behavior
  remains separate.

### Fish Agent and official contract

- A user-authorized read-only API lookup on 2026-11-13 found one Agent:
  `1b3480ded54d471f995371ae199a2390` (`英语口语陪练老师`). Its existing voice
  is retained.
- The Agent uses `engine=live3`, `speaking_language=en`,
  `interruptible=true` and `record_audio=false`. With explicit user approval,
  its maximum duration was changed from 1200 to 600 seconds and republished as
  version 4; config read-back confirmed 600. No conversation session or paid
  audio call was created during lookup/configuration.
- Fish Agents is in public beta. Private sessions are created by backend
  `POST /v1/agent/sessions`; the browser SDK receives only an opaque,
  short-lived session token and connects through WebRTC (currently LiveKit).
- Fish supports backend remote session end and session history with status and
  `duration_seconds`. Completed sessions are billable; failed sessions are not
  billed according to the official contract. Session duration cannot be
  overridden per session, so EasySpeak must enforce smaller balance deadlines.
- Fish SDK reconnects do not replay events. `getTranscript()` is required to
  reconcile missed segments. Fish history supplies finalized messages but no
  reliable per-message interruption marker.
- Official source details and read-only evidence are in
  `research/fish-audio-contract.md` and `research/existing-fish-agent.md`.

### Product choices

- English-only Live 3 full duplex. Chinese explanations, mixed-language
  tutoring and cascade mode are excluded.
- Do not record audio. Set `record_audio=false` on every Fish session; Fish and
  EasySpeak may still store transcript text.
- Save finalized **English user/agent transcript text**, not Chinese
  translations. Do not invoke a translation or summary model.
- Cover Fish history only. ElevenLabs/Qwen transcript ingestion and historical
  backfill are excluded, while responses retain a provider label.
- Provide history list and detail pages for review. They cannot resume,
  reconnect or restore old context; a fresh Start creates a new session.
- Keep history until the user deletes it or account cleanup removes it. Allow
  single-record deletion. Deletion removes only EasySpeak's local review text,
  leaves quota/provider settlement unchanged and does not claim Fish cloud
  deletion. A tombstone prevents later re-synchronization.

## Requirements

- **R1 — Provider selection:** add `fish_audio` to the authenticated admin
  selection and safe readiness response. Keep the current provider until an
  administrator explicitly selects Fish. No runtime cross-provider fallback.
- **R2 — Private bootstrap:** admit quota before creating a Fish session, then
  create a private Agent session server-side and return a no-store
  `fish_audio_webrtc` connection variant. Pin the app session ID, Fish session
  ID and Live 3 engine. Validate upstream payloads without logging credentials.
- **R3 — Conversation adapter:** use `@fishaudio/agent-client@1.0.0` for live
  audio, partial/final transcripts, speaking/listening states, mute,
  interruption, reconnect, stop and errors. Preserve existing providers and
  isolate stale callbacks by session generation. Reconcile reconnect snapshots.
- **R4 — Tutor behavior:** retain the current short-turn English tutor and
  follow-up-question behavior on Live 3. Use server-owned prompt/language
  overrides and the existing Fish voice. The published 600-second Agent cap is
  a final backstop, not a replacement for per-user balance enforcement.
- **R5 — Quota and settlement:** retain `min(600, balance_seconds)`. Observe
  provider activation for the server deadline and settle valid Fish
  `duration_seconds` idempotently as provider-reported practice time.
  Failed/unjoined sessions consume zero. Unknown provider evidence remains
  pending/unverified, never confirmed zero. Actual cutoff overrun is not hidden.
- **R6 — Termination and recovery:** local stop releases browser resources
  immediately; backend termination remotely ends the pinned Fish session and
  releases only its own admission lease. Late credentials after cancellation
  are remotely discarded. A new Start must not overlap an old Fish upstream
  whose state is active or unknown.
- **R7 — Privacy and security:** use pseudonymous upstream user identity,
  disable recording, keep prompts/keys backend-only, retain no-store routes,
  and never log audio, transcript text, session tokens or upstream bodies.
- **R8 — Rollout and quality:** preserve the existing provider for rollback,
  validate desktop/mobile browser connectivity and actual audio before enabling
  Fish, and distinguish mocked tests from paid acoustic/device acceptance.
- **R9 — User-owned transcript history:** persist normalized English
  user/assistant messages against the EasySpeak owner and app session. Filter
  out prompts, tools, errors and recordings. Whole-snapshot synchronization is
  idempotent across settlement, retries and reconciliation. Do not fabricate
  interruption markers. Deleted tombstones prevent reimport.
- **R10 — Read-only review and deletion:** add a paginated history list with
  session time, Fish provider, duration, preview and sync state; detail shows
  ordered English messages. Provide confirmed single-record local deletion.
  APIs enforce owner-only access and expose no old provider credential or resume
  action.

## Acceptance criteria

- [ ] **R1:** admin can select only a locally configured Fish provider; invalid
  selection preserves the old setting and makes no paid call. Text/image config
  is untouched.
- [ ] **R2/R7:** Fish bootstrap admits quota first, sends `record_audio=false`
  and English tutor overrides, returns no long-lived key, is never cached, and
  pins provider/engine independently of later global changes.
- [ ] **R3:** adapter tests cover connect, microphone/autoplay failure,
  transcripts without duplicate finals, speaking, mute, disconnect,
  reconnection snapshot repair, cancellation, page exit and fresh restart.
- [ ] **R4:** live acceptance uses the approved Live 3 English Agent and retains
  short answers, learner pauses and interruption behavior; no cascade or Chinese
  fallback is silently selected.
- [ ] **R5:** provider pending/active/failed/completed states settle correctly;
  low-balance deadline triggers backend remote end, actual Fish duration and the
  ledger agree, and duplicate/concurrent settlement debits once.
- [ ] **R6:** Stop during bootstrap/playback targets the exact upstream session;
  another user cannot control it. Old callbacks cannot mutate a new session,
  and a new Start cannot overlap an active/unknown old Fish call.
- [ ] **R7:** automated checks find no API key, participant token, LiveKit URL,
  prompt, audio or transcript in logs/diagnostics/unauthorized responses.
- [ ] **R8:** existing ElevenLabs/Qwen tests and reconciliation remain green;
  fresh/populated/repeated SQLite and PostgreSQL migrations pass. Production
  activation additionally requires real English turns, learner pauses, speaker
  interruption, mobile autoplay, reconnect, remote Stop, duration and mainland
  network acceptance under separate approval.
- [ ] **R9:** after leaving/reload, the owner can retrieve only their saved Fish
  English text. Duplicate sync is idempotent, reconnect gaps can be repaired
  from provider history, and no audio recording is configured.
- [ ] **R10:** list/detail works at supported responsive widths, has
  loading/empty/error states and no resume/restore action. Foreign/deleted IDs
  are inaccessible. Deletion survives later workers/reconciliation and leaves
  quota history unchanged.

## Out of scope

- Chinese explanations, mixed-language tutoring, cascade mode and Chinese
  translation/AI summaries.
- ElevenLabs/Qwen transcript ingestion or backfill, per-user provider selection,
  automatic failover, in-call switching and a fourth provider.
- Conversation resume/context restoration, audio playback/recording downloads,
  transcript editing/export and Fish cloud deletion.
- Pronunciation/phoneme scoring, learning mastery/review schedules or
  achievements inferred from conversation text.
- Custom LLM integration, Fish telephony, native mobile SDKs, backend WebRTC
  relay, alternate LiveKit edge and self-hosted LiveKit.
- Production deployment, paid tests or global provider activation without
  separate approval.
