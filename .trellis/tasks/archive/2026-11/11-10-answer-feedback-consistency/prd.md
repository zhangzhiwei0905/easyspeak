# 统一答题释义与键盘继续交互

## Goal
Implement parent R2/R4/R6 for Web/PWA and shared Capacitor learning UI. Parent: `.trellis/tasks/11-10-learning-feedback-polish`.

## Requirements and acceptance
- R2: Enter submits or continues according to the current explicit primary action across LearnSession, QuizPlay and Review; spelling feedback supports continuing. Preserve useAnswerAudio.advance queue semantics. Ignore composing/repeat/modifiers/editable targets/active dialogs; no double-step from one key event. Do not choose self-rating automatically.
- R4: All nine shared quiz types and learning choice/spelling/self-recall reveal the target meaning after answering/revealing, on correct and incorrect feedback. Keep explanation distinct from meaning; do not reveal before answering or derive from random distractors. Old/missing meaning remains compatible without invented text.
- R6: Remove cumulative correct count from quiz progress area, retain question progress and current streak indicator. Do not add a negative streak feature.

## Evidence
- `backend/app/schemas/quiz.py:13-24`: QuizQuestion has explanation/hint/tts_text but no meaning.
- `backend/app/routers/quiz.py:192-476`: nine shared builders have canonical target model available; Review reuses them via `backend/app/routers/review.py:153-173`.
- `web/src/pages/LearnSession.tsx:404-450`: spelling done and recall excluded from generic Enter.
- `web/src/pages/LearnSession.tsx:713-724`, `web/src/pages/LearnSession.tsx:817-824`, `web/src/pages/Review.tsx:485-498`, `web/src/pages/QuizPlay.tsx:420-428`: existing feedback lacks consistent meaning.
- `web/src/pages/QuizPlay.tsx:285-299`: duplicated correct count and current streak.

## Constraints
Follow existing learning-feedback audio contract, cancellation and save semantics. No deployment, qualification changes or legacy miniprogram changes. Start only after parent final plan is approved.
