# Implementation plan

## Phase A — Agent and configuration prerequisites

- [x] Create a private ElevenLabs Conversational AI Agent using the setup in `design.md`. (Private/authenticated access, English first message, 600-second cap and client events verified on 2026-11-05; existing system prompt and voice preserved.)
- [x] Confirm the account has Conversational AI/Agent minutes available; use a short test session first. (Two synthetic-microphone WebRTC calls completed on 2026-11-05; account accepted the calls and reported measured usage.)
- [x] Add `ELEVENLABS_API_KEY` and `ELEVENLABS_AGENT_ID` only to the deployment/backend `.env`; never commit them. (Local ignored backend `.env` configured on 2026-11-05; production environment unchanged.)
- [x] Confirm the Agent's client events include user transcript, agent response, and interruption events. (Verified via official API after permission update on 2026-11-05.)

## Phase B — Backend token proxy

- [x] Add ElevenLabs settings to `backend/app/config.py` with empty-safe defaults.
- [x] Add `backend/app/routers/conversation.py` with authenticated `GET /token`.
- [x] Register the router in `backend/app/main.py` under `/api/v1/conversation`.
- [x] Use a bounded `httpx.AsyncClient` request to ElevenLabs and map missing configuration/upstream errors safely.
- [x] Add focused backend tests for missing configuration, unauthenticated access, upstream success, and upstream failure if the existing test setup supports router tests.

## Phase C — Web PWA conversation UI

- [x] Add the pinned/current compatible `@elevenlabs/react` package to `web/package.json` and lockfile.
- [x] Add `web/src/pages/Conversation.tsx` with start, connecting, listening, speaking, mute, end, error, retry, and in-memory transcript states.
- [x] Fetch the conversation token through `web/src/lib/api.ts`; do not use a direct ElevenLabs API request from the browser.
- [x] Start the SDK session from a user gesture with `conversationToken` and the existing authenticated user identifier when available.
- [x] Add `/conversation` to `web/src/App.tsx` and an unobtrusive authenticated entry point.
- [x] End the session on explicit end and component unmount; verify route transitions do not leave microphone/audio resources active.
- [x] Keep the layout responsive and accessible: visible status, labelled controls, keyboard focus, permission/error copy, and no transcript-only status indication.

## Phase D — Verification

- [x] Run `cd web && npm run lint`.
- [x] Run `cd web && npm run build`.
- [x] Run Web Playwright regression and conversation lifecycle tests. (2026-11-05: full suite 128 passed, then final conversation suite 15 passed after an additional pagehide regression.)
- [ ] Run backend tests/linters using the repository's existing command. (Conversation tests pass; full suite is blocked by a pre-existing distractor test failure.)
- [ ] Manually verify on a secure-origin desktop browser: permission grant, first response, transcript, speaking/listening status, interruption, mute, end, retry, and route exit.
- [x] Verify with missing backend settings that existing application features still work and the conversation page shows setup error. (Focused backend tests and real-SDK browser page with a mocked setup-error response pass; no production configuration was removed.)
- [x] Verify one short paid/available Agent session and record actual usage behavior in task research notes. (See the 2026-11-05 release handoff; two completed smoke calls, raw cost fields 9 and 8.)
- [x] Run `python3 ./.trellis/scripts/task.py validate elevenlabs-realtime-voice` before finishing.

## Review gates and rollback points

- Do not start implementation until the user reviews/accepts `prd.md`, `design.md`, and `implement.md`, and the Trellis task is explicitly activated.
- Before adding the route entry, backend token proxy tests must pass.
- Before considering the feature complete, web build/lint and manual browser audio verification must pass.
- If `@elevenlabs/react` or WebRTC behavior is incompatible with the current browser/PWA setup, stop and record the blocker rather than silently switching to a custom audio pipeline.

## Session handoff — 2026-11-04

### Current state

