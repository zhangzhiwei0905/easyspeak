# Quiz and Review Execution

- [x] Review proposal and load relevant specs before activation.
- [x] Add negative-side-effect tests for quiz submissions and UserProgress.
- [x] Remove quiz-to-review mutation; preserve stats and achievements.
- [x] Decouple wrong-question generation/count from daily review due dates.
- [x] Inspect header marks; replace ambiguous count with clear wording.
- [x] Verify old wrong-review lifecycle tests still pass with independent records.
- [x] Run isolated `python -m unittest tests.test_review_quiz` and related quiz
  regression/achievement tests from backend.
- [x] Run frontend quiz interaction tests at mobile/desktop widths.
- [x] Integrate with learning/audio changes, run trellis-check, update specs.

Use a dedicated temporary DATABASE_URL: existing tests create/drop model tables.
Never point these tests at a shared development or production database.
