# 学习体验、测验隔离、上海时区与 AI 审核发布

## Goal

Resolve the user's eleven reported issues across learning, quizzes, timestamps,
and AI-generated content publishing without disturbing unrelated screenshot edits.

## Requirements

| ID | User Request | Owning Child |
| --- | --- | --- |
| R1 | Reduce the perceived delay of incorrect-answer audio; inspect leading silence before trimming. | learning-feedback-audio |
| R2 | Align error icon/text spacing and definition layout with the correct word-choice feedback on desktop and mobile. | learning-feedback-audio |
| R3 | Match the Forgot / Unsure / Remembered controls to the application's existing visual language. | learning-feedback-audio |
| R4 | Show a concise word definition after a correct phonetic-to-word answer. | learning-feedback-audio |
| R5 | Saving the learning word from an example sentence must immediately synchronize the main favorite control. | learning-feedback-audio |
| R6 | Add a pronunciation hint button to spelling exercises. | learning-feedback-audio |
| R7 | Audit post-answer pronunciation across question types and prevent fast Continue interactions from silently losing it. | learning-feedback-audio |
| R8 | Use Asia/Shanghai consistently for user-facing timestamps and business-day boundaries. | shanghai-timezone |
| R9 | Show detailed AI generation timestamps and require administrator review/publication before user visibility. | ai-content-publishing |
| R10 | Remove the ambiguous duplicate checkmarks above the theme quiz progress bar. | quiz-review-isolation |
| R11 | Incorrect quiz answers must not enroll content into daily review. | quiz-review-isolation |

## Confirmed Publication Policy

Confirmed by the user on 2026-11-06: keep already-public lessons and their
current versions visible. Subsequent additions and replacement generations
require administrator review/publication. Approval before the lesson date
places content in a scheduled state, not immediate public visibility: release
at 09:00 Asia/Shanghai on the assigned date. Existing future content must pass
the same review gate. Unapproved content stays unavailable even when due.
A pending replacement must not hide or overwrite its public predecessor.

## Confirmed Playback Policy

Confirmed by the user on 2026-11-06: evaluate the answer, play the corresponding
correct/incorrect SFX, play the target phrase or word once, then proceed to the
next question. Do not add fixed pauses. Retain Continue: an early request queues
one advance until playback completes, with error/timeout recovery. Feedback
remains readable when no advance has been requested.

## Acceptance Criteria

- [x] R1-R7 pass focused learning interaction/audio tests and desktop/mobile visual checks.
- [x] R8 passes explicit timestamp and Shanghai-midnight boundary tests.
- [x] R9 is enforced by public backend reads, not only hidden in the user interface.
- [x] R10 has a single unambiguous progress/status representation.
- [x] R11 preserves quiz results while leaving review enrollment/scheduling unchanged.
- [x] All four children have independently reviewable plans and validation criteria.
- [x] Existing unrelated image modifications remain intact.

## Scope

Implementation was authorized on 2026-11-06 after planning review.
Do not deploy, regenerate paid assets, rewrite historical timestamps, or delete
existing review records without further authorization.
Desktop/mobile initially means the React responsive and Capacitor app;
preserve shared API compatibility with the separate legacy mini-program.

## Confirmed Findings

The following evidence describes the pre-implementation baseline, commit
`08bb918`; the owning child documents preserve the original source anchors.

- R1: Local FFmpeg analysis measured 0.605465 seconds of leading silence in
  `web/public/audio/error.mp3`; trimming is justified by actual asset evidence.
- R7: Spelling success waits for correct SFX plus 1000 ms before pronunciation,
  while most choice/review paths only play SFX. Fast navigation can cancel it.
- R8: Event formatting mixes UTC string slicing and device-local time; backend
  business dates mix Shanghai helpers with server-local dates.
- R9: Generation jobs are memory-only; generated content defaults to scheduled
  and public read predicates do not consistently require explicit publication.
- R11: Incorrect quiz submissions currently create or reschedule UserProgress.

Detailed source anchors and individual acceptance mappings live in each child.
