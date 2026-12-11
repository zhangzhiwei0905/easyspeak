# Learning Feedback and Time

## 1. Scope / Trigger

Applies to React/Capacitor learning, quizzes, review, word favorites,
administrative review controls, and timestamp/date presentation.

## 2. Signatures

- `useAnswerAudio(questionKey, targetText?) -> { start, advance, cancel }`.
- `playAnswerAudio(correct, text, signal) -> Promise<void>` (`ANSWER_SFX_OVERLAP_MS = 450`).
- `playSfx(name, signal?) -> Promise<void>`; names: `correct | wrong | completion`.
- `useCompletionAudio(key: string) -> () => Promise<boolean>`; false means
  scope cancelled, not a provider/media error.
- `ignoreExerciseKey(event: KeyboardEvent): boolean` owns shared shortcut guards.
- `AnswerDetails({ meaning?, explanation?, hint? })` renders trimmed, distinct lines.
- Backend `QuizQuestion.meaning: Optional[str] = None`; frontend `meaning?: string | null`.
- `SpeakButton` owns pronunciation controls including spelling hints.
- `FavoriteStar` accepts optional `word` for course-word identity.
- `formatDateTime(value)` formats known UTC event fields in Shanghai to seconds.
- `todayStr()` and `todayCN()` both represent the Shanghai business date.

## 3. Contracts

- Judge -> matching SFX with target pronunciation cued concurrently -> start
  cued target phrase/word pronunciation at `min(sfxDuration, ANSWER_SFX_OVERLAP_MS)`
  (`450ms` overlap offset) once -> requested next question. The target media
  source must be loaded/cued during the SFX overlap window so `play()` starts
  immediately without a second network/decode stall. Never add a fixed one-second
  pause. Await media `ended` inside `playAnswerAudio`, not `play()` resolution, and
  do not infer playback from prefetch requests.
- Continue is preserved and non-blocking: `useAnswerAudio.advance` immediately
  cancels any in-flight answer SFX/TTS (`controller.abort()` + `stopAudio()`) and
  invokes `action()` so clicking Continue or pressing Enter is never blocked by
  long audio, while the `advancing` mutex prevents synchronous double-advance and
  resets in `finally` to preserve failed-save retries. Without Continue, retain
  feedback.
- Cancel on question change, exit/unmount and lightning timeout; stop audio at
  the actual advance boundary. Failures/blocked autoplay/timeouts must not trap
  the user. Initialize the shared TTS element during the click so iOS gesture
  unlock is registered before asynchronous SFX completion.
- Backend `tts_text` identifies the actual English target for all nine quiz
  types. Do not speak a Chinese meaning option or whole example by accident.
- All nine quiz builders supply canonical `meaning`: `word.meaning` or
  `get_phrase_short_meaning(phrase)`. Review reuses these builders. Contextual
  correct-option text and usage explanation are separate fields, not substitutes
  for the target's general meaning. The optional additive field accepts old/null
  responses without fabricating a definition or changing scoring.
- Submitted feedback in Learn/Review/Quiz shows the target meaning for correct
  and incorrect responses. Learn uses its item; Review may fall back to its
  associated item; Quiz omits absent legacy meaning. `AnswerDetails` trims and
  removes exact duplicate meaning/explanation/hint lines, preserving distinct
  usage notes. Do not reveal a hidden meaning early; meaning-to-English prompts
  still legitimately contain the question's meaning before answering.
- Enter mirrors the enabled primary exercise action, including finished spelling
  Continue, through the existing answer-audio queue. One event must not both
  submit and advance. `ignoreExerciseKey` rejects IME/keyCode 229, repeats,
  modifiers, prevented events, editables and dialogs; focused native buttons,
  links and role-buttons own Enter. Learn has one local letter/Backspace/Enter
  listener. Revealed recall still requires an explicit binary self-report: 还没记住 (0) / 记住了 (4). These transport
  values are not ladder steps or a claim of objective mastery.
- Quiz progress keeps question position and current correct streak, not a
  redundant cumulative `已答对 x 题` label. Scoring and answer payloads stay unchanged.
- Self-rated recall is an explicit remember/not-yet self-report, not an anti-cheat guarantee: pronounce the revealed target
  once without a correct/incorrect sound, and queue an early mastery selection
  until that pronunciation finishes.