- Backend token proxy and frontend WebRTC conversation UI are implemented.
- `python3 ./.trellis/scripts/task.py validate elevenlabs-realtime-voice` passes.
- Focused backend verification passes: `cd backend && .venv/bin/python -m pytest -q tests/test_conversation.py tests/test_auth_web_login.py` → `9 passed`.
- `cd web && npm run lint` passes; `cd web && npm run build` passes with only the existing Vite chunk-size warning.
- `git diff --check` passes.
- ElevenLabs research is recorded in `research/elevenlabs.md`; official docs confirm the private-agent WebRTC token flow and `@elevenlabs/react` API used here.
- No ElevenLabs API key or Agent ID has been written to the repository.

### Known blocker

- The full backend suite is not green: `158 passed, 1 failed` at `backend/tests/test_distractor_upgrade.py::DistractorUpgradeTest::test_fallback_pool_prefers_similar_spelling_for_phonetic_question`. The exact mismatch is expected `reception`, received `['cat', 'observation', 'dog']`. This is unrelated to the ElevenLabs changes and comes from current uncommitted distractor work in `backend/app/utils/distractors.py`; do not mark Phase D complete until resolved or explicitly accepted.

### Continue next time

1. Create/configure a private ElevenLabs Conversational AI Agent according to `design.md`, enable transcript/interruption client events, and confirm available minutes.
2. Put `ELEVENLABS_API_KEY` and `ELEVENLABS_AGENT_ID` only in the backend/deployment environment.
3. Run a real secure-origin browser check of microphone permission, first response, transcript, listening/speaking state, interruption, mute, end, retry, and route exit.
4. With config absent, verify the browser setup-error state and that existing application features still work.
5. Run one short paid/available Agent session and record actual usage in `research/elevenlabs.md`.
6. Separately resolve the distractor test blocker, rerun the full backend suite, then complete the quality gate.

The Trellis task remains `in_progress`; do not archive it yet. Preserve unrelated uncommitted changes in the working tree.

## Session handoff — 2026-11-05

### Task cleanup

- At the user's explicit request, all seven tasks created before 2026-11-04
  and the Stitch redesign task were marked `completed` and moved into
  `.trellis/tasks/archive/2026-11/`, without auto-committing.
- This ElevenLabs task is now the only unarchived task and is the current
  session's active task. Bulk archival is an administrative user decision,
  not a fresh technical acceptance review of those eight tasks.

### Changes completed

- Retry works from the installed SDK's `error` state; permission errors give
  actionable microphone feedback.
- Cancel, route unmount and `pagehide` invalidate pending token responses;
  late tokens cannot start a hidden session. Pagehide also resets pending UI
  so a browser-restored page is not stuck connecting.
- Active sessions release SDK resources on errors/exit; empty-transcript
  sessions still show ended state. Mute has an explicit status.
- Token responses use no-store. Workbox handles conversation URLs with
  NetworkOnly/no-store before the general API cache; generated SW inspected.
- Backend rejects empty/malformed tokens, validates optional conversation
  IDs, and logs only status/exception type rather than upstream secret text.
- Phone is no longer sent as SDK userId; backend participant name is a
  pseudonymous SHA-256-derived identifier.
- In-page PWA update prompts stay hidden on the conversation route.
- Retention notice no longer promises that ElevenLabs never stores audio.
- Added regression tests and the executable
  `.trellis/spec/frontend/realtime-conversation.md` contract.

### Verification

- Web lint and production build pass; existing large-chunk warning remains.
- Full Web regression: `128 passed`; final conversation-only verification
  after the pagehide follow-up: `15 passed`.
- Real SDK page verified with a mocked 503 setup response. Paid/voice SDK
  boundary is simulated for lifecycle tests; no paid call was made.
- Screenshots checked at mobile 360px and desktop 1440px; automatic overflow
  and page-error checks also pass at 390/768/1024/1920px.
- Focused backend conversation + web-login tests: `12 passed`.
- Full backend: `161 passed, 1 failed`, still the pre-existing
  `test_fallback_pool_prefers_similar_spelling_for_phonetic_question` at
  `backend/tests/test_distractor_upgrade.py:137`. No distractor code changed.
- Lint, build, diff whitespace and task-context validation pass.
- `agent-browser` CLI is unavailable locally; existing Playwright/Chrome
  tooling was used instead, against the already-running port 5174 server.

### Remaining prerequisites / next step

