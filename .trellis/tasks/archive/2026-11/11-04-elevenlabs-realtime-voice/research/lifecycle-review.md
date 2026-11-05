# Bug Analysis: Conversation retry, lifecycle and token caching

## 1. Root Cause Category

- **B / E: Cross-layer contract and implicit assumption.** The page accepted
  starts only from `disconnected`, but installed React SDK 1.20.3 reports
  start failures as `error`. The UI showed Retry while refusing its action.
- **C: Change propagation failure.** A new credential-bearing GET endpoint
  inherited the existing PWA's general 24-hour read-only API caching rule.
- **D: Test coverage gap.** Provider cleanup did not cover a token request
  that completed after the page/provider was removed.

## 2. Why Fixes Failed

No previous production fixes were attempted for these cases. The initial
test run used outdated login/navigation labels; locators were corrected
against current components. The SDK mock also needed to reset speaking mode
between sessions, matching the installed provider.

## 3. Prevention Mechanisms

| Priority | Mechanism | Action | Status |
| --- | --- | --- | --- |
| P0 | Runtime | Reject stale start attempts after cancel/exit | Done |
| P0 | Cache boundary | no-store response + NetworkOnly PWA route | Done |
| P1 | State contract | Retry from SDK error, release resources | Done |
| P1 | Tests | Permission failure/retry, late token, mute, end and limit | Added |
| P1 | Documentation | Executable realtime conversation spec | Done |

## 4. Systematic Expansion

- Returning a safe error to the browser is insufficient if upstream bodies
  are logged. Token proxy logging now contains only status/exception type.
- SMS openids/phone-derived client IDs should not be sent verbatim upstream.
  The page no longer passes phone as userId; participant name is pseudonymous.
- Ended state must not depend on having received a transcript.
- UI text must distinguish in-memory EasySpeak records from provider retention.
- PWA update prompts are suppressed during a conversation; changing global
  service-worker activation semantics is outside this narrow fix.

## 5. Knowledge Capture

- [x] `.trellis/spec/frontend/realtime-conversation.md`
- [x] Frontend guideline index and task design
- [x] Task handoff with configuration and real-audio limitations
- No `src/templates/markdown/spec/` exists in this application; no upstream
  Trellis templates are modified.
- No commit made: task remains in progress and the workspace contains
  substantial pre-existing uncommitted work.
