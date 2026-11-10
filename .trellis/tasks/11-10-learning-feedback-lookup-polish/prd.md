# 答题反馈与选词体验优化

## Goal

Reduce avoidable waiting in answer feedback, prevent the feedback panel from
covering answer options, make multi-award completion feedback understandable,
and allow desktop web users to look up a word by double-clicking English
learning text.

## Requirements

- After judging an answer, play the matching SFX and prepare the target
  pronunciation concurrently. Once the SFX ends, start the prepared target
  pronunciation immediately; do not add a fixed pause.
- Continue may be clicked early, but it still advances only after the one
  target pronunciation finishes. Repeated clicks must not double-advance.
- Correct/incorrect feedback must be laid out without covering answer options
  at 360, 390, 768, 1024, 1440 and 1920px.
- In completion/achievement feedback, achievement names are plain text with no
  link treatment or underline. Achievement icons remain clickable for details.
- Show exactly one visible `查看成就` action. It opens a summary of every
  achievement earned in the current completion, including all artwork and
  explanations, with a finite entrance animation.
- Multi-award feedback must render every earned achievement icon; it must not
  replace later awards with generic check marks.
- On desktop web learning pages, double-clicking an English word opens the
  existing dictionary popup for that word. A single click must not open it.
- Preserve existing audio cancellation, dictionary portal, focus restoration,
  reduced-motion and dark-theme behavior.

## Acceptance Criteria

- [x] The target pronunciation starts immediately after the SFX ends while the
  target audio has been prepared during SFX playback.
- [x] Early/repeated Continue clicks still produce exactly one next-question
  transition after target pronunciation completion.
- [x] Feedback is in normal document flow and its geometry does not overlap the
  option list or fixed action bar at all required widths.
- [x] Achievement names have `text-decoration: none`; only icons and the single
  `查看成就` button open achievement details/summary.
- [x] A completion with multiple awards shows every icon and explanation in the
  summary dialog, with finite staggered animation and reduced-motion fallback.
- [x] Double-clicking an English word in active learning opens
  `词典 <word>`; one click leaves the dictionary closed.
- [x] Frontend lint, build and the focused Playwright suites pass.

## Notes

- This task intentionally supersedes the previous "active learning English must
  never open the dictionary" contract. The replacement is "single click stays
  inert; desktop double-click looks up the selected word".
- Do not deploy from this task unless the user explicitly requests a release.
