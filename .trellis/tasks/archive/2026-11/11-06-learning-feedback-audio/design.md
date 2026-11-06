# Learning Feedback and Audio Design

Status: implementation authorized on 2026-11-06; implemented and locally verified.

## Boundaries

Reuse `SpeakButton`, the shared audio element/subscription, favorites store,
existing feedback classes, and theme tokens. Do not import demo-only components.
Verify the reported feedback gap before choosing a DOM or CSS fix.

## Playback Contract

Inventory learning exposure, stages 2/3, spelling success/failure/skip, recall
reveal, all nine quiz types, and review. Resolve pronunciation from the actual
target item rather than reading a Chinese answer option or an example sentence.
Add optional target metadata to question schemas only if existing fields cannot
represent the target; never break old clients.

Use one cancellable feedback sequence per question: evaluate -> correct/incorrect
SFX -> target pronunciation once -> ready or queued advance. This product
sequence was confirmed on 2026-11-06. Do not insert a fixed pause between steps
or after pronunciation. Continue records at most one advance request and runs
it after completion, with bounded load/playback failure recovery. Do not advance
without a Continue request, so users can read the explanation. Keep a replay
control available without automatically duplicating the initial pronunciation.
Only actual `ended` establishes normal completion; `play()` resolution is not
completion. Unmount, exit, new question, and lightning timeout invalidate the
sequence. Preserve the no-audio-bleed contract.

Self-rated recall pronounces the revealed target without a binary correctness
sound. An early mastery selection waits for that pronunciation before advancing.

Trim the local wrong-answer asset after measurement, retain a short attack
margin, and use a new asset URL. Avoid unrelated changes to correct SFX.

## Favorite Contract

Normalize spelling with the existing dictionary rules. Add a shared word/text
identity bridge to the current store/API contract, preserving phrase identity
and old response fields. UI-only filled stars are insufficient: add, remove,
reload, and list behavior must agree. Choose the narrowest durable backend
reconciliation after checking existing favorites tests; preserve course examples
and dictionary fallback entries, and avoid broad historical deduplication.

## Presentation

Use explicit icon/body layout with non-growing icon and shrinkable text.
Mastery actions keep values 0/1/3/4 and existing semantics; apply outline,
radius, type, focus, and pressed states consistent with current controls.
Place phonetic meaning in submitted feedback. Spelling playback uses an icon
with accessible name/tooltip and shared loading/error state.

## Compatibility and Rollback

API additions remain optional. Keep old audio asset paths available for cached
clients. Do not rewrite saved learning drafts/results. Roll back scoped frontend
changes without deleting newly saved favorites.