- Version SFX filenames when changing audio bytes and explicitly include the
  current files in Vite PWA `includeAssets`; retain old URLs for cached clients.
  Correct SFX uses `/audio/correct-20261110.mp3` (980 ms decoded, 20 ms fade at
  the end), replacing the original 1320 ms sound with a roughly 398 ms quiet
  ending. Its longest ending silence below -40 dB is now about 68 ms. `playAnswerAudio`
  overlaps TTS at `ANSWER_SFX_OVERLAP_MS = 450` (starting during the final chime
  fade on correct, or immediately after shorter wrong SFX ends).
  Wrong SFX remains `/audio/error-20261106.mp3`, with about 20 ms leading silence
  rather than 605 ms and about 25 ms quiet ending.
- Completion SFX is `/audio/completion-20261209.mp3` (`eleven_text_to_sound_v3`
  `v3-01-morning-triumph`, 1.379s, final 70ms fade, mean -16.0 dB / peak -1.7 dB;
  legacy `/audio/completion-20261110.mp3` retained & precached). It is a static generated asset,
  never a runtime ElevenLabs call. Preserve raw generation, secret-free attempt
  provenance/hashes and the exact offline transform. Paid requests require
  explicit authorization per attempt; failures never trigger an automatic retry.
- `useCompletionAudio` owns one promise and abort controller per live scope.
  Learn starts after both progress/report acknowledgements; Review after its
  final successfully saved answer, with a fresh scope for each round. QuizPlay
  awaits bounded playback before route handoff; cancelled playback suppresses
  late navigation. QuizResult/history/reload do not play completion. Partial
  saves/retries remain quiet until success, and obsolete save callbacks cannot
  start audio after scope changes/unmount (including repeated key text).
  Denied/error/stalled media fail open; the existing 3s safety timeout bounds
  handoff. Do not couple completion to rerender, a persisted token, or every
  review item save. Preserve answer narration before this separate session event.
- Feedback uses a fixed-size icon, 10px gap, shrinkable body and left-aligned
  text. It is an in-flow card region, never a viewport-fixed overlay: it must
  not cover answer options or the fixed action bar. Phonetic word meaning
  appears inside submitted feedback, not before it.
- Completion feedback keeps achievement names as plain text. Achievement
  artwork is the detail trigger; exactly one visible `查看成就` action opens a
  summary containing every award from the current completion, all artwork and
  explanations. Multi-award summaries use one finite staggered entrance and
  become static under reduced motion. Award slots use equal auto-fit 132px
  columns with 16px gap and 104px artwork; do not force the first award to span
  the row. Mobile shows adjacent awards and wraps further awards; a single
  award remains centered. Keep the finite first-award animation and detail buttons.
  Review's summary uses a centered 30px Lucide Check in a fixed 60px box,
  not a text glyph whose baseline varies across desktop/mobile fonts.
- Learn completion keeps one result hero: duration, remembered/review counts,
  server-confirmed streak and real awards. Partial saves retain `学习完成！`
  without streak/awards; two acknowledgements plus explicit server
  `daily_completed=true` change that same title to `今日打卡完成` and permit the
  confirmed streak. Explicit `daily_completed=false` instead shows the current
  `短语打卡`/`单词打卡` and a primary action to the other type; only both types
  produce the daily title. Missing legacy values retain `学习完成！` without a
  guessed continuation. `AchievementCelebration` uses `showCheckin={false}` and
  `awardsOnly` here, so daily-only saves do not add a generic awards section.
- Mastery controls retain all four values 0/1/3/4 with current outline/radius/
  focus/shadow tokens. Recall's two self-report buttons use equal, centered
  two-column tracks. Spelling audio hints do not fill tiles or change scores.
- Word favorite state includes normalized spelling across dictionary/course
  views. Preserve phrase identity, roll back only the failed mutation's fields,
  and coalesce in-flight mutations for the same word.
- Event timestamps are UTC-aware or known legacy naive UTC; format them
  explicitly in Asia/Shanghai. Date-only lesson dates use date-only arithmetic,
  not `toISOString().slice(0, 10)` on device-local midnight.
- Admin distinguishes course date, draft creation, job start/finish, review,
  scheduled release and actual release. Native modal review requires a full
  content preview, authenticated publish/reject actions, pending/error states,
  and a reason for rejection/withdrawal.
