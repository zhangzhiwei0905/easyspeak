# Verification — mobile oral conversation layout

## Signed-off scope

- The ready view shows the balance clock, available provider picker and Start before the fold at 360 × 640 and 390 × 844. It does not render an empty transcript. Quota details, history and the privacy notice remain accessible.
- Connecting, active and ending states hide setup; the transcript takes the available height with a compact status and fixed controls. Both speakers remain readable in light/dark themes. Small or enlarged text viewports retain a scrolling fallback. Reviewed the labelled focus targets, live announcements and mobile bottom/safe-area spacing.
- A local disconnect does not unlock provider selection while a pending attempt or account target remains. Pending cancellation, failed stop and retry keep the account controls reachable. After acknowledgement a nonempty transcript remains available for immediate review; entering setup does not automatically start another call.
- This is presentation only. No transport, admission, settlement, history storage or provider setting changed. The standalone approved mock is outside the production bundle.

## Checks before packaging

- Independent check worker reviewed the implementation, added edge regressions and timed out after its test run, before writing this record. Reviewed the retained diff and test logs in the parent session. Final worker run: **92 passed** across `web/tests/conversation.spec.ts`, `web/tests/fish-audio-conversation.spec.ts`, `web/tests/qwen-conversation.spec.ts`, `web/tests/account-session-termination.spec.ts` and `web/tests/learning-experience-demo.spec.ts`. Targeted cases cover the affected 360/390 layouts, three providers, explicit next setup, stop-fence and transcript-scroll behavior. The mock Vite proxy denied unmatched API traffic; no actual supplier connection was tested.
- Frontend lint, TypeScript and production Vite/PWA build passed on that diff. `git diff --check` passed. UI screenshots were inspected in light/dark. See the release record for isolated build and online verification.
- Isolated release source: lint, TypeScript and PWA build passed. Across the browser run and targeted rerun all 106 cases passed (101 first pass; the 5 environment-affected tests passed after warming Vite's Fish dependency and linking the isolated Python runtime for actual relay-envelope tests). No source changes between the runs.
- Device microphone, vendor audio quality, paid calls and billing were not exercised by the UI release.
