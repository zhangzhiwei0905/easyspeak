# 精简口语对话页面的移动端体验

## Goal

Give mobile learners a clear setup screen before an oral conversation and prioritize the live transcript once they start. Keep the desktop layout consistent with the same hierarchy.

## Confirmed today

- The quota card, provider picker and large live status panel currently stack above the transcript. The two call actions stack on narrow devices, leaving less space for the conversation.
- Learners select an offered provider, not a voice preset or a model variant within that provider. An unavailable selection must still be rejected without fallback.
- The app distinguishes account availability, pending connection, connected call, pending/failed termination, and settlement. The new layout must not collapse those states into a misleading idle state.

## Requirements

- Before starting, emphasize remaining conversation time, the available voice provider choice, and Start. Make history, recharge and privacy/permission information secondary but discoverable; remove the empty transcript and decorative live panel from idle.
- Once connecting or connected, use a compact status display and prioritize both parties' transcript. Show the active provider when known, a brief connection/listening/speaking/muted status, and the existing session clock when available. Keep Mute and End side by side on ordinary phone widths; preserve reachable Cancel or account termination/retry actions when appropriate.
- After a call, retain its transcript for immediate review and keep settlement/result feedback and the next conversation's setup accessible. Never imply termination is confirmed while it is still pending or failed.
- Continue to support light/dark theme, accessible names, keyboard navigation, safe areas and wrapping. Transcripts scroll independently and continue to follow new replies.

## Acceptance Criteria

- [x] At 360 × 640 and 390 × 844, the idle balance, provider choice and Start are visible without scrolling in the normal ready state; there is no idle chat placeholder.
- [x] At those widths and a desktop viewport, a connected call hides the idle setup, gives most of the usable height to the transcript, and keeps Mute and End visible and usable while the transcript scrolls.
- [x] Test a full idle → connecting → connected → stopping → settled cycle with mocked APIs, plus failed/unacknowledged stop, discovered old call, and short/error states as appropriate. No provider becomes selectable before termination acknowledgement; transcript follow, quota, and account fences still pass.
- [x] No horizontal overflow on the target widths; representative light/dark snapshots and targeted frontend lint/build/regressions pass.

## Out of scope

- No changes to backend, admission/transport/billing, history storage or admin/provider availability. Fish voice diagnosis is separate and read-only. No production deploy or paid validation in this task without explicit approval.

## Review

- Lightweight, frontend-only task. Behavior changes are limited to presentation and accessibility; preserve the existing session handlers and verified state transitions. The standalone preview was approved before implementation. See `verification.md` for the quality gate; release authorization was given separately.
