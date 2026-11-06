# Verification On November 5, 2026

## Automated Checks

- Backend: `.venv/bin/python -m pytest tests -q` from `backend/`: **175 passed**.
- Frontend: `npm test` from `web/`: **138 passed** on the final full run.
- `npm run lint`: passed.
- `npm run build`: passed. Existing bundle-size advisory remains.
- `git diff --check`: passed.
- Generated service worker still puts conversation `NetworkOnly` ahead of the
  general API cache rule.

## Observed Behaviors

- Both search inputs handle committed Chinese and direct English.
- IME text remains local until composition ends; sequential commits do not
  duplicate prior text.
- Global-search Enter does not submit a candidate selection, cleared searches
  ignore late responses, and unavailable history storage does not break search.
- User and AI messages render separately, including equal numeric event IDs.
- Collapsed phrase text and active-learning text cannot trigger dictionary
  lookup. Expanded phrase English supports single-click/tap lookup.
- The first full run exposed a popup whose favorite action was intercepted by
  card content. A body portal fixed it. Final tests exercise the actual
  favorite action, subsequent vocabulary entry, collapse and dismissal.
- Mock generated-image errors fall back to a loaded legacy asset.
- Screenshots cover 360/390/768/1024/1440/1920px and both appearances through
  existing responsive/style suites. The final 390px dictionary screenshot was
  inspected: controls are above page content and the bottom navigation.

## External Constraint

`backend/.venv/bin/python deploy/content/generate_theme_fallbacks.py --check`
returned:

```text
ElevenLabs images require a Pro+ plan; no generation was submitted.
```

The account check returned HTTP 402 `paid_plan_required`. There is no generated
topic sample or set of ten category covers. The fallback manifest stays empty.
Generation defaults to disabled so the voice API key cannot trigger
unintentional paid artwork requests.

## Remaining Device Checks

Synthetic IME events are not a physical Chinese input-method test. Mocked SDK
events are not real speech recognition or native microphone/playback testing.
These require human checks on the intended iOS/Android devices.

## Working Tree Handling

The separate local quiz task committed the broader source tree during this
session (`d203f60`); it was not reset. The remaining popup/spec/docs changes
are uncommitted. Screenshot differences were produced by the full test suite
and are excluded from the proposed source commit.

## Deployment Closeout

The user deferred artwork and authorized deployment/commit/archive. Frontend
release `20261105-212542` is live. All 63 resources match the packed manifest;
isolated published UI checks pass at 390px/1440px, API health is `ok`, voice
auth rejects invalid tokens, and API/database container IDs/start times are
unchanged. Images remain disabled. See
`docs/deployments/2026-11-05-mobile-learning-quality.md` for rollback.

## November 6 Release-Notes Correction

The user correctly identified an omitted acceptance gate: the Settings
changelog had not been updated with the mobile-learning changes. The
deployment document was not a substitute. The v0.2.0 summary is now complete
and published as static release `20261106-085119`. New tests and public smoke
checks verify version/date/complete summary at 390px and 1440px, matching live
health version `0.2.0`. No backend restart or production data write occurred.
