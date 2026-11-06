# Integration Design

Status: implementation authorized on 2026-11-06; implemented and locally verified.
Production rollout is not authorized.

## Ownership

- learning-feedback-audio: R1-R7, learning UI, audio lifecycle, favorite identity.
- quiz-review-isolation: R10-R11, quiz record/review ownership and header.
- shanghai-timezone: R8, event serialization/display and business dates.
- ai-content-publishing: R9, persistent generation history and publication gate.

## Ordering and Shared Contracts

The first two children share QuizPlay and must integrate their changes rather
than independently rewriting it. Establish Shanghai time conventions before
finalizing AI record schemas/UI. Publication gating affects learning, quizzes,
review, and favorites, so final integration must re-run all those regressions.

Preserve UTC storage, Shanghai business dates, date-only lesson values, existing
learning result persistence, no-audio-bleed behavior, and optional-response
compatibility for older clients. UI changes follow the existing design system.

## Confirmed Publication Decision

Confirmed on 2026-11-06: preserve already-public versions. Existing future
lessons, subsequent additions, and replacement generations require administrator
review/publication before release at 09:00 Asia/Shanghai on their assigned date.
Approval and user visibility are distinct; pending replacements preserve the
old public version, and an unapproved lesson never releases merely because due.

## Confirmed Playback Decision

Confirmed on 2026-11-06: judge -> correct/incorrect SFX -> target pronunciation
once -> requested next question. No extra fixed pause between or after audio.
Preserve Continue, queue an early request only once, and advance immediately
after the sequence completes; errors/timeouts cannot trap the user. Feedback
does not disappear without an advance request.

## Remaining Scope Assumptions

1. Keep wrong-question practice based on latest quiz mistakes independently
   of daily review, while quiz submissions stop changing UserProgress.
2. Treat mobile as the responsive/Capacitor React app; keep shared APIs backward
   compatible with the legacy mini-program, without assuming a second UI rewrite.

## Safety

Do not revert the fifteen existing modified screenshots. Do not run
create/drop-table tests against a shared database. No production changes,
paid generation, historical timestamp rewrites, or historical progress purges.
Publishing has the highest rollout risk and requires explicit migration and
old-backend rollback checks.