1. Confirm whether the user has created the private ElevenLabs Agent.
2. Configure its prompt, transcript/interruption events, retention and
   server-side 600-second duration limit according to `design.md`.
3. Local backend environment currently has no `ELEVENLABS_API_KEY`,
   `ELEVENLABS_AGENT_ID` or `DATABASE_URL`. Presence was checked without
   printing values. Configure the chosen backend environment privately;
   do not ask the user to paste secrets into chat or commit `.env`.
4. Start the configured backend, then verify actual secure-origin microphone
   permission, audio response, interruption, mute/end and route exit.
5. Record one short real session's actual billing/usage behavior.
6. Keep Phase D incomplete until real audio and the known full-suite failure
   are resolved or explicitly accepted. The task remains `in_progress`.

No commit or deployment was performed, and unrelated local work was preserved.

## Credential verification — 2026-11-05

- User supplied the API key and Agent ID. Values are stored only in the
  existing ignored `backend/.env`, with permissions `0600`.
- Git-visible tracked/untracked files were scanned for the supplied key:
  no matches. No secret is included in task documents or frontend files.
- Real official API checks reached ElevenLabs, but both returned HTTP 401
  `missing_permissions`:
  - `GET /v1/convai/agents/{agent_id}` requires `convai_read`.
  - `GET /v1/convai/conversation/token` requires `convai_write`.
- No usable token was obtained, no voice connection was opened, and no
  production configuration, database, Agent settings or deployment changed.
- Next user action: edit the key permissions to enable ElevenLabs Agents /
  Conversational AI read and write access. After saving permissions on the
  same key, retry verification without asking the user to send it again.
- Agent existence, private/auth configuration, duration cap, client events,
  prompt, retention and available minutes remain unverified until access is
  granted. Do not mark those checklist items complete.
- Rotation was recommended because the key was pasted into chat. Any
  replacement should be entered privately into the backend environment.

## Permission recheck — 2026-11-05

- After the user confirmed permissions were enabled, both official API
  requests returned HTTP 200: Agent retrieval and WebRTC token issuance.
  A non-empty token was verified in memory, never logged or saved.
- Agent name: `EasySpeak English Tutor`; language: `en`; server duration
  limit: `600` seconds; system prompt is non-empty.
- Enabled client events include `user_transcript`, `agent_response`,
  `agent_response_correction`, `interruption`, and `audio`.
- Settings needing confirmation before a mutation:
  - `platform_settings.auth.enable_auth` is false; domain allowlist is empty.
  - First message is Chinese despite English language selection.
  - `platform_settings.privacy.record_voice` is true;
    `retention_days` is -1 and both deletion flags are false.
    No retention-policy interpretation or deletion was applied.
- Proposed next configuration: authenticated/private access, English first
  message, and disable recording for new sessions. Ask for confirmation
  before changing these third-party settings; preserve existing history.
- No audio session was started. Microphone, playback, interruption, account
  minutes and billing remain unverified. No deployment, production backend
  change, or database change was performed.

## Approved Agent configuration — 2026-11-05

- User approved authenticated/private access, an English opening, and
  disabling recording for new sessions.
- Official Agent PATCH returned HTTP 200. A fresh GET verified exactly
  three changes under conversation/platform settings:
  - `conversation_config.agent.first_message`:
    `Hi! Let's practice English together. What would you like to talk about?`
  - `platform_settings.auth.enable_auth`: true.
  - `platform_settings.privacy.record_voice`: false.
- `apply_to_existing_conversations` remains false; history was not targeted.
  No deletion or conversation-history API was called. Transcript retention
  and all other privacy settings remain unchanged; recording off does not
  mean that text transcripts cannot be retained by ElevenLabs.
- Compared configuration before/after in memory: no unexpected field
  changes; existing system prompt and voice/TTS settings remain identical.
  The maximum duration is still 600 seconds.
- Private Agent WebRTC token issuance returned HTTP 200 and a non-empty
  token. The token was neither logged nor saved.
- No audio session was started. No EasySpeak production deployment,
  production environment update, database change, or code commit was made.
