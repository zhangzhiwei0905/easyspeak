# Application Rollout Verification

Date: 2026-11-05. The user approved applying the demo style to the real app.
Implementation is local only; no deployment or native installation occurred.

## Changes

- Existing tokens now define the paper/white/graphite/violet/mint palette,
  semantic success/error colors and a dark neutral/pastel appearance.
- Local Host Grotesk and Instrument Sans are shared application assets with
  OFL licenses, system CJK fallback and PWA precache support.
- Navigation, buttons, cards, options, tiles, progress, focus controls, login
  fields and sheets follow compact corners, outlines and hard offsets.
- Real Home, Library, details, Search, Vocabulary, Review, Quiz, Learning,
  results, Profile, achievement wall, Settings and Conversation retain their
  functional components and data bindings.
- Quiz summary has a stable grid and a full-width weekly goal on mobile.
- Library category controls scroll locally; unframed date groups share
  desktop columns instead of each occupying a full-width row.
- Profile and conversation no longer use background gradients; existing
  achievement illustration assets/IDs/unlock behavior are preserved.
- No changes to auth, API, persistence, grading or audio implementation.

## Verification Results

From `web/`:

- `npm run lint`: pass, no warnings.
- `npm run build`: pass; only the existing main-chunk size warning remains.
- `EASYSPEAK_DEMO=1 npm run build`: pass; original isolated demo still builds.
- `npx playwright test --reporter=list --max-failures=3`:
  **114 passed (3.5 minutes)**.
- The two corrected audio tests were also run with `--repeat-each=3`:
  **6 passed (25.5 seconds)**.
- `git diff --check`: pass.

The new style suite checks 14 real page routes across six viewport widths in
light and dark appearances. It covers document overflow, clipped text controls,
font loading, quiz goal width, focus layout, contrast and compact categories.
The full suite additionally exercises draft recovery, partial-save retries,
review/quiz flows, word retraction, spelling/hints/skip/keyboard, audio failure,
achievement persistence/feedback, SMS mocks and legacy routes.

81 style screenshots are archived under `.stitch/application/`, plus the
read-only real login-page screenshot. Main screenshots use mock records.
Representative mobile/tablet/desktop and dark views were visually inspected.

## Audio Test Corrections

The first full run passed 112/114 tests. The two failures were in how existing
tests observed unchanged audio behavior:

1. The spelling sequence test compared network request times, including TTS
   prefetches that happen before the final answer. It now instruments actual
   `HTMLMediaElement.play()` calls while delegating to the original method and
   retains the minimum 1200ms ordering assertion.
2. The prefetch test expected a terminal period even though the existing
   `cleanTtsText()` removes it. It now polls for the exact normalized example
   text and the word, rather than relying on request counts.

No production audio module or learning timing code was changed to pass tests.

## Live Local Preview

- Existing backend GET `/api/v1/health`: returns healthy.
- New local Vite server: `http://127.0.0.1:5176/`.
- Documented server-only proxy target is the project's existing backend.
- Isolated browser verified SMS gate renders, fonts load, no page errors and
  the read-only health proxy works.
- No real phone number entered, no SMS sent, no credentials generated and no
  real learning, quiz, favorites or achievements were written.
- The original demo server at port 5174 remains available for comparison.

## Limits And Handoff

- The frontend test suite uses mocked API records. Real microphone/AI sessions,
  system speech audibility and real SMS delivery were not tested.
- No physical iOS/Android safe-area or native packaging validation is claimed.
- Backend tests were not rerun because backend behavior was not edited.
- The main bundle's pre-existing size warning is not addressed by this visual
  change.
- No Git commit, staging, deployment or unrelated cleanup was performed.
- User review can now use the real application URL. Deployment requires
  separate authorization.
