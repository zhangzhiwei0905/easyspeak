# Web Learning Experience Contract

## 1. Scope / Trigger

Applies to the React PWA under `web/`, not the legacy mini-program.
Read this before changing application navigation, responsive shells,
learning persistence, development proxies or PWA behavior.

## 2. Signatures

- Navigation: `/`, `/library`, `/practice/review`, `/practice/quiz`, `/vocab`, `/profile`.
- Independent style preview: `/playful-demo.html` (development server or an
  explicit `EASYSPEAK_DEMO=1` build to `dist-playful`, with PWA disabled).
  Do not import its React tree or CSS into the authenticated main app.
  The preview uses local sample state and local fonts, never application API
  clients, login/draft storage, microphone authorization or paid voice calls.
- Compatibility: `/review` -> `/practice/review`; `/quiz` -> `/practice/quiz`.
- `readDraft(contentId, type): LearnDraft | null`.
- `submitLearningResult(result, post, persist): Promise<void>`.
- `AchievementCelebration({ feedback, variant?: 'default' | 'ceremony', showCheckin?: boolean, awardsOnly?: boolean })`.
- `GET /favorites?type=phrase|word&size=100&page=N` supplies complete favorite entries.
- Existing `POST /learn/progress` and `POST /learn/report` remain separate endpoints.

## 3. Contracts

- 360/390px use bottom navigation, 768/1024px use a 72px rail,
  1440/1920px use a 216px sidebar.
- Standard routes use AppShell. Learning/quiz routes use focus layouts.
  Review sessions hide the shell's primary navigation and remove its inset.
- `experience.css` is loaded after legacy component/page styles. It owns the
  responsive composition; `tokens.css` owns the approved Playful Geometric
  palette (paper/white, graphite outlines, violet actions, mint progress) and
  its dark neutral/pastel counterpart. Local fonts are declared in `fonts.css`
  from `/fonts/playful/`, with system CJK fallbacks.
- Hard offset shadows belong on controls, exercise tools and repeated items,
  not every page section. Corners stay compact. Success/error remain semantic
  colors separate from violet navigation/selection.
- Theme background colors must agree in `tokens.css`, `lib/theme.ts`,
  the first-frame script in `index.html`, and the PWA manifest. Shared TTFs are
  included in the shell's read-only asset precache; changing style must not
  alter service-worker update semantics or native auth initialization.
- Missing/invalid appearance preference defaults to `light`, including the
  first-frame script. `system` is an explicit saved choice. Dark background and
  browser theme color are `#121318`; dark outlines are subdued neutral colors,
  not near-white borders. Keep ghost-button text readable separately from
  filled primary buttons.
- Home uses `DailyReleaseNotice` for the server's `before_release` state.
  Name 09:00 Shanghai explicitly and prohibit check-in before it. Refresh at
  `release_at` and on visibility return after that deadline; do not infer
  release from draft existence or expose future course contents in previews.
  If a locked response arrives after its release deadline, refresh immediately
  once per `release_at` value, without a retry loop. Clock-boundary browser tests
  must pause the clock while remote assets load, then advance it explicitly.
- Phrase, word and standalone phrase details use one bordered `VocabularyCard`
  shell: title, meaning, explanation/usage, then examples. Meaning and usage
  stay visible; only examples are collapsed by default. Ordinary vocab-book
  selection must not force examples open. Entering `/vocab` must not
  auto-select the first row: selection exists only after a row click (or an
  explicit `?item=` deep link), and the desktop detail pane shows an empty
  placeholder otherwise. Keep dictionary/course favorites,
  phonetics and pronunciation in the domain wrappers, not the shared shell.
- Example expansion is layout-stable in two-column contexts. On desktop
  (≥768px `detail-phrases`/`card-grid`, ≥1200px `preview-grid`, ≥860px
  `word-list-card.grid-words`) the expanded `.vocabulary-card__example-list`
  renders as an absolutely positioned overlay below the card (`is-expanded`
  class + elevated z-index, surface background, `--shadow-float`, scrollable
  max height) so sibling cards and later rows never shift. Single-column
  contexts (mobile, vocab detail pane, detail-page word list) keep in-flow
  accordion expansion.
- Theme images share `ThemeCover`: generated lesson image, local fallback
  manifest, generated category asset (`GET /daily/category-image/{category}`),
  then legacy cafe/city image. Native API URLs use `API_BASE`.
