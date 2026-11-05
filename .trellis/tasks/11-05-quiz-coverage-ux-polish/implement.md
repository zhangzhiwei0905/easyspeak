# Implementation Plan

Work inline in the main session (no trellis-implement sub-agent type is
available on this platform). The working tree carries uncommitted changes from
`11-05-mobile-learning-quality` — re-read every file right before editing and
make additive, surgical changes only.

## Checklist

### Step 1 — Backend type coverage
- [x] `backend/app/routers/quiz.py`: append `"phrase_listening_choice"` to
      `DEFAULT_QUESTION_TYPES`.
- [x] Run: `cd backend && python -m pytest tests/test_review_quiz.py
      tests/test_distractor_upgrade.py tests/test_cross_endpoint_regression_smoke.py -q`
      (update only tests that explicitly assert the 8-type default; do not
      weaken assertions otherwise).
- Rollback point: single-line revert.

### Step 2 — Wrong-answer recap restyle
- [x] `web/src/pages/QuizResult.tsx`: per-miss card (type badge via
      `quizTypeMeta`, prompt, 你的答案/正确答案 chips, hint), key
      `` `${question_type}:${question_id}` ``.
- [x] `web/src/styles/pages.css`: `.wrong-item__*` + `.ans-chip` styles using
      semantic tokens and hard-offset shadows; keep `experience.css`
      desktop-list override coherent (extend it only if the new children need
      it).
- [x] Sanity: `cd web && npx tsc --noEmit` (or the project's typecheck script).

### Step 3 — Login success animation
- [x] `web/src/lib/auth.ts`: `loginWithPhone(..., opts?: { closeGate?: boolean })`
      + exported `closeGate()`; default path unchanged.
- [x] `web/src/components/AccessGate.tsx`: success state → overlay with
      stroke-drawn check badge + 「登录成功」, ~900ms then `closeGate()`.
- [x] `web/src/styles/*` ( wherever gate styles live, e.g. `pages.css` /
      `experience.css` ): success overlay + check-draw keyframes, reusing
      `pop-in` where possible.

### Step 4 — Enter to continue
- [x] `web/src/pages/QuizPlay.tsx`: window `keydown` Enter handler mirroring
      the primary button logic (submit / next / finish-retry), with guards:
      no modifier keys, target not editable, `confirmExit` closed, re-check
      disabled conditions (`!selectedKey`, `!reorderDone`, `saving`,
      `finished.current`).
- [x] `web/src/pages/LearnSession.tsx`: same for exposure 继续 (only
      `exposureReady`) and stage 2/3 确认/继续; must not double-fire with the
      existing letter_select Enter handler (skip when phase === 'recall').
- Rollback point: each page's handler is self-contained; revert per page.

### Step 5 — Stop audio on advance
- [x] `web/src/pages/QuizPlay.tsx`: `stopAudio()` in `next()` and `finish()`.
- [x] `web/src/pages/LearnSession.tsx`: `stopAudio()` on exposure→quiz
      transition, exposure item advance, and `rateMastery()` advance.

### Step 6 — Lightning card copy
- [x] `web/src/pages/Quiz.tsx`: update the three `quiz-card__tags` chips so
      they don't advertise only 3 of 9 types (e.g. 混合题型 / 听音选义 /
      短语排序), and the desc line if needed.

### Step 7 — Verification
- [x] `cd backend && python -m pytest tests/test_review_quiz.py
      tests/test_distractor_upgrade.py tests/test_cross_endpoint_regression_smoke.py -q`
- [x] `cd web && npm run build`
- [x] Manual spot-check (dev server): one lightning round shows ≥3 distinct
      types incl. 听音选义 occasionally; wrong recap styled; Enter advances;
      narration stops on 下一题; SMS login (dev code path) shows animation.
- [x] Final full-scope check per `trellis-check` (2.2), then Phase 3.3 spec
      update + 3.4 commit (commit only the files this task touched; leave the
      other task's changes untouched in the index — stage selectively).

### Step 8 — Release changelog in Settings (follow-up request)
- [x] `web/src/lib/changelog.ts`: `APP_CHANGELOG` list (newest first) with
      v0.2.0 / 2026-11-05 / one-sentence release summary.
- [x] `web/src/pages/Settings.tsx`: 更新日志 section above the footer;
      footer now appends `后端 v{version}` from public `/api/v1/health`
      (plain fetch, failure hides only the backend version).
- [x] `web/src/styles/pages.css`: `.changelog-*` styles matching the
      setting-row vocabulary.
- [x] `backend/app/config.py`: `APP_VERSION` default `0.1.0` → `0.2.0`
      (matches the changelog entry; not overridden in deploy env).
- [x] Re-run build + lint.

## Review gates

- After Step 1 (backend behavior change) confirm test results before
  proceeding.
- After Steps 2-6, one combined build + targeted tests pass before reporting.
