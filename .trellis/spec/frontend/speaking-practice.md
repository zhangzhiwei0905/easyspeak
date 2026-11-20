# Scenario Translation Speaking Practice UI

## 1. Scope / Trigger

Applies to `/practice/speaking`, `/practice/speaking/:sessionId`,
`useSpeakingRecorder`, speaking API uploads/playback and the
`__SPEAKING_ENABLED__` build switch. The experience is transcript-based
translation practice, not a realtime conversation or pronunciation test.

## 2. Signatures

- `Speaking` scene hub and `SpeakingSessionPage` practice/summary page.
- `useSpeakingRecorder({onComplete, maxDurationMs})`.
- `api.postForm<T>(path, form)` and `api.postAudio(path, body)`.
- `SummaryPanel` receives `sceneTitle` from the frozen session scene.
- Build switch: `EASYSPEAK_SPEAKING=1` sets `__SPEAKING_ENABLED__`.

## 3. Contracts

- The route and practice-tab entry are emitted only when
  `__SPEAKING_ENABLED__` is true. A default build must tree-shake the speaking
  route and copy.
- The recorder starts only after a user action, selects a supported browser
  MIME type, stops at 30 seconds, stops tracks on cleanup and keeps the audio
  Blob in memory only.
- Stopping recording immediately uploads one attempt. Permission, upload, STT,
  evaluator and playback failures remain retryable without advancing.
- `api.postForm` and `api.postAudio` use the same Bearer injection, auth-revision
  invalidation and one-time silent re-login/retry path as ordinary API calls.
- The feedback page shows the transcript, score dimensions, diagnoses,
  corrected/natural variants and server-scoped playback buttons. Expression
  flow is labeled as text-based.
- Desktop action controls are below the feedback content in normal flow.
  Sticky action positioning is mobile-only (`<=767px`), so it cannot cover
  desktop feedback.
- Summary title comes from `session.scene.title`; never hardcode the hotel scene.
- Playback stops on re-record, advance, summary, error and unmount. Blob URLs are
  revoked after use.
- Font sizes use fixed responsive values and breakpoints, not viewport-width
  font scaling.

## 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Feature build flag off | No route, navigation entry or speaking request |
| Microphone permission denied or no device | Specific recoverable message |
| Recorder unsupported or empty blob | Stay on the same prompt with retry |
| Upload returns 401 | Attempt one silent re-login and replay the FormData once |
| Upload returns `409 attempt_in_progress` | Keep pending recording and retry later; do not advance |
| Evaluation/TTS failure | Preserve current prompt and saved attempt; show retry |
| Completed session with failed summary | Render deterministic score and recap; offer summary retry |
| Viewport 360/390/768/1024/1440/1920 | No horizontal overflow; desktop actions do not overlap feedback |

## 5. Good / Base / Bad Cases

- Good: an expired token returns 401 on audio upload, the page silently logs in,
  replays the same attempt ID once and renders feedback.
- Base: the learner records a sentence, sees feedback, re-records without a
  progress change, then explicitly advances.
- Bad: use browser speech recognition, let a desktop sticky footer cover the
  diagnosis card, hardcode a scene title, or keep an Object URL after playback.

## 6. Tests Required

- `web/tests/speaking.spec.ts` uses real React routes and recorder state while
  mocking only the microphone/API boundary.
- Assert immediate feedback, playback request, advance, dynamic summary title,
  silent auth replay, desktop feedback/action separation and six-width overflow.
- `npm run lint`; build with the flag on and off; full Playwright must remain
  green. Browser tests do not prove physical microphone or Safari audio quality.

## 7. Wrong vs Correct

```tsx
// Wrong: the summary name follows the first scene, not this session.
<h1>Hotel check-in</h1>

// Correct: render the frozen scene snapshot owned by this session.
<h1>{session.scene.title}</h1>
```

