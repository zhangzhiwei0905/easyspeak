# Demo Technical Design

## Status

Independent demo delivered and approved. On 2026-11-05 the user approved local
restyling of the real application. No deployment or data mutation is authorized.

## Boundaries

Use React/Vite and handwritten CSS. Follow the independent achievement-demo
precedent instead of introducing a route in the authenticated App tree.

Entry: `web/playful-demo.html`, with isolated `App.tsx`, `Learning.tsx`,
`controls.tsx`, and a bootstrap under `web/src/demo/playful/`.
Vite includes this HTML only for `EASYSPEAK_DEMO=1`; output is `dist-playful`,
PWA is disabled for that build, and the main/native build keeps its own entry.

Do not import App, main.tsx, auth/API/persistence/native initialization, or
production theme initialization. Do not load demo CSS into the main app.

## Data And Interactions

Use in-memory sample records containing representative Chinese/English
learning content. Reuse pure components only after checking for API, audio,
favorites, storage, and authentication side effects.

Local state owns view selection, selected answer, feedback, completion, and
reset. No real achievement grants. Voice entries may show a clearly identified
preview but never request microphone permissions or call ElevenLabs.

## Visual System

Use `style-reference.md`; scope selectors and tokens to a dedicated demo root.
Use verified font assets and readable CJK fallbacks. Existing photos may be
reused where their subjects fit the content. Any new generated bitmaps follow
the configured imagegen-relay workflow.

Mobile prioritizes the next action and readable exercise content. Desktop
uses navigation and supporting information without stretching a mobile column
or introducing an oversized decorative hero.

## Stitch Workflow

1. Verify tools with project listing.
2. Select/create an EasySpeak demo project; preserve unrelated designs.
3. Present the proposed design-system summary and obtain confirmation.
4. Upload/create the confirmed system, then generate Today, Learning, and
   Practice with product-specific structural prompts.
5. Inspect and surface Stitch descriptions/suggestions; refine targeted issues.
6. Preserve screenshots, HTML, prompts, and identifiers in a dedicated design
   directory without credentials before translating the selected design.

## Verification And Rollback

Use an isolated browser context and record requests to verify API isolation.
Check six widths, keyboard focus, reduced motion, feedback, completion, long
English content, and Chinese statistics.

Rollback removes only newly introduced demo files/assets. Never revert
unrelated working-tree changes.

After approval, prepare a separate rollout plan covering draft recovery,
independent saves, route compatibility, dark mode, native safe areas, and
achievement rules.

## Approved Application Integration

The real app retains `App.tsx` and all functional routes. Its existing
`tokens.css` owns light/dark palette, semantic colors, typography and offsets.
`experience.css` remains the responsive composition owner: update its existing
rules instead of importing the demo stylesheet or layering a competing shell.
Page-specific CSS handles Profile, achievement wall and Conversation.

Copy the already licensed local font assets to `/fonts/playful/`; both demo
and main app may share font resources, never React state or demo CSS.
Include local TTFs in the read-only PWA shell cache. Update HTML, runtime
theme metadata and manifest colors consistently without modifying service
worker update semantics, auth storage or native initialization.

Shared controls receive stable outlines, small-radius corners, hard offsets,
visible focus and pressed feedback. Only repeated items and framed exercise
tools are cards; regular sections stay unframed. Motion must not transform
an ancestor of a fixed footer or feedback panel.

Preserve API and persistence modules unchanged. JSX edits are limited to
semantic layout classes, accessible labels and navigation presentation.
Quiz summary uses a real grid; the weekly goal spans a readable row on
narrow screens. Library category strip scrolls locally rather than causing
document overflow or hiding controls.

## Integration Verification

Add a real-app style suite using the existing mockApp fixtures, not real
accounts. Check page families across six widths, light/dark presentation,
local fonts, theme metadata, focus/reduced motion, navigation and long text.
Run the full existing frontend suite, build and lint. Preserve the separate
demo regression checks but update their obsolete assertion that production
must remain pine: production should now use the approved violet while still
not importing demo modules or sample data.

Rollback removes only this turn's style/presentation edits using the recorded
baseline; do not use checkout/reset against the already dirty working tree.
