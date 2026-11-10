# Implementation Plan

- [x] Extend the shared audio utility to cue target TTS before SFX playback and
  start the prepared media immediately after SFX completion.
- [x] Add `AnswerFeedback`, replace the three duplicated feedback blocks, and
  convert `.feedback` to an inline non-overlapping layout.
- [x] Rework completion award markup: static names, icon detail buttons, one
  summary action, all award artwork, and an animated multi-award dialog.
- [x] Add the double-click learning-text lookup wrapper and integrate it into
  LearnSession English targets/examples.
- [x] Update focused Playwright tests for audio timing, feedback geometry,
  multi-award detail/summary behavior and lookup interaction.
- [x] Update frontend specs with the new long-term contracts.
- [x] Run `npm run lint`, `npm run build`, and the focused Playwright suites.
- [ ] Review the Trellis task, commit the scoped changes, record the session and
  finish the task without deploying unless separately requested.