- No separate generation-record panel on either Content Management or AI Settings.
  Review rows show actual completion/start time for linked jobs, original storage
  time for legacy content, or an honest unavailable value. Detail includes
  start/completion, duration, kind/model where known. Keep migration-created
  draft time separate from legacy original storage time.
- Content Management is a three-view workspace: review, stored library and
  generation exceptions. Show one autofill switch/status in the workspace, not
  gap counts, empty future dates, or a duplicated AI-settings autofill card.
- Review defaults to pending and follows server deadline order. The library
  defaults to ten rows, supports 10/20/50 and persists query/category/state/page/
  size in URL parameters across editor round trips. Own IME text until submit;
  Enter during composition must not submit a search.
- One publication-state vocabulary is shared by library, review and editor:
  `pending` = 未审批, `approved` = 已审批未发布, `published` = 已发布,
  `rejected` = 已驳回, `hidden` = 已隐藏. Do not use bare “公开/未公开” for
  approval. Approved rows show the Shanghai scheduled release. Old
  `state=public|hidden` URLs remain readable but new filters use
  `publication_state`.
- Exception view contains active failed/running tasks only, with target date,
  error/timestamps/model and an explicit retry action. Keep failure detail open
  when retry fails; no real paid generation in browser tests. A failed-count
  badge surfaces unresolved errors without restoring a normal history panel.
- Admin HTTP 422 validation errors are not automatically authentication errors.
- Publication-sensitive PWA API paths (daily/learn/quiz/review/favorites/admin)
  are NetworkOnly. They must not fall back to pre-approval/withdrawal cached data.
  Keep TTS caching separate and include versioned SFX in precache.

## 4. Validation & Error Matrix

| Condition | Behavior |
| --- | --- |
| TTS autoplay rejects | Retry feedback; release queued advance |
| Exit while SFX is playing | Cancel future pronunciation |
| Lightning timeout during feedback | Cancel whole sequence before submission |
| Missing/null legacy quiz meaning | Omit unavailable line; preserve answer/explanation |
| Duplicate meaning/explanation/hint | Render one trimmed exact line |
| Enter while IME/repeating/dialog/editable | No exercise action |
| Finished spelling Enter during narration | Queue one Continue; never double-submit |
| Partial learning save or failed final save | No completion sound until retry succeeds |
| Completion cancelled or save resolves after exit | No new sound or late Quiz result navigation |
| Completion denied/error/stalled | Release flow, at most 3s wait |
| Favorite request fails | Revert its own identity only; keep other successful mutations |
| Missing/invalid timestamp | `-`, never Invalid Date |
| Stale publication attempt | Show backend conflict; keep review open |
| Early approval of future lesson | Show scheduled state and Shanghai release time |

## 5. Good / Base / Bad Cases

- Good: two quick Continue clicks cause one transition after one pronunciation.
- Good: contextual option means a specific usage; feedback separately shows canonical meaning.
- Base: old quiz responses omit meaning and retain their existing explanation.
- Bad: a completion effect reruns on reload, or plays after only one learning save.
- Base: dictionary-save the course word, switch tabs, reload: its star stays filled.
- Bad: using a global favorite snapshot rollback erases a different successful save.
- Bad: chopping the first 16 characters off a UTC timestamp and labeling it local.

## 6. Tests Required

