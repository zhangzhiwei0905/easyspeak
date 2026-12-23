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
  polling, candidate editing, per-question review and explicit batch review.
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
- Stopping recording immediately uploads one attempt. Learners may also switch to `文字输入` mode (cancelling/releasing any warm mic session) to submit typed English text with `Ctrl/⌘ + Enter` or the submit button; text mode persists across sentences in the round and uses the same feedback, playback, and idempotency flow. Permission, upload, STT, evaluator and playback failures remain retryable without advancing.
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
  polling, tracks jobs separately by category and can start another category
  while existing category jobs continue. Each selected category shows its own
  staged progress bar with live percentage updates, shows terminal errors and
  exposes retry only for failed jobs. The progress bar is synchronized UI
  feedback, not a promise of token-level LLM streaming.
- Admin candidates show Chinese text, intent, references, key language,
  difficulty, subscene tags, register, review status, source job and timestamps.
  Editing published/rejected content returns it to pending. Rejection requires
  a reason before the request is sent.
- Pending candidates can be selected individually or with a current-page
  select-all control. Batch publish and batch reject use one atomic API request;
  batch reject requires one shared reason. Generated candidates are never
  published automatically and a batch action runs only after explicit admin
  selection. The UI sends at most the 20 pending rows visible on one page.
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
| Batch rejection without shared reason | Inline validation; no batch request |
| No batch selection | Disable batch publish/reject actions |
| Batch API returns conflict/not found | Keep the page usable and show the server message |
| Viewport 360/390/768/1024/1440/1920 | No horizontal overflow or covered actions |

## 5. Good / Base / Bad Cases

- Good: a preparing category is visible with `题库 19/20`; publishing the 20th
  candidate makes its start action available on the next refresh.
- Good: an administrator starts a 20-candidate job, works in another category,
  returns to see a moving progress bar, edits one candidate, selects the page's
  pending rows and batch publishes them.
- Base: a learner records a sentence, sees feedback, re-records without progress
  change, then explicitly advances.
- Bad: show only available categories, let a preparing row issue a start
  request, auto-publish generated candidates, submit batch review without an
  explicit admin action, or hardcode the old hotel title in the summary.

## 6. Tests Required

- `web/tests/speaking.spec.ts` uses real routes and recorder state while mocking
  only microphone/API boundaries. It covers ten categories, preparing labels,
  progress counts, immediate feedback, playback, auth replay, same-category
  continuation, legacy summary and six-width overflow.
- `web/tests/admin-speaking.spec.ts` covers all categories and thresholds,
  asynchronous generation polling and progress updates, failed-job retry,
  editing/publishing, batch selection/publish/reject, rejection validation and
  six-width layout.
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
// Wrong: publish generated candidates immediately after generation.
await adminApi.post(`/admin/speaking/categories/${key}/publish-all`, {})

// Correct: after explicit admin selection, review all selected rows atomically.
await adminApi.post('/admin/speaking/questions/batch-review', {
  ids: selectedIds,
  action: 'publish',
})
```
