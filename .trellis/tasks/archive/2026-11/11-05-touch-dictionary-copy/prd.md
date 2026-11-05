# Touch Dictionary And Platform Copy

## Goal

Allow word lookup on tap only after phrase content is expanded, keep active
learning noninteractive for lookup, and remove browser-specific product copy.

## Requirements

- Expanded phrase heading, explanation and examples expose accessible word
  actions. Collapsed phrase headings retain their existing expand behavior.
- Lookup preserves meaning, pronunciation, favorite and dismissal controls.
- Active learning has no lookup listener, popup state or double-click hint.
- Use platform-neutral permission and local-save wording without deleting
  technical identifiers or developer documentation.

## Acceptance Criteria

- [x] Single-click and emulated touch open the correct word.
- [x] Dictionary favorite action actually completes; controls are not obscured
  by card contents. Popup is portalled to the document body.
- [x] Collapse removes word actions and any popup.
- [x] Active learning does not open lookup on a double click.
- [x] User-visible browser wording is removed in the app and the style demo.
- [x] Mobile popup fits horizontally; content scrolls within viewport height.

## Verification

`web/tests/search-mobile-quality.spec.ts` and the updated favorite-save
integration test in `web/tests/experience.spec.ts`. The first full run exposed
pointer interception that simple popup-visibility tests had missed; preserve
real click/tap assertions for the favorite action.
