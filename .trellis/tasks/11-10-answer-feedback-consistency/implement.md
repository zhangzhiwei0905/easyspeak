# Implementation plan

- [x] After approval/start, read frontend learning-feedback, web-experience, component guidelines and every implement.jsonl reuse/cross-layer spec.
- [x] Locate matching frontend API types and all nine quiz builders/tests; add optional canonical `meaning` from the target word or phrase short-meaning helper. Review reuses these builders.
- [x] Render post-answer meaning consistently for learning choices, review and quiz, including spelling; preserve existing revealed self-recall meaning. Deduplicate identical meaning/explanation/hint lines and retain old phonetic-hint/item-meaning fallbacks.
- [x] Implement shared IME/keyCode-229/repeat/modifier/editable/dialog guards and local Enter actions preserving `useAnswerAudio.advance`; native focused buttons retain their own Enter action and recall requires explicit 0/1/3/4 selection.
- [x] Remove redundant correct-count progress label and its display-only state; retain question progress and current streak.
- [x] Add `backend/tests/test_quiz_answer_meaning.py` (2 cases, all nine builders + old schema) and `web/tests/answer-feedback-consistency.spec.ts` (34 cases covering correct/wrong feedback, old payloads, guards, queued narration, single-step native Enter, spelling and all four explicit ratings). Update the existing removed-count assertion.
- [x] Run frontend lint/build, focused learning-quality/audio and backend tests; inspect canonical model→shared builder→schema→frontend type→feedback data flow. Final full backend rerun passes; initial unrelated admin concurrency failure is recorded below.

Validation (2026-11-10, no deploy/commit/paid requests):
- `cd web && npm run lint` and `npm run build`: pass; PWA generates 91 precache entries.
- `cd web && npx playwright test tests/answer-feedback-consistency.spec.ts`: 34 passed.
- `cd web && EASYSPEAK_SCREENSHOT_DIR=/tmp/easyspeak-answer-screenshots npx playwright test tests/learning-quality.spec.ts tests/answer-audio-assets.spec.ts`: 22 passed (including native media and six-width feedback geometry).
- `cd web && EASYSPEAK_SCREENSHOT_DIR=/tmp/easyspeak-answer-screenshots npx playwright test tests/achievement-feedback.spec.ts tests/profile.spec.ts`: 26 passed; no completion/profile source changes.
- Focused backend modules `test_quiz_answer_meaning`, `test_review_quiz`, `test_learn_stage4`, `test_learn_quiz_options`, `test_learn_quiz_distractor_wiring`, `test_distractor_upgrade`: 36 passed.
- `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v`: final rerun 346 passed. First run had one existing admin concurrency error (`test_admin_content_ai.py:517`, `KeyError: 'status'`); isolated retry exited 139. Clean HEAD baseline in a temporary archive passed 344 tests, and the full changed tree rerun passed 346. Treat that admin test as intermittent; no unrelated fix made.
- `git diff --check`: pass. No staged files. Independent answer review PASS (`/tmp/easyspeak-answer-review.md`), then integration and final audio-overlap reviews PASS. Parent fresh quality gate also passes: lint/build, 145 browser cases, 346 full backend tests, six offline helper tests; see parent `verification.md`.

Rollback this child independently; additive schema field is compatible without migration. Physical-device IME/autoplay/PWA policies remain outside browser emulation. Execute before completion/profile children so completion audio integrates against stable answer sequencing.
