# Realtime Conversation Contract

## 1. Scope / Trigger

Read before changing `/conversation`, its authenticated token proxy, SDK
lifecycle, or PWA caching. MVP targets Web PWA, not Capacitor audio.

## 2. Signatures

- `GET /api/v1/conversation/token` requires the existing JWT dependency.
- Response: `{ token: string, conversation_id: string | null }`.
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
- Conversation is viewport bounded. On mobile subtract the bottom navigation
  (including its border/safe area); only `.conversation-transcript` scrolls.
  Header, status and call actions do not shrink or scroll with messages.
- Render both user and agent transcripts. On transcript updates use a layout
  effect to scroll the region, not the window. Observe region/content resize
  so late fonts, connection-state changes and viewport resizing cannot leave
  the latest reply below the visible region. Disconnect ResizeObserver on cleanup.
- Client timer stops at 600 seconds; Agent must also be configured for a
  server-side 600-second cap. Browser timers are not an enforceable billing cap.
- Suppress update prompts on `/conversation`. Existing global PWA activation
  behavior remains a separate concern; do not promise uninterrupted upgrades.
- EasySpeak keeps transcripts in memory. Provider-side retention depends on
  Agent settings; never claim that ElevenLabs cannot store audio.
- The voice page and Profile entry must also work with the tracked base
  theme. New palette variables need fallbacks to existing tokens; do not
  pull an unrelated theme redesign into a voice-only commit. Login-gate
  tests assert the gate form, not an SMS-specific button label.
- Voice releases use `deploy/release_conversation.py`, layering only
  `app/config.py`, `app/main.py` and `app/routers/conversation.py` over the
  live backend. Preserve live credentials/dependencies/JWT/database settings;
  inject only ElevenLabs values into the private staged environment.
  Run staged image tests without network and against SQLite before activation.
  Enable the frontend entry only after server-side real token checks pass.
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
| Ten-minute timer | End session and show duration limit |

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
