# Fish Audio Agents contract research

Verified against official documentation on 2026-11-13. No provider session,
paid call, credential or production configuration was used.

A later user-authorized read-only API lookup used the existing backend Fish key
without printing it. It found one Agent and inspected only non-secret config
fields; no session was created. See `existing-fish-agent.md`.

## Sources

- Overview and beta status: https://docs.fish.audio/agents/overview
- Private session creation/overrides: https://docs.fish.audio/agents/deploy/authenticated-sessions
- Browser transport/events/lifecycle: https://docs.fish.audio/agents/deploy/web-sdk
- Live 3 vs cascade and language constraints: https://docs.fish.audio/agents/concepts#cascade-vs-full-duplex
- Voice/engine configuration: https://docs.fish.audio/agents/build/voice-language#live-3-full-duplex
- Remote history/status/duration/recording: https://docs.fish.audio/agents/monitor/conversation-history
- Configuration and turn behavior: https://docs.fish.audio/agents/build/configuration

## Integration facts

- Backend `POST /v1/agent/sessions` accepts `agent_id`, pseudonymous
  `end_user_id`, `metadata`, `record_audio`, `overrides` and dynamic variables.
  Private session responses include Fish `session_id`, join deadline,
  `max_duration_seconds`, transport, LiveKit URL and participant token.
- The response is opaque and single-use. The browser passes it unchanged to
  `AgentSession.start({ sessionToken })`. EasySpeak must not expose its standard
  Fish API key or use a public Agent for authenticated practice.
- `AgentSession.start()` currently uses LiveKit/WebRTC. Events include
  `statusChange`, `modeChange`, `userTranscript`, `agentResponseDelta`,
  `agentResponse`, `message`, `error` and `disconnect`. Controls include
  `setMicMuted`, `interrupt`, `startAudio` and `end`.
- User interim transcripts replace the whole segment. Agent text is paced to
  audible playback and interrupted segments finalize with spoken words only.
  Segment IDs fit EasySpeak's existing upsert-by-role/item-ID UI.
- Reconnecting reuses the same session, but events during reconnection are
  dropped. `getTranscript()` is the reconciliation mechanism. The UI must not
  describe reconnection as lossless.
- Live 3 listens while speaking and manages acknowledgements, interruptions
  and turn rhythm. It speaks English only and answers in English even if the
  caller switches language. Cascade mode supports 52 languages but is a
  turn-taking pipeline, not the same full-duplex behavior.
- Per-session overrides support `system_prompt`, `first_message`,
  `first_message_prompt`, `voice_id`, `language`, ASR model and LLM fallback.
  Session duration is **not** a supported per-session override; it comes from
  Agent configuration (60–3600 seconds).
- Backend `POST /v1/agent/sessions/{session_id}/end` returns 204 after ending a
  live session. Backend `GET /v1/agent/sessions/{session_id}` returns session
  facts and, for a completed call, `duration_seconds`. Failed sessions are not
  billed; completed sessions are billed even if the runtime ended the call.
- Recording is provider-default-on and can be disabled per session. Transcript
  storage still occurs. Disabling recording is not a claim of zero retention.
- Official Agents Quickstart gives only a rough $5/about-70-minutes trial
  example, including token-billed LLM usage. It is not a fixed production
  quote. Cost acceptance needs the selected engine/model and actual session
  records.

## EasySpeak technical consequences

- No PCM capture, audio playback scheduler or backend audio relay should be
  copied from Qwen. Fish's SDK owns those responsibilities.
- The existing provider-aware app session/admission layer remains necessary;
  a Fish participant token is not EasySpeak's app session ID.
- Backend remote termination can provide stronger cross-device closure than
  the existing ElevenLabs path, but only a successful upstream end/history
  response may set `transport_state=closed`.
- The server must enforce the admitted balance deadline because Fish does not
  accept a per-session `max_duration_seconds`. Frontend countdown remains a UX
  and local-stop mechanism, not the sole cutoff.
- Fish duration can become `duration_source=provider_reported`; network errors
  must leave settlement retryable/pending. Client duration is never promoted to
  verified provider usage.
- A pre-existing `FISH_PROXY` may cover backend REST calls, but it does not
  prove that a mainland mobile browser can reach Fish session creation or the
  returned LiveKit edge. Real browser/network validation is a release gate.
