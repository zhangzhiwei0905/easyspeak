# Category Translation Speaking Practice UI

## 1. Scope / Trigger

Applies to `/practice/speaking`, `/practice/speaking/:sessionId`, the
`useSpeakingRecorder` lifecycle, speaking API uploads/playback, the
`__SPEAKING_ENABLED__` build switch and the administrator speaking question
bank. The experience is transcript-based translation practice, not realtime
conversation or pronunciation scoring.

## 2. Signatures

- `Speaking` category hub and `SpeakingSessionPage` practice/summary page.
- `useSpeakingRecorder({onComplete, maxDurationMs})`.
- `api.postForm<T>(path, form)` and `api.postAudio(path, body)`.
- `SummaryPanel` receives the frozen category title and supports
  `继续练本类 10 句` and `返回主题列表`.
- `AdminSpeakingWorkspace` owns category summary, filters, pagination, AI job
  polling, candidate editing and per-question publish/reject/disable.
- Build switch: `EASYSPEAK_SPEAKING=1` sets `__SPEAKING_ENABLED__`.

## 3. Contracts

- The route and practice-tab entry are emitted only when
  `__SPEAKING_ENABLED__` is true. A default build must tree-shake the speaking
  route and copy.
- The hub renders all ten canonical categories. Each row shows the category
  description, `已练 X / 题库 Y`, `新题剩余 N` and whether 20 prompts are
  required. `preparing` and `service_unavailable` rows cannot start a session.
- Starting uses only `{category_key}`. The UI must not add a difficulty or
  subscene selection step; the server mixes both into each round.
- The recorder starts only after user action, selects a supported browser MIME
  type, stops at 30 seconds, stops tracks on cleanup and keeps the audio Blob in
  memory only.
- Stopping recording immediately uploads one attempt. Permission, upload, STT,
  evaluator and playback failures remain retryable without advancing.
- `api.postForm` and `api.postAudio` use the same Bearer injection, auth
  revision invalidation and one-time silent re-login/retry path as ordinary API
  calls.
- Feedback shows the transcript, score dimensions, diagnoses,
  corrected/natural variants and server-scoped playback buttons. Expression
  flow is labeled as text-based; no UI copy may claim pronunciation or
  acoustic-fluency scoring.
- Desktop action controls stay below feedback in normal flow. Sticky action
  positioning is mobile-only (`<=767px`) and must not cover desktop feedback.
- The summary title comes from this session's frozen category snapshot. New
  sessions continue the same category; old legacy summaries remain readable
  and may only return to the category list.
- Admin category tabs always show all ten categories and their pending and
  published counts. Generation is asynchronous: the page remains usable while
  polling, shows terminal errors and exposes retry only for failed jobs.
- Admin candidates show Chinese text, intent, references, key language,
  difficulty, subscene tags, register, review status, source job and timestamps.
  Editing published/rejected content returns it to pending. Rejection requires
  a reason before the request is sent.
- AI generation has no batch-publish action. Each candidate must be opened,
  edited if needed and published individually.
- Playback stops on re-record, advance, summary, error and unmount. Object URLs
  are revoked after use.
- Font sizes use fixed responsive values and breakpoints, not viewport-width
  font scaling.

## 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Feature build flag off | No route, navigation entry or speaking request |
| Preparing category | Disabled row with `题库准备中` and published/required count |
| Service unavailable | Keep category list visible; disable start with retryable status |
| Microphone denied/no device | Specific recoverable message on the same prompt |
| Empty or unsupported recording | Stay on the same prompt; no advance |
| Upload returns 401 | One silent re-login and one FormData replay |
| Upload returns `409 attempt_in_progress` | Keep pending audio and retry later |
| Evaluation/TTS failure | Preserve prompt and saved attempt; offer retry |
| Completed session with failed summary | Render deterministic score; offer summary retry |
| AI job failed | Show sanitized error and retry icon; keep candidate list usable |
| Reject without reason | Inline validation; no PUT/POST review request |
| Viewport 360/390/768/1024/1440/1920 | No horizontal overflow or covered actions |

## 5. Good / Base / Bad Cases

- Good: a preparing category is visible with `题库 19/20`; publishing the 20th
  candidate makes its start action available on the next refresh.
- Good: an administrator starts a 20-candidate job, works in another category,
  returns to see progress, edits one candidate and publishes each approved one.
- Base: a learner records a sentence, sees feedback, re-records without progress
  change, then explicitly advances.
- Bad: show only available categories, let a preparing row issue a start
  request, let a batch approval publish unreviewed candidates, or hardcode the
  old hotel title in the summary.

## 6. Tests Required

- `web/tests/speaking.spec.ts` uses real routes and recorder state while mocking
  only microphone/API boundaries. It covers ten categories, preparing labels,
  progress counts, immediate feedback, playback, auth replay, same-category
  continuation, legacy summary and six-width overflow.
- `web/tests/admin-speaking.spec.ts` covers all categories and thresholds,
  asynchronous generation polling, failed-job retry, editing/publishing,
  rejection validation and six-width layout.
- Run:

```bash
cd web
npm run lint
EASYSPEAK_SPEAKING=1 npm run build
EASYSPEAK_SPEAKING=0 npm run build
npx playwright test tests/speaking.spec.ts tests/admin-speaking.spec.ts
npx playwright test
```

Browser tests prove layout and interaction wiring, not physical microphone,
Safari audio or provider quality.

## 7. Wrong vs Correct

```tsx
// Wrong: filter preparing categories out of the hub.
categories.filter((item) => item.available).map(renderCategory)

// Correct: keep all ten visible and disable only the start action.
categories.map((item) => (
  <CategoryRow category={item} disabled={item.status !== 'available'} />
))
```

```tsx
// Wrong: approve a whole generated batch.
await adminApi.post(`/admin/speaking/categories/${key}/publish-all`, {})

// Correct: save and publish one reviewed candidate.
await adminApi.put(`/admin/speaking/questions/${question.id}`, edited)
await adminApi.post(`/admin/speaking/questions/${question.id}/publish`, {})
```
