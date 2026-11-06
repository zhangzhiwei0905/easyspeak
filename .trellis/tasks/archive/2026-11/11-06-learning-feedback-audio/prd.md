# 学习反馈、音频与生词收藏一致性

## Goal

Deliver parent requirements R1-R7 with consistent learning feedback and reliable
pronunciation on the React desktop, mobile web, and Capacitor surfaces.

## Evidence

- R1: `web/src/lib/audio.ts:70` maps incorrect feedback to `error.mp3`.
  Read-only FFmpeg silencedetect at -40 dB / 20 ms measured leading silence
  of 0.605465 seconds in the 1.619592-second asset on 2026-11-06.
- R2: Feedback shares `.feedback`, but its containers differ:
  `web/src/pages/LearnSession.tsx:722`, `web/src/pages/QuizPlay.tsx:371`,
  `web/src/pages/Review.tsx:481`; fixed positioning is owned by
  `web/src/styles/motion.css:118`. Exact spacing cause still needs reproduction.
- R3: `web/src/pages/LearnSession.tsx:771` has four mastery levels, including
  the existing fourth "牢固"; `web/src/styles/pages.css:837` uses older controls.
- R4: `backend/app/routers/quiz.py:219` already supplies word meaning in `hint`.
  `web/src/pages/QuizPlay.tsx:387` renders it outside feedback even before answering.
- R5: `web/src/lib/favorites.ts:51` and `:55` check unrelated ID/text sets.
  `backend/app/routers/favorites.py:56` and `:104` also write separate records.
- R6: The spelling branch at `web/src/pages/LearnSession.tsx:791` has no
  pronunciation button before submission.
- R7: `web/src/pages/LearnSession.tsx:466` waits for correct SFX and another
  1000 ms before pronunciation; stage 2/3 submissions only play SFX.
  `web/src/pages/QuizPlay.tsx:131` auto-pronounces listening questions only,
  and `:161` stops playback on advance. Review submission at
  `web/src/pages/Review.tsx:501` only plays SFX.

## Requirements

- R1: Remove measured leading dead air without clipping the audible attack or
  changing the semantic sound; avoid stale cached audio through an asset URL change.
- R2: Align feedback title/icon and subordinate definitions using the existing
  correct word-choice presentation as reference, including long definitions.
- R3: Restyle mastery actions using existing tokens and control conventions;
  preserve all four levels and their scheduling values.
- R4: Put concise meaning immediately below correct phonetic-answer feedback;
  do not show the answer definition prematurely as a separate hint.
- R5: The same normalized spelling must have coherent favorite state between
  dictionary lookup and the course word, including removal, reload, and failure.
  Phrase favorites remain independent; do not conflate unrelated numeric IDs.
- R6: Offer an accessible pronunciation hint before spelling submission without
  filling tiles, revealing spelling, or submitting the answer.
- R7: User-confirmed sequence (2026-11-06): evaluate the answer, play the
  corresponding correct/incorrect SFX, pronounce the actual target phrase or
  word once, then allow advancement. Do not insert a fixed delay between steps
  or after playback. Keep the existing Continue action; an early click queues
  one advance until the sequence completes. Errors/timeouts release the advance,
  and exit cancels pending audio. No automatic advancement without Continue.

## Acceptance Criteria

- [x] AC1/R1: Leading silence is below 50 ms; audible onset is not truncated.
- [x] AC2/R2: Icon-title gap is stable at 360/390/768/1024/1440/1920 px;
  definitions wrap under text, remain left aligned, and never overlap actions.
- [x] AC3/R3: Four mastery actions fit mobile/desktop and both appearances.
- [x] AC4/R4: Correct phonetic answers show meaning inside feedback only once.
- [x] AC5/R5: Dictionary add/remove synchronizes the main word control immediately;
  reverse direction, reload, errors, and same spelling in multiple lessons work.
- [x] AC6/R6: Hint playback leaves spelling tiles and scoring unchanged.
- [x] AC7/R7: Actual media play/ended/error calls are tested for learning stages,
  spelling, review, listening, and non-listening quizzes; fast clicks/Enter cannot
  skip pronunciation or advance twice; exit cannot play stale audio.
- [x] AC8/R7: Both correct and incorrect submissions play SFX before exactly one
  target pronunciation. A queued Continue advances on completion, with no extra
  fixed waiting period; absent Continue, feedback remains available for reading.

## Scope

Preserve the current app design, grading, persistence, and keyboard accessibility.
No paid TTS smoke calls. Legacy WeChat mini-program is a separate implementation;
core shared API changes must remain compatible, but native mini-program UI work
is not assumed from "mobile" without evidence of its use.