- `VocabularyExample` owns English/Chinese text and pronunciation alignment.
  Inside VocabularyCard, examples are unframed and use `showLabel=false` to
  avoid repeated headings or nested boxes. Its pronunciation slot lets isolated
  demos avoid application TTS calls. The demo must reuse the same card shell.
- `/learning-experience-demo.html` is a development-only, standalone local
  preview with in-memory theme and simulated chat. It has no auth, API requests,
  microphone calls or persisted application preferences. Do not import its
  styles/tree into the production app.
- Library date groups are unframed grid items containing a date and its theme
  entries. Do not make each date span every desktop column. Category chips
  scroll within their own strip; keyboard focus must keep later choices usable.
- Quiz summary uses a stable grid. Label the all-time and calendar-week values
  `累计答题` and `本周已答` so their different time ranges are explicit; keep
  the server's totals and weekly percentage unchanged. The Quiz hub does not
  offer a spaced-review prompt or `/review` shortcut, while wrong-answer review
  remains a Quiz action. Below 768px the weekly target spans both columns, so
  its label/numbers cannot collapse into vertical character stacks.
- Fixed action bars must not inherit a transform-based containing block.
  Shared content entrances animate opacity only.
- Drafts expire after 24 hours. Saved result payloads persist separately
  with `progressSaved` and `reportSaved` acknowledgement flags.
- Quiz generation keeps its navbar, actual elapsed seconds, explicit cancellation
  and in-place retry. A monotonically increasing request ID invalidates late
  responses after cancellation, retry, param changes or unmount. Do not claim
  unknown server progress or use `location.reload()` for generation retry.
- `AchievementCelebration` defaults to static feedback for Review/QuizResult.
  Only LearnSession passes `variant="ceremony"`, `showCheckin={false}` and
  `awardsOnly` after both saves. LearnSession owns the single completion mark,
  title, duration and confirmed streak; the title changes in place from
  `学习完成！` to `今日打卡完成` only after both saves AND the report response's
  persisted `dailyCompleted === true`. An explicit false value shows the current
  `短语打卡`/`单词打卡` and guides the learner to the other type; a missing legacy
  value remains `学习完成！`. Missing/false legacy fields never display the daily
  check-in title or streak.
  Do not restore a percentage ring, first-pass copy, a duplicate check-in section
  or a generic achievement card when no award was earned. The completion mark, first-badge bounce and
  sparse particles run once, use current artwork/tier
  metadata, retain earned dialog buttons, and become static without particles
  under reduced motion. Achievement names stay plain text; only artwork opens
  a single achievement detail. Keep exactly one visible `查看成就` button. It
  opens a finite animated summary of every award earned in the current
  completion, including every icon and explanation; do not replace later
  awards with generic check marks. All completion award slots have equal
  responsive sizing (auto-fit 132px columns, 16px gap, 104px artwork); no first
  award full-span override. Mobile wraps remaining awards beside the first two.
  Keep a single award centered. Review's completion check uses a fixed icon box
  rather than a text glyph; see `learning-feedback.md` for audio/layout contracts.
- Favorite search loads every page, then filters locally. Ignore stale
  requests when changing type; preserve the selected item in URL query state.
- Vocabulary input owns local text during IME composition. Do not write URL
  query parameters until `compositionend`; then commit once. Keep clear/tab/
  Back state synchronized. Tests must bubble composition events to React.
- Global search ignores Enter while composing (including native key code 229),
  invalidates stale requests when input is edited/cleared, and treats persisted
  history as optional, untrusted data.
- Expanded phrase content uses explicit, single-tap and keyboard-accessible
  `.word-lookup` buttons through `WordLookupText`. Active learning English uses
  `DoubleClickLookupText`: single click stays inert, while desktop
  (`pointer: fine`) double-click looks up the selected word. Plain learning
  text must not gain permanent link styling or dotted underlines. Both paths
  use the existing word-length contract (1–32 characters). `DictPopup` is
  portalled to `document.body`; keeping it inside animated cards can let content
  intercept its buttons despite its high z-index.
- Theme images share `ThemeCover`: generated lesson image, local fallback
  manifest, generated category asset (`GET /daily/category-image/{category}`),
  then legacy cafe/city image. Native API URLs use `API_BASE`.
