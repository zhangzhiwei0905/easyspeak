# Technical Design

## Audio Sequence

`useAnswerAudio` remains the owner of one feedback sequence and one queued
advance. The shared TTS media element is prepared with the target URL before
SFX playback begins. `playAnswerAudio` then waits for SFX `ended` and calls
`play()` on that already-cued element without recreating the source.

The sequence contract stays unchanged:

1. Judge.
2. Start matching SFX.
3. Cue target pronunciation while SFX plays.
4. SFX ends.
5. Play one target pronunciation.
6. Complete the queued advance.

Abort signals must clear the prepared media state and release an early Continue
click. The implementation must not use a fixed delay.

## Inline Feedback

Add a small `AnswerFeedback` component shared by LearnSession, Review and
QuizPlay. It renders the existing `.feedback` visual contract in normal flow,
uses a polite live region, and scrolls itself into the nearest visible position
when it first appears. The fixed action bar remains fixed and keeps its existing
geometry.

`motion.css` changes `.feedback` from a viewport-fixed overlay to a full-width
in-card region. Animation remains finite and is disabled by the existing global
reduced-motion rule. Tests assert geometric non-overlap with options and the
action bar.

## Achievement Completion

`AchievementCelebration` keeps the existing check-in and first-award ceremony,
but changes the award list to semantic content:

- Names and descriptions are static text.
- Each achievement artwork is an icon button with the existing
  `查看<name>` accessible name.
- Exactly one visible `查看成就` button opens a native-dialog summary containing
  every award for that completion.
- Every award renders `AchievementVisual`, including the second and later items.

The summary dialog has a staggered award-card entrance and reuses `Confetti`.
Reduced motion disables transforms, delays and particles. Individual icon
buttons open the existing single-achievement `AchievementDialog`.

## Double-Click Lookup

Add `DoubleClickLookupText`, a plain-text wrapper around active-learning English.
It listens for `dblclick`, normalizes the browser-selected word with the existing
1-32 character token contract, positions and opens the existing portalled
`DictPopup`, and restores focus to the selected text container on close.

The wrapper is used for the target English on exposure and revealed recall cards,
and for learning examples. It has no underline and no single-click handler.
Expanded phrase-card lookup keeps its existing explicit `.word-lookup` buttons.

## Compatibility and Review

- No API or persistence schema changes.
- Existing accessible button names used by tests are retained where practical.
- Update `learning-feedback.md` and `web-experience.md` to codify the new
  contracts.
- Validate actual media play/end order, six-width geometry, multi-award content,
  reduced motion, single-click versus double-click lookup, lint and build.
