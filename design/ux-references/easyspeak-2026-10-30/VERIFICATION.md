# EasySpeak redesign verification

Verified on 2026-10-31.

## Automated Results

- `npm run lint`: passed with no warnings.
- `npm run build`: passed; PWA app shell, scene images and installation icons
  are present in the precache output.
- `npm test`: 31 tests passed using isolated Chrome contexts and API fixtures.
- `git diff --check`: passed.
- Responsive widths: 360, 390, 768, 1024, 1440 and 1920 pixels.

Coverage includes navigation compatibility, all seven primary content views,
complete favorite pagination/search, mobile detail Back navigation,
late-response isolation, favorite rollback, playback error feedback,
learning drafts, saved-result recovery after reload, independent endpoint
acknowledgements, review save retry, word-tile retraction, fixed action bars,
long English strings, empty quizzes, access-code login, keyboard focus,
reduced motion, offline notices and real PNG installation icons.

The Profile follow-up adds ten cases covering current metrics, a zero active
streak without legacy fallback, calendar month navigation, selected-day records,
achievement expansion, collection/settings navigation, independent retries,
refresh and six responsive widths. The live authenticated profile was also
visually checked without changing learning records.

The test suite modifies no production learning records. Screenshot data is
demonstration data, not the user's learning history.

## Visual Review

The eight independent generated reference images were inspected. They were
generated with the project relay CLI, model `gpt-image-2.5-sunburst`; exact
prompts are in `prompts.jsonl`. Generated date/copy/device details are
directional, not pixel-accurate specifications.

Actual desktop/mobile screenshots were reviewed for legibility, image loading,
navigation, first-screen hierarchy and overlap. Shared content animation uses
opacity rather than transforms to preserve viewport-relative fixed actions.

Open `index.html` for both references and actual screenshots.

## Remaining Manual Acceptance

- Physical iOS Safari and Android Chrome PWA installation.
- Device status/navigation bar safe areas, virtual keyboards and touch audio.
- Real service-worker upgrade behavior on an already installed device.
- Live authenticated end-to-end validation with the user's existing access code.
- Backend exactly-once writes after a lost response remain unsupported because
  the existing APIs do not accept idempotency keys.

Frontend release `20261031-100254` was deployed on 2026-10-31 after the user's
explicit deployment request. Public routes, asset hashes and authenticated
read-only APIs passed live checks. See `docs/deployments/2026-10-31-web.md`.
No Git commit was performed. Pre-existing backend and content changes were
left untouched.

## Local Preview

`http://127.0.0.1:5174/`

The running development proxy uses the existing backend; enter the normal
access code in the application. Default fresh development instead proxies
to `http://localhost:8000`, as documented in `web/README.md`.
