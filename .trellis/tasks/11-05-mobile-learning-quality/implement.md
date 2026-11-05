# Implementation Plan

1. Add the optional daily image field and a persistent image-serving route.
2. Add the configurable ElevenLabs image adapter, background job integration,
   category fallback generation notes, and mocked backend tests.
3. Update frontend API types and image selection to prefer generated artwork.
4. Fix IME-safe search behavior and add composition regression tests.
5. Replace page-level double-click dictionary lookup with expanded-content
   single-tap word actions and tests.
6. Remove user-visible browser wording and update conversation practice copy.
7. Document the ElevenLabs conversation system prompt and settings.
8. Run backend tests plus `npm run lint`, `npm run build`, and Playwright.
9. Run the Trellis quality check and inspect the final diff for unrelated files.

Validation:

- `python3 -m pytest backend/tests -q`
- `cd web && npm run lint && npm run build && npm test`
- Mock image provider tests must prove no network call is made when disabled.
- Browser tests must cover IME composition events, mobile word lookup, and
  generated-image fallback behavior.
