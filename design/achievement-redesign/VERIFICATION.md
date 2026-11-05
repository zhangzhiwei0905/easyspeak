# Verification

Date: November 2, 2026 (Asia/Shanghai).

## Checks

- Lint: passed without warnings.
- TypeScript and production build: passed.
- Achievement-specific E2E: 14 tests passed in the full run.
- Existing Profile E2E: 10 tests passed.
- Final regression run excluding only the two documented independent
  learning-page cases: 50/50 passed, including the updated achievement assertion.
- Screenshots inspected at 390px mobile and 1440px desktop; six widths captured
  (360, 390, 768, 1024, 1440, 1920).
- Dialog checked at 640px mobile height, with Escape, explicit close, focus
  restoration, actual rendered image assets and reduced-motion confetti removal.
- Network checks assert zero API calls in the standalone demo and zero
  additional API calls from the Profile preview.
- Real backend data was not changed; backend and mini-program were not modified.

## Known Baseline Failures

The full 52-test suite initially passed 49 tests and failed three:

1. Old achievement assertion matched two identical progress labels after the
   spotlight addition. Fixed by scoping to the collection and using the new
   unlocked label.
2. Mobile long-English layout check intermittently measures horizontal overflow.
3. Word-learning example playback button is absent.

Failures 2 and 3 also reproduce with the new achievement module replaced by an
empty module via a temporary Playwright route, preventing its stylesheet from
loading. The long-content check passed 3/5 times both with and without the new
module. These independent learning-page issues are not fixed in this design task.
The temporary isolation test was removed after verification.

## Review Fixes

- Ignore stale native dialog close events after StrictMode effect replay.
- Preserve white backgrounds when desaturating locked artwork.
- Only the first simulated eligible practice increments the learning day.
- Generic practice does not silently grant word/phrase mastery.
- Repeated practice provides visible local round feedback.
- Preview next steps move forward within a milestone family, never from day 14
  back to day 7.

## Boundaries

The standalone demo is a Vite development HTML entry, not a production route.
Profile uses the shared UI but its awards still follow the existing backend
rules. Weekly 4-day marks, permanent production collections and real automatic
unlock events remain proposed work, not shipped behavior.

No deployment, Git commit, real reward write or external account action was
performed.

## Second Iteration: Tier Alternatives

- Added 19 tests for fixed threshold mappings, five families in both modes,
  every tier's preview, current versus historical streaks, mode switch isolation,
  four distinct ranked artworks and monotonic growth within equal-size slots.
- Both variants captured at all six viewport widths, including dialogs at
  640px mobile height. Actual desktop/mobile screenshots inspected.
- New ranked flame images checked for full silhouettes after crop and for
  redundant decorative frames and opaque white backgrounds in the final UI.
- Lint and TypeScript/production build passed without warnings.
- Regression excluding only the same two documented learning-page cases:
  **69/69 passed**.
- Shared component defaults to classic; only the standalone demo enables
  ranks/growth. No real thresholds, API behavior or account records changed.

## Third Iteration: Selected Fresh Collection

- Supersedes the two-mode comparison and metallic ranks.
- All six bases and sixteen progressive illustrations generated anew and
  inspected. Asset-content hashes confirm twenty-two distinct runtime images.
- Original transparent streak output safely composited on white; complete
  silhouettes trimmed/fitted into consistent slots.
- Current UI contains no competitive rank names, Roman markers or old artwork
  mappings. Demo mode toggle removed.
- Selected collection is now the shared default, including Profile. Backend
  thresholds and actual account records are unchanged.
- Reviewed actual mobile/desktop screenshots and six-width dialog captures.
- Screen-reader descriptions now include stage, threshold and collection state.
- Lint and production build passed; **63/63** regression checks passed excluding
  only the same two independent baseline learning-page cases.

## Fourth Iteration: App Icon And Real Integration

- New generated App icon normalized to an opaque1024 master. PWA, iOS and all
  existing Android launcher densities updated with original images backed up.
  Significant adaptive-foreground pixels tested inside the center safe circle.
- App-side sign-in and desktop brand icons use the new image.
- Mobile build passed; `cap copy` refreshed Android/iOS embedded web assets.
  No native binary build, signing, device install or production deployment.
- Shared backend activity/achievement services now stage new awards in the
  activity transaction, preserve old awards and silently backfill history.
- Learning progress/report, review and quiz return additive feedback; frontend
  waits for successful saves, merges steps and preserves feedback during retries.
- Production details have no fake-preview text or confetti; actual new awards
  render a single summary band with optional earned-detail modal.
- Independent review findings fixed: empty reports, same-batch duplicate mastery
  counts, historical duplicate rows, and naive unlock date serialization.
- Complete backend unittest suite: **146/146 passed**.
- Main-session rerun confirmed146/146 using
  `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -q`.
  An initial bare discovery command skipped `tests/__init__.py` and failed its
  test database setup; corrected invocation above passed without source changes.
- Frontend regression excluding only the same two previously isolated
  learning-page baseline cases: **72/72 passed**. No additional test skips.
- Lint, TypeScript, regular PWA build and mobile build passed.
- Saved/inspected actual-rendered achievement summary and earned modal at360px
  mobile and1440px desktop; images load and focus restoration/reduced motion pass.
- PostgreSQL concurrent write behavior and physical-device launcher appearance
  were not tested. SQLite tests do not prove row-level locking.

The original write endpoints still lack request idempotency keys. Lost committed
responses may replay an activity; this implementation deduplicates permanent
awards under the user lock, not arbitrary activity submissions or durable
cross-device presentation receipts.
