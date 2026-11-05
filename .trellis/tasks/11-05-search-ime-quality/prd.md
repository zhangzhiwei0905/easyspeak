# Search And IME Quality

## Goal

Fix duplicate text during vocabulary IME input and verify both application
search inputs, including the library entry that opens global search.

## Requirements

- Vocabulary typing remains local during composition and commits to URL state
  once on composition end. Preserve direct English input.
- Global search does not submit while Enter confirms an IME candidate.
- Clearing or editing invalidates pending results. Malformed/unavailable
  history storage must not prevent searching.
- Preserve paginated favorites search, tab changes, empty states and Back.

## Acceptance Criteria

- [x] Composition text is not duplicated, including two consecutive commits.
- [x] English input, Chinese input, clear, empty results, tabs and navigation pass.
- [x] Global search works from the library and returns a navigable result.
- [x] Pending results cannot reappear after clear.
- [x] Invalid history and storage exceptions leave search usable.

## Verification

`web/tests/search-mobile-quality.spec.ts` plus the existing paginated favorites
and mobile Back tests in `web/tests/experience.spec.ts`. Composition events
must have `bubbles: true`; synthetic events do not replace OS keyboard QA.
