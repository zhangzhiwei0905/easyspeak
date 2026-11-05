# Quiz Coverage & UX Polish (lightning/theme quizzes, login, keyboard, audio)

## Goal

Make lightning and theme quizzes cover every question type used across the
learning flow, restyle the wrong-answer recap to match the design system, add
a login-success animation, support Enter-to-continue on desktop, and stop
playing audio when the user advances to the next question.

## Background

- Requested on 2026-11-05 as a separate Trellis task because task
  `11-05-mobile-learning-quality` is concurrently modifying the same working
  tree (213 uncommitted changes). All edits here must be additive and scoped;
  never revert or "clean up" the other task's changes.
- Current quiz generation logic (`backend/app/routers/quiz.py`):
  - Lightning quiz → `POST /quiz/generate` with `mode="random"`: pools are the
    ENTIRE phrase/word library (no filter), 60/40 phrase/word balance,
    type-interleaved ordering, weakness-weighted sampling from the user's last
    200 records.
  - Theme quiz → `mode="theme"`: same pipeline restricted to the categories
    picked in the sheet (`/quiz/categories`).
  - Neither the web app nor the mini-program sends `question_types`, so both
    fall back to `DEFAULT_QUESTION_TYPES` = 8 types. `phrase_listening_choice`
    (听音选义) exists end-to-end (builder, AI distractors, submit meta, UI
    renderer, stats labels) but is NOT in the default list, so it never
    appears in lightning/theme/wrong-review quizzes.
  - Wrong-review (`mode="wrong_review"`) serves due wrong items re-asked with
    their original question type, capped at 20.
- Wrong-answer recap in `web/src/pages/QuizResult.tsx` renders each miss as a
  bare text row (X icon + prompt + two lines + optional hint); it ignores the
  type badge / feedback-chip vocabulary used elsewhere (`type-badge`,
  `feedback--ok/--bad`, hard-offset-shadow cards per `experience.css`).
- Phone-code login (`web/src/components/AccessGate.tsx`) flips straight from
  "登录中…" to the authenticated app with no success feedback, because
  `loginWithPhone()` notifies the gate closed synchronously.
- `QuizPlay.tsx` and `LearnSession.tsx` advances are click-only (only the
  letter-select spelling already handles Enter).
- `QuizPlay.tsx` `next()` / timer expiry do not call `stopAudio()`, so a
  listening-question narration (spoken after submit) keeps playing over the
  next question; LearnSession recall cards have the same issue after
  `rateMastery()` advances.

## Requirements

- R1 (type coverage): Lightning and theme quizzes must draw from all 9
  question types — the 8 current defaults plus `phrase_listening_choice` —
  with the existing random shuffling/balancing preserved. Wrong-review keeps
  re-asking with original types (which now can include listening).
- R2 (wrong-answer recap restyle): Each wrong item in the quiz result page is
  a styled card consistent with the Playful Geometric system: question-type
  badge, prompt, user answer vs correct answer rendered as distinct
  correct/error chips, and the hint in the established hint treatment.
  Keyboard/React keys must not collide when one round contains the same item
  under two types.
- R3 (login success feedback): After a successful phone-code login, show a
  brief "登录成功" state with a small animation matching the project style
  (semantic success color, hard-offset shadow, pop/draw animation), then
  enter the app. Silent relogin and failure paths keep their current behavior.
- R4 (Enter to continue): On web, pressing Enter performs the primary action
  in QuizPlay (确认答案 → 下一题 → 查看结果/重试交卷) and in LearnSession
  (曝光 继续, stage 2/3 确认/继续). Must not fire while a Confirm dialog is
  open, while an input/textarea has focus, or while the action is disabled
  (e.g. exposure still "阅读中…", answer not selected).
- R5 (stop audio on advance): Advancing to the next question / finishing the
  round stops any playing or loading TTS audio. Applies to QuizPlay
  (下一题, 查看结果, timer auto-submit) and LearnSession recall advancing.
- R6 (release changelog in Settings): Settings shows an 更新日志 section whose
  latest entry is a one-sentence summary of this release, tagged with a
  version and date, so the owner can confirm a deployment is current. The
  settings footer additionally shows the backend version from the public
  `/api/v1/health` endpoint alongside the frontend build stamp, closing the
  loop for both layers (frontend entry proves the web bundle is new; matching
  backend version proves the API is new). Future releases prepend entries to
  the same list.

## Non-goals

- No changes to scoring, mastery, spaced-repetition or AI distractor logic.
- No new question types; the listening builder already exists.
- No mini-program changes.
- No redesign of pages outside QuizResult wrong-recap and AccessGate success.

## Acceptance Criteria

- [ ] `POST /quiz/generate` for `mode=random` and `mode=theme` can return
      `phrase_listening_choice` questions without any frontend change
      (default types now include it); existing tests still pass.
- [ ] Lightning quiz card copy no longer implies only 3 types (tags mention
      mixed types incl. 听音选义).
- [ ] QuizResult wrong recap renders type badge + answer chips + hint per
      miss; no duplicate-key warning when the same item appears twice.
- [ ] Successful SMS login shows the success animation before the gate
      unmounts; failed login shows the error as before.
- [ ] Enter key submits/confirms/advances in QuizPlay and LearnSession as
      described, and is inert when a dialog is open or the action is
      disabled.
- [ ] Starting the next question (or auto-submitting on timeout) stops
      in-flight audio (no narration bleed into the next card).
- [ ] `cd web && npm run build` and targeted backend tests
      (`pytest tests/test_review_quiz.py tests/test_distractor_upgrade.py`)
      pass.
- [ ] Settings renders the 更新日志 entry (v0.2.0 · 2026-11-05 · one-sentence
      summary) and the footer shows both the build stamp and the live backend
      version; an unreachable backend degrades to hiding the backend version
      only.
