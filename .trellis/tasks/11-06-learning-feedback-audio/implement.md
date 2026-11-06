# Learning Feedback and Audio Execution

- [x] Confirm product sequence: judge -> correct/incorrect SFX -> target
  pronunciation once -> requested advance, without extra fixed delays.
- [x] Obtain approval to implement the final task plans.
- [x] Load frontend/backend specs with trellis-before-dev.
- [x] Reproduce feedback spacing, favorite mismatch, and fast-advance behavior.
- [x] Record a pronunciation matrix for every exercise path and expected target.
- [x] Trim/version incorrect SFX and measure onset; verify local playback.
- [x] Implement cancellable playback/advance sequencing and bounded failures.
- [x] Align feedback/mastery controls; move phonetic meaning; add spelling hint.
- [x] Implement favorite identity synchronization and durable add/remove behavior.
- [x] Add focused regression coverage, including old API compatibility.
- [x] Run `cd web && npm run lint`, `npm run build`, and focused `npm test`.
- [x] Run backend favorites and learning/quiz tests against an isolated database.
- [x] Inspect screenshots at six widths and both appearances; verify keyboard,
  network/media failure, cancellation, and rapid repeated Continue.
- [x] Run trellis-check; update contracts that change before integration.

Do not use production APIs or real paid audio during automated validation.
Browser emulation does not establish real iOS/Android audio-policy compatibility.
