# Quiz and Review Isolation Design

Status: implementation authorized on 2026-11-06; implemented and locally verified.

Remove the quiz submission dependency on `_update_review_for_wrong_answer`.
Keep QuizRecord and AchievementEvent writes within the existing transaction.
Learning/review endpoints remain the only owners of review scheduling.

Use latest quiz correctness per `(question_id, question_type)` as the proposed
wrong-question practice source rather than intersecting with due UserProgress.
Update wrong-count and generation together, preserving question-type identity.
Check historical task intent before finalizing this deliberate behavior change.

Use a labelled correct-answer count in the header and retain separate option
and feedback semantics. Reproduce the user's double-check report before
asserting its exact root cause.

Do not migrate or purge existing progress without provenance. Deployment
rollback can restore the old behavior but cannot undo newly written quiz
records. Shared edits to QuizPlay must be integrated with the audio child.