- Next: connect the configured backend to the Web PWA for real microphone,
  playback, interruption and end/exit verification. Usage/billing and the
  known unrelated backend test failure remain outstanding.

## Voice release and smoke — 2026-11-05

- Released version `20261105-175044`; detailed scope, integrity and rollback:
  `docs/deployments/2026-11-05-elevenlabs-voice.md`.
- `/conversation` is now live; Profile has the voice entry. Server voice
  credentials are configured privately. Existing database, JWT secret,
  dependencies and unrelated backend code preserved.
- Backend patch scope verified as exactly config, main and conversation
  router. No local distractor changes were deployed.
- Added `deploy/release_conversation.py`, reusing the existing versioned
  backend publisher with strict three-file scope, isolated smoke and rollback.
  Added five voice-specific release-tool unit tests.
- Added local-only `backend/tests/serve_conversation_smoke.py` and
  `deploy/verify_conversation_live.mjs`: temporary SQLite, real login/JWT,
  real token proxy, synthetic microphone; no production data writes.
- Real WebRTC smoke passed: agent English greeting transcript, nonzero
  remote audio signal, mute/unmute, ended status and all captured microphone
  tracks ended; no browser errors. Two calls confirmed done, 2s and 1s,
  raw costs 9 and 8, LLM charges 0, no available audio recordings.
- No user transcript was observed before the smoke ended. Do not mark real
  user speech recognition or interruption acceptance complete.
- First smoke report had a process-exit race; fixed by registering a single
  child-exit promise immediately after spawn and checking signalCode before
  killing an already-terminated child. No production process was affected.
- Current release checks: lint/build pass, 28 browser tests pass, 12 related
  backend tests pass, 10 deploy-tool tests pass, 8 tests pass inside the
  isolated staged server image, and real server upstream token check passes.
- Public HTTPS checks pass: health, invalid/missing auth, main asset hashes,
  no-cache SW, token NetworkOnly rule and compatibility assets. Real public
  gate + mock authenticated UI verified at 390/1440px without overflow or
  browser errors; no production user account used.
- No new local development server left running: the ephemeral smoke backend
  was stopped; existing Vite process was left untouched.
- Next user step: open Profile -> voice conversation, allow the physical
  microphone, speak and interrupt once, then end. Await that device/audio
  confirmation. Task remains `in_progress`; known unrelated backend ranking
  test failure remains documented. No Git commit made.

## Commit and user-directed closure — 2026-11-05

- User reported iOS integration complete and requested commit/archive.
  User confirmed the scoped plan: ElevenLabs and necessary iOS wiring only;
  no SMS, achievement, theme, content-generation or Android project changes.
- Work commits:
  - `7c20993`: authenticated ElevenLabs voice, UI/lifecycle/caching, tests,
    deployment helpers and executable voice spec.
  - `8d2e8e3`: iOS project and microphone description, root Capacitor build
    scripts/lockfile, native credential restoration and absolute API wiring.
- Shared files were staged from HEAD plus exact feature sections without
  changing or reverting the unrelated working-tree content. Voice CSS now
  has base-theme token fallbacks; auth tests accept either login gate.
- Actual staged snapshots were exported outside the repository and checked,
  independently of the dirty worktree:
  - Voice snapshot: lint and Web build pass; all 52 browser tests and all
    87 backend tests pass; 5 voice release helper tests pass.
  - iOS snapshot: lint, mobile build and ordinary Web build pass; all 52
    browser tests pass. Mobile output contains production HTTPS API and no
    service worker. Info.plist and Xcode project plist validate.
- Existing large-bundle warnings and baseline quiz duplicate-key warnings
  were observed; no unrelated refactor was added to silence them.
- Credentials scanned out of staged contents. No `.env`, native public
  bundle, certificate, provisioning file or personal Xcode state committed.
- No push, production redeploy or additional paid call during closeout.
- Physical speech/interruption/audio-quality acceptance remains unclaimed;
  user-directed archival records this limitation instead of falsifying
  checkboxes. The remaining unrelated worktree test failure is not part of
  the selected commits. Earlier handoff instructions to keep this active
  are superseded by the user's explicit archival request.
