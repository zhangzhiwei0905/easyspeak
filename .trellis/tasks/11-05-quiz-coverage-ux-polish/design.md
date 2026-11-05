# Design

## D1. Question-type coverage (backend + copy)

Single-line change with wide reach: add `"phrase_listening_choice"` to
`DEFAULT_QUESTION_TYPES` in `backend/app/routers/quiz.py`. Everything
downstream already handles it:

- `_build_candidates` / `_question_from_item` / `_rebuild_with_distractors` /
  `_fallback_pool_for_question` / `_question_target_language` /
  `_get_question_meta` / `_quiz_type_to_item_info` all enumerate it.
- `/quiz/themes` and `/quiz/categories` already count listening questions, so
  advertised counts finally match what can be served.
- `QuizPlay.tsx` renders `listening_choice` (audio-area + replay button) and
  speaks the text after submit; `quizTypeMeta` labels it.

Consequences accepted: wrong-review now also serves listening misses
(`_get_question_meta` handles it); the weakness-weighted sampler treats it as
a first-class type (default weight 3.0 until history exists). Balance target
stays 60/40 phrase/word, and `_interleave_by_type` avoids same-type runs.

Copy: `Quiz.tsx` lightning card tags become「混合题型 · 听音选义 · 排序拼写」
style so the card doesn't advertise only 3 of 9 types (exact wording at
implementation, keep it short).

## D2. Wrong-answer recap restyle (`QuizResult.tsx` + CSS)

Replace the bare row inside `.wrong-item` with the established vocabulary:

```
.wrong-item (card, rises in)
 ├─ .wrong-item__head: .type-badge (quizTypeMeta label) + X icon
 ├─ .wrong-item__prompt  (existing prompt text, weight 600)
 ├─ .wrong-item__answers (two chip rows):
 │     你的答案 → .ans-chip--bad  (error tint, line-through when non-empty)
 │     正确答案 → .ans-chip--ok   (success tint)
 └─ .wrong-item__hint    (existing .hint treatment, bordered top)
```

- Styles go in `pages.css` next to the existing `.wrong-item` block; the
  `experience.css` override line (borderless, bottom-border list) is kept and
  extended only if needed so the desktop composition still reads as a list.
  Chips reuse semantic tokens (`--color-success/--color-error`, `--tint-*`)
  and hard-offset shadows per the web-experience contract.
- React key becomes `` `${w.question_type}:${w.question_id}` `` — one round
  can contain the same item under two different types
  (`_build_questions_from_candidates` dedupes by `(type, id)`), and the old
  `question_id`-only key would collide.
- Empty user answer renders 「未作答」 as today.

## D3. Login success animation (`AccessGate.tsx`, `auth.ts`)

`loginWithPhone(phone, code)` currently calls `notify(false)` synchronously,
unmounting the gate before any success state can render. Change:

- `auth.ts`: `loginWithPhone(phone, code, opts?: { closeGate?: boolean })` —
  when `closeGate === false`, skip `notify(false)`; export a new
  `closeGate()` that callers invoke to dismiss the gate. Default behavior
  (silent callers, future callers) unchanged.
- `AccessGate.tsx`: on success set `success` state and render a success
  overlay instead of the form: circular badge with an SVG check whose stroke
  draws in (`stroke-dashoffset` transition, ~0.4s) inside a hard-offset
  shadow card, text 「登录成功」, subtle `pop-in` scale. After ~900ms call
  `closeGate()`; overlay unmounts with the gate. Keep the button in a
  success/disabled state as fallback visual while the overlay shows.
- Failure path untouched. `storage.setPhone/setToken` already happen inside
  `loginWithPhone`, so the app is fully authenticated before the animation
  plays; no race with bootstrapping requests is introduced by the short delay
  (App renders authenticated tree only after gate closes).

## D4. Enter-to-continue (QuizPlay.tsx, LearnSession.tsx)

Shared pattern: one `keydown` listener per page (window-level, `keydown`),
guarding `e.key === 'Enter'` without modifier keys, ignoring events when
`e.target` is `input/textarea/select` or `isContentEditable`, and when a
`Confirm` dialog is mounted (`confirmExit`).

- QuizPlay: not submitted → `submit()`; submitted → `next()`; on
  `saveError`/timer-end → `finish()` re-submit. The handler must see fresh
  state, so register it with the render-scoped closure (effect deps on the
  same values the buttons use) or read refs — implementation detail, but the
  disabled-button conditions (`!selectedKey`, `!reorderDone`, `saving`,
  `finished.current`, `remaining === 0` for answering) must be re-checked
  inside the handler so Enter never triggers a disabled action.
- LearnSession: exposure phase → the 继续 button action, only when
  `exposureReady`; quiz phase → `submitted ? nextQuiz() : submitQuiz()`, only
  when `selectedKey` set (submit) — mirrors the button's `disabled` logic.
  Stage-4 letter-select already has its own Enter handler; do not add a
  second one for that subtree.
- No visible hint text on mobile; the keyboard affordance is desktop-only
  behavior and stays silent (existing letter-select hint already teaches the
  pattern).

## D5. Stop audio on advance (`audio.ts` consumers)

`stopAudio()` already pauses the shared TTS element and clears
`playing/loading`. Call it at every advance boundary:

- `QuizPlay.next()` — covers 下一题 and 查看结果 (before `finish()`).
- `QuizPlay.finish()` timer path — the `remaining === 0` effect calls
  `finish()`; stopping inside `finish()` covers auto-submit too.
- `LearnSession`: exposure→quiz transition (last 曝光 继续) and
  `rateMastery()` advance — a flip-card SpeakButton narration or exposure
  auto-speak can still be sounding when the user moves on. Within-exposure
  advances don't need it (`speak()` pauses the element before swapping src),
  but calling it there too is harmless and keeps the rule uniform: advancing
  stops audio.

The delayed follow-read in `checkWordSelect` is already guarded by
`recallSeq`; no change needed there.

## Risks / compatibility

- Adding listening to defaults changes the mix of existing quizzes (intended).
  Backend tests that assert exact type sets may need updating — run
  `pytest tests/test_review_quiz.py tests/test_distractor_upgrade.py` and the
  cross-endpoint smoke test.
- `closeGate` opt-in keeps `silentRelogin` / `ensureAuth` semantics intact.
- Enter handlers must not break the existing letter-select keyboard flow
  (two listeners could double-fire); scope selectors so only one handles any
  given Enter (letter-select handler returns early when its subtree is
  active; page-level handler must no-op during recall letter_select).
- Concurrent-task safety: edits touch files also modified by
  `11-05-mobile-learning-quality` (QuizPlay/QuizResult were NOT in its git
  status list; `audio.ts`/`AccessGate.tsx` are in it). Re-read each file
  immediately before editing; append changes, never rewrite hunks blindly.
