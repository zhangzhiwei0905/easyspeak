# Technical design: ElevenLabs realtime voice MVP

## Boundary and architecture

```text
Authenticated browser
  ├─ GET /api/v1/conversation/token + EasySpeak JWT
  │       ↓
  │   FastAPI conversation router
  │       └─ GET ElevenLabs /v1/convai/conversation/token
  │              with xi-api-key + ELEVENLABS_AGENT_ID
  │
  └─ @elevenlabs/react startSession({ conversationToken })
          ↓ WebRTC voice session
      ElevenLabs Conversational AI Agent
```

EasySpeak owns authentication, the page, state presentation, and temporary transcript rendering. ElevenLabs owns microphone transport, VAD/turn-taking, speech recognition, LLM response generation, speech synthesis, and interruption handling.

## Backend contract

Add a small router, preferably `backend/app/routers/conversation.py`, registered as `/api/v1/conversation` in `backend/app/main.py`.

- `GET /api/v1/conversation/token`
  - Requires the existing `get_current_user` JWT dependency from `backend/app/routers/auth.py`.
  - Fails with a clear 503-style error when `ELEVENLABS_API_KEY` or `ELEVENLABS_AGENT_ID` is missing.
  - Calls ElevenLabs with `httpx.AsyncClient`, a short timeout, and the `xi-api-key` header.
  - Sends `agent_id` and a non-sensitive stable participant name derived from the current user.
  - Returns only the upstream token and conversation ID needed by the frontend; never returns the API key.
  - Maps upstream non-2xx responses to a generic user-safe error while logging status/body details server-side without secrets.

Add settings in `backend/app/config.py`:

- `ELEVENLABS_API_KEY: str = ""`
- `ELEVENLABS_AGENT_ID: str = ""`
- `ELEVENLABS_API_BASE: str = "https://api.elevenlabs.io"`
- optional `ELEVENLABS_SERVER_LOCATION` only if the SDK/token endpoint needs explicit residency routing; default global/US behavior should remain simple for MVP.

No database table or migration is needed for the first release. The Agent's `max_duration_seconds=600` is the primary quota guard; the frontend may also show a soft session timer and stop at the same limit as defense in depth.

## Frontend contract

Add `@elevenlabs/react` to `web/package.json`.

Create a focused page/component boundary, for example:

- `web/src/pages/Conversation.tsx`: page layout, local transcript/error state, start/end/mute actions.
- `web/src/components/ConversationPanel.tsx` only if the page becomes too large; do not introduce a global store for MVP.

Add a route `/conversation` in `web/src/App.tsx`. Use the existing app shell/auth gate so only authenticated users reach the page. Add a simple entry point from an existing authenticated surface (likely Home or Profile) after the core route works; avoid redesigning the whole tab bar for this validation release.

Token fetch should use the existing `api.get` wrapper so Bearer injection and error handling remain consistent. The page then calls:

```ts
const { token } = await api.get<{ token: string; conversation_id: string }>(
  '/conversation/token',
)
conversation.startSession({ conversationToken: token, connectionType: 'webrtc' })
```

Use the SDK's state and callbacks:

- `status`: disconnected/connecting/connected
- `isSpeaking` / `isListening` or `mode`: current agent state
- `isMuted` / `setMuted`: microphone control
- `onMessage`: append `{ role, text }` to in-memory transcript using `source === 'user'` vs `source === 'ai'`
- `onConnect`: clear stale error and mark active
- `onDisconnect`: mark ended and release page state
- `onError`: show retryable user-facing error
- `onInterruption` if available in the installed SDK version: mark the current agent turn as interrupted, but do not invent custom audio cancellation logic

Call `endSession()` in the explicit End action and in a cleanup effect when leaving the route/unmounting. Do not call `getUserMedia` outside the user-initiated Start handler; show a short microphone explanation before the browser permission prompt.

Installed SDK note (2026-11-05): `@elevenlabs/react@1.20.3` starts/ends
sessions through void-returning controls and reports failures through
`onError`. Its status includes `error`; retries must accept that state.
Invalidate outstanding application token requests on cancel, unmount and
`pagehide`, before any late response can call the SDK. Token responses use
`Cache-Control: no-store`, and the PWA conversation route uses `NetworkOnly`
before the general API cache. Do not pass the user's phone as SDK `userId`;
the backend participant name is a SHA-256-derived pseudonymous identifier.

## Agent setup supplied to user

Until the user creates the Agent, provide these manual settings:

- Agent visibility: Private/authenticated.
- Language: English (`en`).
- First message: short invitation such as “Hi! Let’s practice English together. What would you like to talk about?”
- Prompt: English-first conversation practice; keep turns short and natural; use Chinese only when the user says they do not understand or explicitly requests it; do not interrupt to correct; after the exchange, offer one brief natural correction when useful.
- Voice/model: choose a low-latency conversational voice/model available in the user's plan; do not hard-code a voice ID before the user chooses one.
- Maximum duration: 600 seconds.
- Client events: enable user transcript, agent response, and interruption/events required by the SDK transcript callbacks.
- No knowledge base, tools, persistence, or learning integrations for MVP.

## Error and lifecycle behavior

- Missing configuration: backend returns a clear setup error; frontend shows “实时对话尚未配置” rather than a raw stack trace.
- Microphone denied: explain browser permission and provide retry/settings guidance.
- Token/upstream failure: show retry without leaving the page; no automatic repeated token loop.
- Unexpected disconnect: show ended/error state and allow a fresh start.
- Route change/browser unload: call `endSession`; never retain an active stream in a hidden component.
- Existing `stopAudio()` route effect remains compatible because realtime audio is owned by the ElevenLabs SDK; verify it does not interfere with WebRTC playback.

## Compatibility and tradeoffs

- Web PWA only for this task. Capacitor native microphone permissions and audio focus are explicitly deferred.
- A backend token proxy is safer than exposing a public Agent ID/API key, but it adds one authenticated request before each session.
- In-memory transcript is intentionally not durable. ElevenLabs' post-session transcript APIs can be evaluated later after the base loop is accepted.
- The first implementation should not add custom VAD, WebSocket audio handling, database usage tracking, or EasySpeak learning tools; those would duplicate ElevenLabs capabilities and slow validation.

## Rollout / rollback

1. Deploy backend with empty ElevenLabs settings; token route returns setup error and does not affect existing features.
2. Add environment values only after Agent creation and a short manual console test.
3. Enable the frontend route/entry and verify in a real secure-origin browser.
4. If upstream fails, hide/remove the entry point and route while leaving existing learning/TTS features unchanged. Removing the new router and dependency is a bounded rollback.