Run frontend lint, build, and Playwright tests. `learning-quality.spec.ts` verifies
target media is cued before SFX ends, actual play/end order,
cancellation/errors, spelling hints, collection sync and six-width feedback
geometry without option/action overlap. `answer-audio-assets.spec.ts` decodes
real MP3 bytes (quiet-ending runs <100 ms) and uses native media playback for
correct/wrong -> word/phrase handoffs with local deterministic WAV narration.
Assert prepared target media, `play()` <100 ms after SFX `ended`, native `playing`
<150 ms after `ended`, no overlap, and one queued advance after narration ends.
Observe `ended` in a capture listener: a later non-capture listener may run
AFTER the promise continuation and produce a false negative gap. Measure quiet
runs in the ending, not only the last quiet suffix: an isolated codec click can
hide a long silent tail. Verify built SW precache includes new and legacy SFX.
`answer-feedback-consistency.spec.ts` covers all nine quiz types, correct/wrong
meaning visibility, exact deduplication and guarded Enter across the three flows.
`backend/tests/test_quiz_answer_meaning.py` asserts all builder payloads,
serialization, old/null compatibility and contextual/general meaning separation.
`completion-polish.spec.ts` covers 1/2/3/5 awards, equal slots/artwork, wrapping,
every detail trigger, one complete summary, Escape/focus, light/dark/reduced motion,
and Review header alignment across six widths. `completion-audio.spec.ts` covers
all saved-flow gates/retries, duplicate/stale callbacks, session resets,
history/reload silence, cancellation and no late Quiz navigation, failed media
and bounded handoff. It also decodes/plays the actual completion MP3 through
`ended`, verifies 1.36–1.43s decoded duration and <160ms quiet suffix, raw/final
provenance hashes, explicit precache and five retained legacy URLs. Offline
`design/achievement-redesign/test_generate_completion_sound.py` must never call
paid services. Machine audio checks do not establish subjective quality/vocals.
`achievement-feedback.spec.ts` verifies
the single completion summary and multi-award content. `publishing-ui.spec.ts`
covers administrator
review/withdrawal presentation, exact timestamps, desktop/mobile modal layout
and Shanghai dates under UTC/Shanghai/Los_Angeles browser contexts.
`admin-workspace.spec.ts` verifies switch persistence/failure, no gap UI, paging,
search/IME, theme/status filters, editor recovery, retry failures/resolution,
and four viewport widths in both appearances.

Set `EASYSPEAK_SCREENSHOT_DIR` to a temporary directory for full test runs when
existing design screenshots contain user changes. Real device audio policies
and PostgreSQL deployment must be validated separately from browser emulation.
`EASYSPEAK_TEST_ORIGIN` can target a published frontend bundle; business API
fixtures remain mandatory, and Playwright blocks service workers so they cannot
bypass those fixtures and accidentally send test writes to production.

## 7. Wrong vs Correct

```ts
// Wrong: advance interrupts pronunciation that has not even started.
setTimeout(() => speak(target), 1000)
nextQuestion()

// Correct: one cancellable sequence owns audio and requested advancement.
answerAudio.start(correct, target)
void answerAudio.advance(nextQuestion)
```

```ts
// Wrong: playback tied to render/history, before both acknowledgements.
useEffect(() => { void playSfx('completion') }, [result])

// Correct: the live saved session owns one cancellable completion.
await submitLearningResult(pendingResult, api.post)
void playCompletion()
```


## Unified activity evidence and durable saves (2026-11-11)

- `memoryActivity.ts` owns subject-scoped v2 identities, immutable first answers,
  assistance markers, negative checkpoints and final receipt-reference envelopes.
  Save the full request before sending; uncertain/offline retries use exactly the
  same identity/payload. Refresh restores issued questions, not a newly sampled set.
- Learn stage 2/3 first failures survive retry and final remember. Stage 4 spelling
  uses actual first text; recall is explicit boolean self-report. Normal exposure,
  listening, pronunciation and post-answer meaning are not scored hints.
- An early failure checkpoint is not completed Learn/Quiz/Review history and must
  not trigger victory. Learn progress/report are independently durable acks; both
  must succeed before completion audio. Quiz-only never invents formal study days.
- Never silently delete old drafts: retain legacy/sessionless recovery and archive
  old payloads before replacing identities. Exact acknowledged final saves may be
  quietly recovered after refresh; do not replay their ceremony.
- Backend results distinguish immutable `accepted` receipt state and versioned
  `current`; stale replay must not replace a newer projection. Full shared profile,
  awards and progress projection remains the next experience task, not this adapter.


### Memory snapshot and truthful completion copy

Review sessions omit opening memory badges; the overview uses the authoritative current projection instead. Spaced Review (`Review.tsx`) is stateless across exits/reloads: it clears legacy `review` / `request:review` local draft keys, never shows「继续复习」, groups each item's stages contiguously (`itemOrder` + `stageIndex`), immediately submits `/review/complete` once all stages of an item finish (retaining an in-session `重试保存` retry body on failure), and exiting halfway returns to overview where「开始复习」always pulls the live remaining due queue from `/review/due`. Finishing the final item plays the same `/audio/completion-20261209.mp3` completion SFX as daily check-in (`LearnSession`). Accepted receipt state is immutable history; it must never overwrite a newer current state. On capability_refresh, refresh authoritative overview/queue and show the version-refresh notice. A practice round with all answers right is 本轮全对, not automatically 完全掌握. Memory-policy disabled compatibility retains old self-rating copy. Completion sound/awards remain gated by acknowledged final save.
