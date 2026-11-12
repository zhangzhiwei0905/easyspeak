# Verification

Date: 2026-11-12 (Asia/Shanghai)

## Automated checks

- Backend: `DATABASE_URL=sqlite:////tmp/easyspeak_completion_related.db .venv/bin/python -m unittest tests.test_memory_projection tests.test_review_quiz -v`
  - 27 passed. Covers five interval aggregates, empty/disabled responses, public scope and existing Review/Quiz behavior.
- Frontend: `npm run lint && npm run build`
  - Passed. Vite retained its existing large-chunk warning; no build error.
- Browser: related Playwright suites for completion polish/audio, achievement feedback, memory projection/activity,
  learning quality, experience and ultimate achievements.
  - 127 passed in the full related run, plus 1 daily-only Learn completion regression: 128 total.
  - Includes no queue request, default due review, save failure/retry, no premature streak/awards/audio,
    current-state recovery, achievement details and reduced motion.
- `git diff --check` passed.

## Release preparation

- Compared public health before packaging: live version was `0.13.1`; candidate is `0.13.2` (PATCH).
- Re-ran the focused backend suites after extracting the schedule helper: **27 passed**.
- Release tooling: `python3 -m unittest discover -s deploy -p 'test_release_*.py' -v`
  - **76 passed**, including exact three-file scope, archive/hash guards, environment preservation,
    isolated smoke selection, idle restart guard and wrong-version rollback.
- Changelog browser suite: **12 passed**; latest `0.13.2` entry is visible at 390px and 1440px.
- Fresh `npm run lint && npm run build` passed; the existing large-chunk advisory remains nonblocking.
- Web release/changelog identity: `20261112-110500` / `2026-11-12 11:05:00 Asia/Shanghai`.
  The actual API and Web activation times will be recorded separately after deployment.

## Visual inspection

Screenshots: `/tmp/easyspeak-simplified-learning-final`.

Inspected Learn completion and Review at mobile/desktop widths in light and dark themes. Automated responsive
coverage includes 360, 390, 768, 1024, 1440 and 1920px with reduced motion. No horizontal overflow or clipped
content was found. These are isolated browser mocks, not production, paid-provider or physical-device evidence.

## Scope boundary

The earlier uncommitted daily-progress receipt repair remains untouched and separate. This task has not been
committed, deployed or archived.
