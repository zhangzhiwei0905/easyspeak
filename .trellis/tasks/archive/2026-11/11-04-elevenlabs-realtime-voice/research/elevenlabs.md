# ElevenLabs Conversational AI research

## Sources reviewed

- React SDK: https://elevenlabs.io/docs/eleven-agents/libraries/react
- WebRTC conversation token API: https://elevenlabs.io/docs/eleven-agents/api-reference/conversations/get-webrtc-token
- Agent creation API: https://elevenlabs.io/docs/api-reference/agents/create
- Prompting guide: https://elevenlabs.io/docs/eleven-agents/best-practices/prompting-guide
- Client events: https://elevenlabs.io/docs/eleven-agents/customization/events/client-events
- Official React package source: https://github.com/elevenlabs/packages/tree/main/packages/react

## Findings

1. The official React package is `@elevenlabs/react`; it provides `ConversationProvider`, `useConversation`, and granular hooks. The current `web/package.json` does not include it.
2. `startSession` can use `agentId`, `signedUrl`, or `conversationToken`. Voice conversations use WebRTC by default. For a private/authenticated Agent, the recommended browser flow is: authenticated EasySpeak backend requests a short-lived token from ElevenLabs, then the browser passes that token to `startSession`.
3. ElevenLabs token endpoint is `GET https://api.elevenlabs.io/v1/convai/conversation/token?agent_id=...`, authenticated with the server-only `xi-api-key` header. Response contains `token` and `conversation_id`.
4. SDK methods/states cover the MVP: `startSession`, `endSession`, `setMuted`/`micMuted`, `status`, `isSpeaking`, `isListening`, `onConnect`, `onDisconnect`, `onError`, `onStatusChange`, `onModeChange`, and `onMessage`.
5. `onMessage` supplies live turn-level transcript messages. Current SDK source uses `source: "user" | "ai"` and a normalized `message` field; the frontend can keep the transcript only in React state for MVP. Agent and user client events must be enabled in the ElevenLabs Agent Advanced settings for transcript callbacks.
6. Interruption is handled by the realtime Agent/WebRTC session; the UI only needs to expose the listening/speaking state and render an interruption-safe transcript. No custom audio pipeline is required.
7. Agent configuration supports prompt, first message, language, voice/TTS, ASR, turn/VAD, `max_duration_seconds`, and enabled client events. Initial Agent setup should be deliberately minimal: English, short natural first message, low-latency conversational voice/model, transcript events enabled, and a 600-second maximum session duration.
8. ElevenLabs supports client tools and contextual updates, but MVP should not add EasySpeak tools until the base voice loop is proven. The design should leave a future extension point rather than add a tool contract now.
9. API keys and Agent IDs belong in backend environment configuration. The browser must never receive `ELEVENLABS_API_KEY`; it only receives the short-lived conversation token from an authenticated EasySpeak endpoint.

## Decision

Use `@elevenlabs/react` + WebRTC + a FastAPI token proxy. Keep first release as a thin Web PWA adapter around ElevenLabs native capabilities, with no persistent transcript/audio storage and no custom STT/LLM/TTS pipeline.
