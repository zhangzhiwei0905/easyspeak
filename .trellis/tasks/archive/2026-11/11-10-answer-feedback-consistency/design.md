# Design

Extend shared backend QuizQuestion and frontend matching interface with optional meaning. Populate all nine quiz builders using the canonical word.meaning or phrase short meaning helper (fallback to phrase.meaning where consistent). Review may use current item's meaning as backward-compatible fallback. Learning consumes current LearnItem.meaning, with target text alongside meaning as needed. Keep explanation and meaning separate; remove exact duplicate lines only when genuinely equal.

Inspect existing keyboard helpers before introducing one. A shared guard may centralize event checks; phase-specific actions remain local to prevent self-rating ambiguity. Learn spelling complete handles Enter through answerAudio.advance(() => rateMastery(...)); incomplete spelling retains current letters/backspace/submit. Review Enter maps to submit or its actual continue callback. Existing QuizPlay handler receives composition/repeat/dialog guards. Avoid native focused-button plus window handler double activation.

Retain correctCount for scoring if used; remove only visual duplicate. Add tests asserting schema coverage for every builder and DOM meaning in correct/wrong submitted states, keyboard single-step, queued narration, IME/repeat/modal protection. Optional payload field allows old clients/server fixtures. No migrations or new dependencies.
