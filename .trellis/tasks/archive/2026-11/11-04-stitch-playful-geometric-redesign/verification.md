# Demo Verification

Date: 2026-11-05, Asia/Shanghai.
Task remains in progress awaiting user design review.

## Delivered

- Independent Stitch project and approved design system.
- Three generated reference screens, HTML, screenshots, prompts and metadata
  under `.stitch/`.
- Isolated `web/playful-demo.html`, with App, Learning, controls and scoped CSS.
- Topic preview, local favorites, rate toggle, native speech synthesis,
  explicit answer submission, correct/incorrect feedback, reset and completion.
- Static voice dialog; no paid service, token request or microphone.
- Six responsive widths with stable labels and no horizontal overflow.
- Local Host Grotesk and Instrument Sans assets and their OFL licenses.

## Commands And Results

From `web/`:

- `npm run lint`: passes with no warnings after excluding generated
  `dist-playful` via the web gitignore.
- `npm run build`: type check and normal application build pass. The existing
  main chunk-size warning remains; no production component/style is changed.
- `EASYSPEAK_DEMO=1 npm run build`: isolated demo passes, producing
  `dist-playful/playful-demo.html` and its own CSS/JS.
- `npx playwright test tests/playful-demo.spec.ts --reporter=list`:
  11 passed, final run 9.9 seconds.
- `git diff --check`: passes.
- A short-lived Vite preview of `dist-playful` loads Today and navigates to
  Learning with no page errors or HTTP failures; it is closed after checking.

## Browser Coverage

- Local example answer can be selected, confirmed and completed.
- Wrong answers reveal correction and cannot be edited after submission.
- Reset returns to expression view.
- Topic/voice dialogs close via Escape or close button and restore focus.
- Voice preview never calls `getUserMedia`.
- Favorite and rate are local; keyboard activation and reduced motion work.
- Sentinel login token and draft localStorage values remain unchanged.
- No application API calls or external font requests during the sample flow.
- Real application Home is checked through existing mock fixtures: no demo
  modules/styles/assets load and its pine token remains unchanged.
- 360/390/768/1024/1440/1920 widths each capture Today, Learning, Quiz,
  Feedback, Completion and Practice; visible buttons do not clip horizontally,
  main learning action stays reachable, and fonts/photo load.
- Page and console errors are collected; none appear in the final checks.

Final snapshots are copied to `.stitch/screenshots/`.
Screenshots were visually inspected across mobile/tablet/desktop; the
stretched overlay and mismatched/cropped scene issues from the first pass
were corrected.
The final Today sample uses the same cafe theme/expression as the learning
flow; the generated movie discussion photo is retained on the historical date.

## Limitations

- Full unrelated frontend/backend test suites are not rerun for this isolated
  demo; only the focused suite and a mocked original-page check are claimed.
- Browser speech dispatch is implemented but actual system-voice audio is not
  audibly verified. It is not the production TTS service.
- No real AI/microphone validation, production login or learning writes.
- No physical iOS/Android, native packaging, production dark-mode rollout,
  PWA update/recovery or deployment is part of this delivery.
- The normal build still copies public demo assets as static files, but does
  not include a demo HTML entry, JS module or CSS import. Demo rollout is opt-in.
- User approval of a global migration is still required.
