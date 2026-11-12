# Verification

Date: 2026-11-12

## Scope

- Changed only the Quiz hub labels and removed its spaced-review prompt.
- Kept the QuizRecord statistics, weekly goal, Shanghai week boundary and memory
  scheduling unchanged.
- Left unrelated dirty backend files and earlier release evidence untouched.

## Automated checks

- `npx playwright test tests/playful-style.spec.ts`: 15 passed.
  The Quiz fixture returns 65 total answers, 30 weekly answers, a 50-answer goal,
  60% progress and a nonempty memory summary. Assertions cover the new labels,
  old-label/prompt absence, retained Quiz actions and statistics at 360, 390,
  768, 1024, 1440 and 1920px in light and dark themes with reduced motion.
- `npm run lint`: passed.
- `npm run build`: passed. Vite emitted only the existing large-chunk warning.
- `git diff --check`: passed.

## Visual inspection

Inspected all 12 `quiz-hub-{light,dark}-{width}.png` screenshots from the
Playwright run. The cumulative and weekly values remain legible, the 60% track
is intact, no review prompt appears, and the four Quiz cards retain their
responsive layout without horizontal overflow or clipped controls.

Local preview: `http://127.0.0.1:5175/practice/quiz` (development APIs require
the normal local backend/login; browser regression screenshots use isolated
fixtures and do not mutate production).

## Production release

- Feature commit: `035f6ee`; release preparation: `49daf6c`.
- Release `20261112-141638` activated Web at 2026-11-12 14:20:28
  Asia/Shanghai; the API started at 14:19:47. Public and server-local health
  both return version `0.13.3`.
- The staged runtime audit changed only `app/config.py`. The unrelated local
  learning receipt repair was not packaged or deployed.
- `node deploy/verify_mobile_learning_release.mjs ...`: all 95 public resources
  matched the manifest; Settings/admin changelog, health and invalid voice
  authentication checks passed with no page errors, production writes or paid
  calls.
- Published-bundle `playful-style.spec.ts`: 15 passed across all six widths and
  both themes. Mobile and desktop screenshots were visually inspected.
- Full evidence: `docs/deployments/2026-11-12-quiz-hub-clarity.md`.
