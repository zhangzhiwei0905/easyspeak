# Implementation Plan

1. Replace QuizPlay's blank loading/reload flow with request-versioned loading,
   cancellation, elapsed time, and in-place retry.
2. Make AppStatus offline copy build-platform accurate without adding recovery
   requests or write retries.
3. Add the opt-in learning ceremony to AchievementCelebration and enable it only
   from LearnSession's existing fully-saved branch.
4. Add Playwright coverage for delayed/cancelled/stale generation, retry without
   reload, current artwork, multiple awards, save gating, reduced motion, and
   unchanged default feedback in QuizResult/Review.
5. Verify with `npm run lint`, `npm run build`, targeted tests, then the full
   Playwright suite with `EASYSPEAK_SCREENSHOT_DIR` pointed to a temporary path.
6. Inspect real production screenshots at 390px and 1440px in light/dark and
   reduced-motion modes. Update the stale achievement-art spec reference and
   record the session; do not include unrelated worktree changes in a commit.

## Rollback Points

- Quiz loading: revert only `QuizPlay.tsx` and its loading styles/tests.
- Celebration: remove `variant="ceremony"` from LearnSession; shared default
  rendering remains available for Review and QuizResult.
- Offline copy: revert only `AppStatus.tsx` and its assertion.
