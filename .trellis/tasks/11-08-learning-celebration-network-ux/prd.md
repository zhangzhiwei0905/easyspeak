# Learning Celebration and Network Experience

## Goal

Bring the two approved experience demos into the production web/Capacitor app:
make quiz preparation understandable and recoverable, and give successfully
saved learning sessions a friendly check-in and achievement celebration.

## Background

- The approved standalone preview is `web/experience-optimization-demo.html`.
- Quiz generation currently shows an unframed skeleton and retries by reloading
  the whole page (`web/src/pages/QuizPlay.tsx`).
- The global offline notice currently promises cached content even in native
  builds, where PWA caching is disabled (`web/src/components/AppStatus.tsx`).
- Learning already gates achievement feedback on both save acknowledgements
  (`web/src/pages/LearnSession.tsx`). This gate is authoritative.
- Current achievement artwork comes from `AchievementVisual` and
  `lib/achievementTiers.ts` (`/achievements/concept-20261106/`).

## Requirements

### R1: Quiz preparation and recovery

- Keep the quiz navbar visible while questions are being generated.
- Explain the actual preparation state and show honest elapsed wait time; do not
  simulate generation progress or claim server-side steps that are not known.
- Provide an explicit cancel-waiting action and an in-place retry action.
- Ignore responses and errors from cancelled or superseded generation requests.
- Keep all answering, audio, timer, submission, and save-retry behavior intact.
- Do not add automatic retries for generation or any learning/quiz writes.

### R2: Accurate offline feedback

- Distinguish Web/PWA and native Capacitor offline copy.
- Never imply that native course content is available from a PWA cache.
- Preserve the existing local-draft reassurance without promising server sync.
- Recovery remains user-initiated; reconnecting must not replay writes.

### R3: Learning check-in and achievement animation

- Add a small, friendly check-in entrance and a one-shot achievement reveal to
  the learning completion view, following the approved demo's visual direction.
- Use the current `AchievementVisual` artwork and tier metadata; do not add or
  restore legacy achievement images.
- Preserve real `查看<成就名>` controls and the earned `AchievementDialog`.
- Support multiple awards and retain lightweight daily-only feedback.
- Show celebration only after `progressSaved && reportSaved`.
- Respect reduced motion, leave no continuous animation, and preserve readable
  layouts at mobile and desktop sizes.
- Keep QuizResult and Review on the existing static presentation. QuizResult's
  layout and behavior must not change.

## Out of Scope

- Backend/API schema changes, new achievement rules, or extra achievement GETs.
- Automatic network recovery, background synchronization, or write queues.
- Quiz result redesign and changes to answering/scoring behavior.
- New bitmap artwork or old green/fresh achievement visual themes.

## Acceptance Criteria

- [x] AC1: During delayed `/quiz/generate`, navbar, preparation copy, elapsed
  time, and cancel action are visible; cancelling leaves a useful recovery view.
- [x] AC2: Retrying generation does not reload the page. A late response from a
  cancelled request cannot replace the current recovery view or newer questions.
- [x] AC3: Offline messaging is accurate for Web/PWA and native builds, retains
  local-draft wording, and makes no server-sync promise.
- [x] AC4: A fully saved learning session with an award shows the check-in pop,
  finite achievement/particle animation, current artwork, and working earned
  detail dialog. Multiple awards remain accessible.
- [x] AC5: No celebration appears after a partial save. Daily-only feedback stays
  lightweight and old responses without feedback stay quiet.
- [x] AC6: Reduced motion removes entrances/particles without hiding content;
  QuizResult and Review do not use the learning-only ceremony variant.
- [x] AC7: Frontend lint, production build, targeted Playwright coverage, and
  the full frontend suite pass without modifying existing design screenshots.
