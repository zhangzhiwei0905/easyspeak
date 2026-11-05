# EasySpeak Web

React, TypeScript and Vite PWA for daily English expressions and vocabulary,
spaced review, quizzes and a saved vocabulary collection.

## Local Development

Run from this directory:

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 5174
```

The default development proxy sends `/api` to `http://localhost:8000`.
To use an existing backend, set the server-only `EASYSPEAK_API_TARGET`:

```sh
EASYSPEAK_API_TARGET=https://easyspeak.amazingzz.xyz npm run dev -- --host 127.0.0.1 --port 5174
```

Use the existing access code in the login form. Do not put access codes or
tokens in frontend source, test fixtures or `VITE_*` variables.
`VITE_API_BASE` optionally overrides the frontend API prefix (default `/api/v1`).

## Verification

```sh
npm run lint
npm run build
npm test
```

Playwright uses installed Chrome, starts/reuses port 5174 and isolates API calls
with fixtures. It does not create or modify real learning records.
The tests cover six viewport widths, route compatibility, favorites beyond
100 entries, stale responses, submission recovery, sortable word tiles,
audio error feedback, offline notices and real PNG installation icons.
Screenshots are written to `../design/ux-references/easyspeak-2026-10-30/screenshots/`.

## Layout And Recovery

- Below 768px: five bottom tabs; 768-1199px: 72px navigation rail;
  1200px and above: 216px sidebar.
- `/practice/review` and `/practice/quiz` share the Practice navigation.
  Existing `/review` and `/quiz` URLs redirect without losing functionality.
- Focused learning and quiz pages hide primary navigation. Avoid transformed
  ancestors around fixed footer controls; they can make the footer cover tiles.
- Learning drafts expire after 24 hours. Pending results are stored separately;
  progress and report responses are acknowledged independently so ordinary
  partial failures retry only the remaining endpoint.
- The backend has no idempotency keys. If the server commits but its response
  is lost, exact-once delivery cannot be guaranteed by this frontend.

## PWA And Design Assets

The main application now uses the approved Playful Geometric visual direction:
paper-white ground, white reading surfaces, graphite outlines, violet actions,
mint progress and selective hard offset shadows. Light/dark/system preferences
remain available. Host Grotesk and Instrument Sans are bundled locally under
`public/fonts/playful/` with their licenses; Chinese uses system fallbacks.
Styles change presentation only, not learning, grading, favorites or achievement
rules. The app artwork and native package configuration are retained.

The original style demo remains independent at `/playful-demo.html` during
development. Its opt-in build is `EASYSPEAK_DEMO=1 npm run build`, with output
in `dist-playful/`; it is not imported into normal application routes.
Stitch references and real-app responsive screenshots live under `../.stitch/`.

The manifest retains `standalone`, safe-area support and browser text zoom.
Updates require user acceptance and are not offered during practice.
Offline support caches the app shell and previously requested read-only data;
it does not queue writes or promise that uncached content is available.

The eight generated UX references, prompts and an offline HTML gallery are in
`../design/ux-references/easyspeak-2026-10-30/`. CLI generation used
`gpt-image-2.5-sunburst`. Scene photographs are compressed under `public/images`.
The installation icons reuse the existing E wordmark and pine palette.

Browser automation does not replace physical iOS Safari/Android Chrome checks
for installation, system safe areas, touch audio policy and service-worker
upgrade behavior. Those remain a manual device acceptance step before rollout.
