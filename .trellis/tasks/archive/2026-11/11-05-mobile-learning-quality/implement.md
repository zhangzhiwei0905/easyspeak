# Implementation Plan

- [x] Add optional daily image field and a persistent image-serving route.
- [x] Add the documented asynchronous ElevenLabs Flows adapter, deduplicated
  background jobs, category CLI, permission preflight and mocked backend tests.
- [x] Update frontend types and shared image fallback, including native API URLs.
- [x] Fix IME-safe vocabulary/global search; cover clear/history/stale results.
- [x] Replace page-level double-click lookup with expanded-content single tap.
- [x] Portal the dictionary popup out of the animated cards; verify actual
  favorite-button clickability, not only popup visibility.
- [x] Remove user-visible browser wording, including standalone style demo.
- [x] Document the English conversation prompt and transcript/retention settings.
- [x] Backend full suite: 175 passed. Frontend lint/build passed.
- [x] Final full Playwright rerun after fixing popup pointer interception:
  138 passed, including real favorite click/tap coverage.
- [x] Remove actual artwork generation from release scope at the user's
  explicit request; archive as deferred, without claiming generated assets.
- [x] Publish frontend release `20261105-212542`; validate all 63 public
  resources and isolated mobile/desktop UI, preserving API and database.
- [x] Complete final task records and specifications.
- [x] Commit remaining source/docs and deployment evidence as `27b6bb8`.
- [x] Hand off the verified task tree to the requested archive/journal
  closeout; artwork is explicitly deferred, not generated.

Validation:

- `python3 -m pytest backend/tests -q`
- `cd web && npm run lint && npm run build && npm test`
- Mock image provider tests must prove no network call is made when disabled.
- Browser tests must cover IME composition events, mobile word lookup, and
  generated-image fallback behavior.
