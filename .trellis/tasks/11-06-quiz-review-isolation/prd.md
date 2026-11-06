# 主题测验进度与复习隔离

## Goal

Deliver parent R10-R11: clear theme quiz progress and no quiz-induced daily review.

## Evidence

- `backend/app/routers/quiz.py:803` creates progress or sets existing mastery to
  zero and next review to now; `:1219` calls it for every incorrect quiz answer.
- `backend/app/routers/quiz.py:881` currently restricts wrong-question practice
  to questions whose learning progress is due. Removing enrollment alone would
  make unlearned quiz mistakes unreachable through this mode.
- `web/src/pages/QuizPlay.tsx:242` displays a checkmark plus correct count;
  `:309` and `:373` separately mark correct options and submitted feedback.
  A duplicate mark within the header itself is not yet reproduced.

## Requirements

- R10: Use explicit progress/count semantics above the bar, such as
  "已答对 N 题"; eliminate an ambiguous repeated checkmark without removing
  meaningful answer-option and feedback correctness states.
- R11: Quiz submissions still persist results, stats, and achievements, but
  must not create learning progress or change mastery/review scheduling.
- Keep wrong-question practice useful and distinct from daily review.
- Preserve genuine learning/review enrollments and existing due items.

## Acceptance Criteria

- [x] AC10/R10: Before/after correct and incorrect answers and consecutive
  correct answers, the header shows one clear count at mobile/desktop widths.
- [x] AC11/R11: Wrong and correct quiz answers leave all UserProgress fields
  unchanged for learned, unlearned, due, and future-due items.
- [x] AC12/R11: Quiz records/stats/achievement feedback still update.
- [x] AC13/R11: Wrong-question practice can include quiz-only mistakes and
  clears them when the same question type is answered correctly.
- [x] Existing learning and review submission behavior is unchanged.

## Scope

Do not delete historical progress: prior quiz-induced rows cannot be safely
distinguished from legitimate learning using current provenance.
