# 技术设计

## System Boundary

- Backend: FastAPI routers `daily` and `quiz`, Pydantic response schemas,
  publication utility, distractor cache integration.
- Frontend: React PWA `Home`, `Conversation`, `PhraseCard`, `WordRow`,
  shared vocabulary example component, theme tokens and page CSS.
- Verification: backend publication regression test plus focused Playwright
  coverage. PWA cache behavior remains NetworkOnly for publication-sensitive APIs.

## 1. 09:00 Release State

`TodayResponse` gains:

```json
{
  "availability": "before_release",
  "release_at": "2026-11-06T01:00:00+00:00"
}
```

Values:

- `available`: content is present and public.
- `before_release`: requested today is after `visible_before(now)` because the
  Shanghai clock has not reached 09:00.
- `unavailable`: release boundary has passed and no public content exists.

The backend computes both `visible_before` and `release_time` from one injected
clock path. Frontend formatting converts UTC `release_at` to Shanghai text.
The lock card is intentionally rendered only for the current date; historical
date requests keep existing date navigation behavior.

## 2. Quiz Publication Gate

The quiz item pools are produced by the existing `public_item` predicate, which
requires public status and `date <= visible_before()`. This task adds:

- Category/theme metadata remains sourced only from `public_filters()`.
- Requested content IDs are already intersected with the public item query;
  regression tests pin this behavior for future/hidden IDs.
- Distractor generation/cache reads receive `allowed_pool`, the exact published
  candidate strings available to the current question type. AI and cached
  output are filtered against this pool before use. Fallback output is also
  limited to the same pool.
- Submission and wrong-review reconstruction already re-check `public_item`;
  tests ensure a content becoming hidden after generation cannot be submitted.

Tradeoff: a very small published pool may produce fewer than three distractors.
In that case the question builder skips the item instead of filling from an
unpublished or fabricated source.

## 3. Theme Contract

`getThemePreference()` defaults to `light` when local storage has no valid
preference. The first-frame script independently defaults to light for logged-in
and logged-out first paint. `system` remains an explicit user choice.

Dark tokens are revised as a restrained layered neutral palette:

- background/sidebar are the lowest layers;
- surface/card use small luminance separation;
- borders become neutral mid-contrast rather than near-white outlines;
- hard offset shadows are softened and no longer dominate every control;
- purple remains an accent, not the background across the page.

Dark-only overrides target legacy high-contrast components such as covers,
active nav and pressed cards, without conditionally replacing component trees.

## 4. Conversation Layout

The page becomes a viewport-bounded flex column:

```text
conversation-page (100dvh, overflow hidden)
  PageHeader (fixed in flow)
  status card (fixed in flow)
  optional error (fixed in flow)
  transcript (flex: 1; min-height: 0; overflow-y: auto)
  actions + note (fixed in flow)
```

The transcript owns region and content refs. A `useLayoutEffect` keyed by
transcript content sets `scrollTop = scrollHeight`; ResizeObserver follows
late font/layout/viewport changes without scrolling the document. Live updates keep
`aria-live="polite"` and deduplicate transcript events by role/id.

## 5. Shared Vocabulary Detail

The user's follow-up review requires one complete bordered card, not just
matching inner examples. `VocabularyCard` is the shared presentational shell
for production phrases, words, standalone phrase detail and the isolated demo.

Reading order: title/actions (with optional phonetic metadata), Chinese
meaning, explanation/usage, examples disclosure, optional source metadata.
Explanation and usage are always visible. Only example content is collapsed
by default; opening or closing it must not hide the meaning or usage.

`VocabularyExample` renders English/Chinese text and the pronunciation button.
Inside a VocabularyCard it is unframed, so the card has only one outer border.
Its `showLabel=false` avoids repeating the section's example heading.

PhraseCard retains lookup, favorites and audio behavior. WordRow retains
dictionary/course favorite identity, phonetics and UK/US pronunciation.
Context meanings stay in usage; context example sentences join the collapsed
example list. Ordinary vocab-book selection no longer opens examples by default.

## 6. Isolated Preview

`/learning-experience-demo.html?theme=dark` has an independent React entry.
Its theme is in-memory; its examples use browser speech only after an explicit
click. Chat buttons append sample messages and do not start the SDK. No API,
auth, storage mutations, microphone requests or paid providers are used.

## Working Tree Incident

The first broad Playwright run did not set `EASYSPEAK_SCREENSHOT_DIR` and
refreshed tracked screenshots, including paths already dirty at task start.
The original uncommitted binary bytes were not backed up, so they cannot be
reliably reconstructed. No snapshot restoration was performed. All later full
runs set both the screenshot directory and Playwright output under `/private/tmp`.
Keep these image diffs out of any source commit and review with the user.

## Compatibility / Rollback

- New response fields are optional/defaulted for old frontend clients.
- No database migration is required.
- Rollback is a code-only revert; publication data and learning records are not
  rewritten.
- Existing test IDs and component class names are retained where practical.

## Verification

- `backend/.venv/bin/python -m unittest backend.tests.test_publication_quality`
- focused quiz tests for future IDs and allowed distractor pool
- `cd web && npm run lint && npm run build`
- focused Playwright tests for home lock state, appearance, conversation scroll,
  vocabulary detail, plus responsive screenshots at six widths
- manual screenshot review of light/dark demo