- Profile combines existing progress summary, review overview, favorites IDs
  and achievements APIs. Monthly calendar dots mean learning or review, not
  quiz-only activity. Preserve an explicit zero `active_streak_days`; use a
  nullish fallback rather than `active_streak_days || study_streak`.
  The stat group is ordered 连续学习 / 累计学习 / 已掌握 / 累计答题, in two
  columns below 768px and four at/above 768px. Cumulative learning displays
  existing `total_study_days` (learning/review dates, not quiz-only activity),
  without a new API or duplicate subtitle number. Preserve exact large counts
  with shrinkable cells/wrapping, including explicit zero and loading/error states.
- Learning check-in is part of the existing learning flow, not a standalone
  route or manual action. Profile shows the current 7-day ladder from
  `GET /checkin/me`: today outlined, completed days mint, remaining days with
  their minute reward; copy states that a missed day restarts at day 1. The
  ladder is a 7-column compact grid at 360/390px and must not overflow.
- Home shows a separate `本周打卡` strip immediately below `home-kicker`,
  before the lesson card. It is the calendar week from Monday through Sunday
  (derived from the server's `checkin.today`, using UTC date arithmetic), while
  the 7-day reward ladder remains an independent cycle. Render the week as one
  segmented horizontal progress bar, not seven text tiles: completed days are
  mint with a check, today has a primary outline/dot, missed days use a neutral
  dash, and future days stay faded. Keep the seven weekday labels aligned
  beneath the bar and expose the checked count through `role="progressbar"`.
  Show `本周已领 N 分钟` and today's available or credited minutes; do not imply
  that a calendar-week mark is reward-cycle progress or reuse the active-learning
  streak. The strip appears on today's Home view once `/checkin/me` succeeds;
  status cells are anchored to `checkin.today`, so before the 09:00 Shanghai
  business-day boundary it can still show the still-open lesson while the Home
  datebar has moved to the next calendar day. Never align the strip to the
  datebar's date instead. Hide it on historical dates only; a business-day
  mismatch keeps it visible. If `/checkin/me` fails, omit it silently. It has no
  manual check-in button or extra route, stays seven segments on one row at
  360px, and keeps the mint/outline/hint states distinct without themed red for
  missed days.
- The completion receipt appears only when the report was saved AND
  `dailyCompleted === true` AND the server's `check_in.checked_in` is true.
  LearnSession renders `签到奖励 +N 分钟`, the cycle position and tomorrow's
  reward alongside the existing completion mark; Home shows the same confirmed
  amount and a `去对话` link when conversation is enabled. Never show a reward
  from a local draft, a pending save or an absent/false legacy field.
- The receipt and ladder reuse the existing playful-geometric tokens, hard
  outline and mint/success colors. Do not add a second celebration, quota
  history card or manual `签到` button. A failed/unknown check-in status leaves
  the normal completion copy intact.
- Profile exposes a compact entry to `/achievement-wall`, with six preview
  badges using shared `AchievementVisual`. Prioritize an API-unlocked `ultimate`
  in those six slots, with copy `每一份坚持，都汇成了你的光。`; older catalogs keep
  the existing order. The wall gives ultimate its own `终极成就` section.
  Shared visuals/dialogs in `components/Achievements.tsx` also serve
  `achievement-demo.html`, without API, auth or storage dependencies. The demo
  uses in-memory data and must not issue requests or change achievement flags.
- Achievement progress is unknown unless both progress and a positive target
  are finite. A full bar does not imply unlock: `quiz_accuracy` also requires
  at least 20 answers. Keep the API's unlocked flag authoritative.
- Achievements GET backfills historical awards. Activity write endpoints now
  return optional `achievement_feedback` after saving. Never request GET to
  simulate a preview or override backend unlock flags on the client.
- Achievement visuals default to `collection` in Profile and demo; `classic`
  is an internal fallback, not a competing user-facing mode. Artwork lives under
  `/achievements/banana3-20261209/` (19 transparent 512×512 WebP badges generated
  by Nano Banana 3: eight category mappings, sixteen progressive tiers, plus
  `quiz-accuracy.webp`, `comeback.webp`, and `ultimate.webp`, verified via
  `design/achievement-redesign/banana3-20261209/manifest.json`; legacy
  `/achievements/concept-20261106/` artwork is retained on disk for cached and
  rollback clients).
  Tier definitions and family-specific `stageName` values live in
  `lib/achievementTiers.ts`; `quiz_accuracy`, comeback and ultimate are single-tier.
  `ultimate_all` progress counts permanent prerequisite awards (currently 17),
  not metric totals. Its full bar must not override the server's unlocked flag;
  simultaneous last-standard/ultimate feedback uses the existing shared visuals
  and save-before-celebration flow, without extra GET requests.
  Do not restore bronze/gold/diamond/royal naming, metallic ornaments or Roman
  rank markers: the selected product direction is fresh, noncompetitive growth.
- Live streak artwork uses current streak only. Historical unlocked awards
  remain a separate display; switching artwork must never award a milestone.
  Progressively richer illustrations occupy fixed-size slots with object-fit
  contain, not cropped or enlarged layout boxes.
- `readAchievementFeedback(response)` validates optional server feedback;
  `mergeAchievementFeedback` deduplicates award IDs and preserves a daily mark
  across saved learning steps. Old responses with no field stay quiet.
- `SavedLearningResult.achievementFeedback` persists the progress response before
  posting the report. Render it only after progressSaved AND reportSaved.
  `SavedLearningResult.dailyCompleted` persists the report's explicit server boolean;
  it is independent of achievement feedback's activity-day flag.
  Review accumulates feedback until summary; quiz carries it to QuizResult.
  No automatic modal while answering, and no extra GET for celebrations.
- Production collection opens `AchievementDialog` purpose `detail`; earned
  completion feedback uses `earned`, and only the standalone design demo sets
  `previewOnly`. Locked details must not claim a fresh unlock or show confetti.
- Icon source and reproducible platform generation:
  `design/achievement-redesign/fresh/prepare_app_icons.py`. Preserve old files
  before replacement; iOS1024/PWA PNGs have opaque backgrounds, Android adaptive
  foreground stays within its safe circle. Native bundle copying requires a
  mobile build before `cap copy`, never a PWA build.
- `EASYSPEAK_API_TARGET` is an optional server-only development proxy target,
  defaulting to `http://localhost:8000`. Production API prefix remains
  `VITE_API_BASE` or `/api/v1`. Never embed access codes in either.
- Capacitor mobile builds run from the repo root (`npm run build:mobile`,
  env `EASYSPEAK_MOBILE=1`): vite-plugin-pwa is disabled,
  `virtual:pwa-register/react` is aliased to `src/lib/pwa-register-stub.ts`,
  and `VITE_API_BASE` is an absolute URL baked into the bundle. Native shell
  wiring (Android back button, credential mirroring to
  `@capacitor/preferences`) lives in `src/lib/native.ts` and is awaited in
  `main.tsx` before the first render.
- Offline copy uses `__MOBILE_BUILD__`: native builds mention local drafts and
  network-required course loading, never PWA course cache. Web copy may mention
  static cache but not server synchronization. Reconnection never replays writes.
- Frontend-only deployment against an API without `/conversation/token` uses
  `EASYSPEAK_CONVERSATION=0`, which excludes the voice entry/route through
  `__CONVERSATION_ENABLED__`. Default development remains enabled. Never
  deploy unrelated backend voice work solely to satisfy a visual release.
- Static-only release tooling is `deploy/release_web.py`: archive/hash checks,
  versioned staging, missing-resource retention, concurrent-live checks,
  compatible rollback tree and atomic symlink replacement. Do not run the
  legacy `deploy.sh` against the live symlink because it clears static files.
- Login gate (`AccessGate`) is dual-mode: phone + SMS code by default
  (`/auth/sms/send`, `/auth/sms/login`), access-code form behind a toggle.
  `easyspeak_phone` persists in localStorage and mirrors to native storage.
  SMS sessions cannot silently re-login on 401; keep the phone prefilled so
  re-entry costs one code request.
- PWA uses `registerType: prompt`, standalone display, no forced orientation,
  install icons, safe areas and user zoom. Read-only cache is not a write queue.
- Production Nginx reads `~/apps/easyspeak/web`, now a symlink to a versioned
  release under `releases/`. Preserve previous hashed assets for existing clients
  and the backup directory for rollback. Deployment history is in `docs/deployments/`.
- Browser API-isolation tests derive the allowed origin from Playwright
  `baseURL`; do not hardcode a development port, because the same assertions
  run on alternate dev ports and the published bundle.
- Icon paths referenced by branding, HTML and manifest must change when the
  icon changes: production caches `/icons/` for a week. Current selected icon
  family uses `/icons/app-20261103-*.png`; retain old URLs for existing clients.
- Achievement release tooling stages from current server backend code with a
  narrow patch manifest and preserved `.env`, not an upload of all local dirty
  files. New image must pass isolated smoke before activation. Retain previous
  hashed assets on release and both old/new URLs on rollback; see
  `deploy/release_achievements.py` and the2026-11-03 deployment record.
- Exercise pages must call `stopAudio()` at every advance boundary
  (`QuizPlay.next/finish`, LearnSession exposure→quiz, `rateMastery`), so a
  listening narration or card pronunciation never bleeds into the next item.
  Answer feedback first queues Continue through `useAnswerAudio` so the
  correct/incorrect SFX and one target pronunciation finish before that boundary;
  do not add a fixed pause. See `learning-feedback.md`.
- Home labels an incomplete today with real progress `继续学习`; zero progress
  remains `开始学习`. Pending saves, resumable drafts, review and repractice keep
  their more specific labels and priorities.
- Home's check-in reward row belongs to the today-only completed state. Do not
  show it on historical dates, while a draft/pending save exists, or before
  the server confirms `checked_in`. The Profile ladder may load independently
  and silently degrade if that endpoint fails, without blocking the main stats.
- Exposure immediately prefetches the current and next example audio plus the
  next target, at the existing two-request concurrency with URL deduplication.
  A successful prefetch consumes the response body before its done mark; failed
  fetches/body reads remain retryable. Only exposure auto-plays the matching Fish
  example after the target's `ended`; recall reveals remain target-only. A changed
  audio owner, item cleanup, missing example or media error must not chain stale
  playback. Answer-audio rejection/error/abort always releases one queued Continue.
- Letter spelling uses one stable grid track per letter with compact gaps and no
  page overflow at 360/390px; phrase word tiles keep their wrapping layout.
  Review sessions omit the opening `开题时状态` badges while the overview retains
  its two-state memory summary.
- Desktop keyboard: exercise pages mirror their enabled primary button on
  Enter through `ignoreExerciseKey`: ignore IME/keyCode229, repeat, modifiers,
  prevented events, editables and open dialogs; focused buttons/links own native
  Enter. LearnSession has one letter/Backspace/Enter handler including completed
  spelling Continue, so submit and advance cannot both run for the same event.
  Recall reveal never auto-selects a mastery value. Answered states use the
  existing narration queue; see `learning-feedback.md` for details.
- `loginWithPhone(phone, code, { closeGate: false })` defers closing the
  access gate so the success animation can render; the caller then invokes
  the exported `closeGate()`. Default behavior closes the gate immediately.
- `/quiz/generate` defaults cover all 9 question types including
  `phrase_listening_choice` (backend `DEFAULT_QUESTION_TYPES`); the web and
  miniprogram quiz-play both render listening questions.
- Release verification surface: ordinary Settings renders only
  `LATEST_CHANGELOG.version`; the footer appends the live backend version from
  public `/api/v1/health`. The administrator-only "系统设置" tab renders the
  complete `APP_CHANGELOG` from `web/src/lib/changelog.ts` through
  `ChangelogList`. Each release prepends an entry whose version matches the
  backend `APP_VERSION` bump. Verify the ordinary version, the admin entry, and
  live health together. Version-bump sizing (default PATCH +1; MINOR only on explicit
  user request), pre-deploy live-version comparison, and per-deploy mobile OTA
  draft staging (`pending_ota`, awaiting admin-edited release notes and manual
  publish in Admin「热更新发布」) are contracted in
  `.trellis/spec/backend/release-versioning.md`.
- The `/admin` primary navigation is exactly `内容管理`, `用户管理`, and
  `系统设置`. Content owns `内容工作台` / `封面素材`; users own `用户记录` /
  `用户异常` / `兑换码`. Keep these as nested tablists inside the matching
  primary section rather than restoring six top-level tabs. Switching either
  navigation level away from a selected day clears `selectedDate`, so a stale
  `DayEditor` cannot remain mounted under another section. Admin tests scope
  primary-tab assertions to `.admin-tabs--primary` because nested tablists
  share the `role="tab"` interaction contract.
- Content Review defaults to the `active` filter (待审核 + 已审批未发布), with
  exact lifecycle filters still available. Content Library displays formal
  `DailyContent` rows without approval-state filters or a repeated status
  column; keep search, major-theme selection, pagination and editor metadata.
  Legacy `lib_status` / `lib_state` URL parameters are inert, and library
  requests no longer send `state` / `publication_state`. The backend retains
  those library parameters for API compatibility.
- Changelog entry `date` for new releases carries the real activation time to
  the second: `YYYY-MM-DD HH:MM:SS` (Asia/Shanghai), matching the deployment
  record's `YYYYMMDD-HHMMSS` title. Legacy entries predating this rule keep
  their date-only format; never rewrite them. `changelog.spec.ts` pins the
  format on the newest entry.
- A deployment document or Trellis journal is NOT the user-visible changelog.
  Before reporting a release complete, visit Settings in the built/published
  app and assert the newest entry's version, date AND summary match the actual
  shipped changes; also verify its version against live `/api/v1/health`.
  `deploy/verify_mobile_learning_release.mjs` enforces these checks at 390px
  and 1440px. When release evidence asks for changelog content, read it from
  the authenticated administrator surface rather than ordinary Settings.
  Retrospective corrections must retain the actual original release
  version/date, rather than inventing a new backend version.

## 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Invalid or expired local draft | Discard and start a fresh session |
| Progress succeeds, report fails | Keep result and retry report only, including after reload |
| Browser storage fails | Keep in-memory results and show the persistence limitation |
| Review submission fails | Preserve selected answer; do not increment counters until success |
| Favorite mutation fails | Restore previous star state and show a message |
| Audio fails | End playback state and show retry feedback |
| Completion SFX fails or is denied | Fail open; bounded handoff, no extra server writes |
| Quiz completion owner unmounts before response/media ends | Cancel sound and late result navigation |
| Large/zero Profile counts | Preserve exact values; 2/4-column layout without overflow |
| Achievement summary unavailable | Show unknown streak, not a fabricated zero |
| Dialog StrictMode cleanup close arrives after reopening | Ignore the stale close event while the dialog is open |
| Preview selects a later streak milestone | Recommend only a higher target in the same achievement family |
| Empty quiz | Render a usable empty state with a route back |
| Cancelled/superseded quiz generation completes late | Ignore it; keep the recovery view or newest questions |
| Old favorite request completes late | Do not overwrite the current type |
| User is practicing during an available update | Do not offer/reload into the update |

The existing APIs have no idempotency keys. A committed write whose response is
lost cannot be safely distinguished from an uncommitted write; do not promise
exactly-once server delivery.

## 5. Good / Base / Bad Cases

- Good: load 101 favorites, find entry 101, open it on mobile, browser Back returns to results.
- Base: finish both learning saves, then allow navigation to review or Today.
- Bad: a transformed animated card makes a nested fixed footer cover word tiles.
- Bad: clearing review selection before an unsuccessful completion request loses retry context.

## 6. Tests Required

From `web/`: `npm run lint`, `npm run build`, `npm test`.
Playwright mocks API routes in an isolated context and must not mutate production.
Check screenshots and horizontal overflow at all six widths, primary navigation
active state, tile retraction, footer clickability, partial saves, late responses,
audio errors and PNG icon responses.

`tests/achievements.spec.ts` additionally checks preview API isolation, native
dialog Escape/focus restoration, reduced motion, permanent demo collections
after a gap, no duplicate day increments and no unrelated mastery grants.

`tests/achievement-tiers.spec.ts` checks five tier families and every level's
modal, eight category mappings plus sixteen content-distinct illustration files,
collection defaults in Profile, stable slots and accessible stage/target/status
descriptions. Reject competitive naming in the rendered UI.

`tests/achievement-feedback.spec.ts` checks save-before-feedback, partial-save
recovery without repeated progress, per-session merging, old-server compatibility,
actual detail versus preview labels, learning-only finite/reduced-motion ceremony,
current artwork and native/PWA icon dimensions.

`tests/ultimate-achievement.spec.ts` checks the approved Banana 3 WebP manifest
checksum (`design/achievement-redesign/banana3-20261209/manifest.json`), separate ultimate wall section, locked 16/17 progress and 17/17
server-flag authority, six widths, both themes, Escape/focus restoration,
reduced motion, two-save final-standard/ultimate feedback without extra GET,
and earned-ultimate priority in the Profile preview.

`tests/profile.spec.ts` checks four metrics, cumulative-day/quiz separation,
explicit active-streak zero, large exact values, loading/empty/error/refresh
states, six responsive widths in both themes. `tests/completion-polish.spec.ts`
checks equal award slots and Review's centered completion check;
`tests/completion-audio.spec.ts` checks saved-only playback ownership, failures,
late cancellation, history/reload silence and real static asset playback.

`tests/experience.spec.ts` checks generation cancellation, retry without reload,
stale-response isolation, honest elapsed time, build-accurate offline copy and
the single-click/double-click learning lookup split.

`tests/playful-style.spec.ts` covers the real application at all six widths in
both appearances, local fonts, clipped labels, theme metadata, contrast, local
category scrolling, login validation and focused-layout containment.
Playback-order tests must observe actual media `play()` calls, not TTS request
timestamps: prefetch/caching can occur before playback. Prefetch assertions use
the existing `cleanTtsText` URL form, which removes trailing periods.

Wait for lazy images to load before asserting pixels, and disable animations
when saving visual baselines. Viewport emulation is not physical-device PWA,
audio-policy or system-safe-area validation.

## 7. Wrong vs Correct

```css
/* Wrong: changes the fixed footer's containing block. */
.animated-card { transform: translateY(0); }

/* Correct: preserves viewport-relative fixed action positioning. */
@keyframes contentEnter { from { opacity: 0; } to { opacity: 1; } }
.animated-card { animation: contentEnter .2s ease backwards; }
```

```ts
// Wrong: a retry can replay the successfully saved progress.
await Promise.all([saveProgress(), saveReport()])

// Correct: acknowledge each existing endpoint independently.
await submitLearningResult(pendingResult, api.post)
```

```tsx
// Wrong: a cancelled request can overwrite the next generation attempt.
api.post('/quiz/generate', body).then(setQuestions)

// Correct: only the current generation ID may update state.
const requestId = ++loadRequestId.current
api.post('/quiz/generate', body).then((questions) => {
  if (loadRequestId.current === requestId) setQuestions(questions)
})
```

```tsx
// Wrong: a queued StrictMode cleanup event can dismiss a reopened dialog.
<dialog onClose={onClose} />

// Correct: only dismiss React state when the dialog is actually closed.
<dialog onClose={(event) => {
  if (!event.currentTarget.open) onClose()
}} />
```


## Unified activity persistence boundary (2026-11-11)

LearnSession, QuizPlay and Review retain stable v2 contexts, first answers, full
checkpoint/final payloads and independent save acknowledgements before network.
Refresh resumes queue/timer/questions; offline retry never resamples or rewrites
evidence. Old drafts/results are archived, not discarded. Review `再来一轮` archives
the acknowledged round and requests a new identity; unfinished rounds resume.
Retain guarded Enter, post-answer meanings, SFX→target TTS→queued Continue,
cancellation/fail-open, reduced motion and once-only completion after successful
saves. Binary recall replaces four subjective choices. Full shared Profile/Review/
admin/award projection UI remains next child; policy stays disabled pending that
integration and independent acceptance.


## Shared memory presentation (projection v1)

Profile retains four existing stats, two columns below 768px and four from 768px, with explicit zero/nullish handling. Active mastery uses server memory.mastered, plus consolidating/due secondary text; streak and cumulative study days retain formal activity semantics. Quiz-only memory acquisition must not make a course learned. Never recompute phase/counts from old mastery, next_review or browser dates.

Review uses only two state rows, 巩固中/已掌握, with authoritative server counts. Active/frozen responses may include five aggregate `review_schedule` rows for 1/3/7/15/30-day intervals; old/disabled responses omit this region. The overview does not render `MemoryQueue`, item text, filters, task labels or pagination and must not request `/review/queue`. Starting a new round always requests the default due queue. Review sessions omit opening badges entirely rather than presenting a sealed receipt as current mastery. The detailed queue API remains available for other consumers, and a due failure still counts checked rather than passed; correcting now is not promotion or a second due check.

Loading/error must not masquerade as zero; retry is explicit. Frozen capability is read-only. Disabled compatibility merges legacy forgetting+consolidating into 巩固中 but does not invent schedule data. Counts come from the full server projection, never a 50-item page. Long Chinese and multi-digit counts wrap without horizontal overflow and targets retain existing 44px controls. Light/dark tests set `easyspeak_theme` explicitly: a dark OS preference alone intentionally does NOT switch application theme.

`web/tests/memory-projection.spec.ts` covers actual Profile/Review/Quiz routes, current-vs-sealed replay recovery, six widths from 360–1920px and both themes with reduced motion. Existing feedback/audio/achievement tests remain the source for keyboard/audio/modal contracts, not these static screenshots. Browser mocks are not production/provider, human hearing or real-device evidence.
