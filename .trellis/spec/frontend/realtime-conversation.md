# Realtime Conversation Contract

## 1. Scope / Trigger

Read before changing `/conversation`, its authenticated token proxy, SDK
lifecycle, or PWA caching. MVP targets Web PWA, not Capacitor audio.

## 2. Signatures

- `GET /api/v1/conversation/token` requires the existing JWT dependency.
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
- Conversation is viewport bounded. On mobile subtract the bottom navigation
  (including its border/safe area); only `.conversation-transcript` scrolls.
  Header, status and call actions do not shrink or scroll with messages.
- Render both user and agent transcripts. On transcript updates use a layout
  effect to scroll the region, not the window. Observe region/content resize
  so late fonts, connection-state changes and viewport resizing cannot leave
  the latest reply below the visible region. Disconnect ResizeObserver on cleanup.
- Client timer stops at `session_limit_seconds` (= min(600, max(60, balance)),
  fallback 600); Agent must also be configured for a server-side 600-second
  cap. Browser timers are not an enforceable billing cap — billing settles
  from server-verified duration (§8).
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
  live backend. Since the quota system, `conversation.py` also imports
  `app/models/quota.py`, `app/utils/quota.py` and `app/routers/quota.py`:
  either extend the release layer list accordingly or use the full
  `deploy.sh --backend` deploy for any conversation-touching release.
  Preserve live credentials/dependencies/JWT/database settings;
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
| Session limit timer (min(600, balance)) | End session; wording distinguishes the 10-minute cap from quota exhaustion |
| Token 402 `quota_exhausted` | Show backend message + "go recharge" path to `/recharge`; start button disabled as 额度不足 |
| Session ended (disconnect / manual / pagehide / unmount) | POST `/conversation/session-end` once per conversation (`reportedRef`), keepalive fetch on pagehide; failure is silent — reconciliation is the fallback |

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
