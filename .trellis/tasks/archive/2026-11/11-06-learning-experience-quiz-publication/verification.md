# Local Verification - 2026-11-06

## Result

- Web lint: passes with no warnings after separating the demo bootstrap.
- Web production build: passes; existing large-bundle warning remains.
- Web full Playwright suite: **201 passed**, 5.7 minutes.
- Backend full unittest suite: **206 passed**, isolated SQLite.
- Six viewport widths, both appearances, publication boundary, quiz scope,
  cache/AI candidate filtering, transcript resize/autoscroll, and preview API
  isolation are covered.

## Commands

From `web/`:

```sh
npm run lint
npm run build
EASYSPEAK_SCREENSHOT_DIR=/private/tmp/easyspeak-verified-screenshots npm test -- --output=/private/tmp/easyspeak-verified-results
npm run dev -- --host 127.0.0.1 --port 5175 --strictPort
```

From `backend/`:

```sh
DATABASE_URL=sqlite:////private/tmp/easyspeak-experience-backend-tests.db .venv/bin/python -m unittest discover -s tests -t .
```

## Demo

Development-only entry: `/learning-experience-demo.html?theme=dark`.
Local theme switching does not write application preferences. Chat is explicitly
simulated and does not request a token or microphone. Shared release notice and
example components match the application.

## Limits

- At the initial demo stage no production deployment or database migration
  had been performed; production verification is recorded below.
- No paid AI content or voice call initiated for verification.
- Physical microphone/transcription/playback and native safe areas still need
  device verification. SQLite does not establish PostgreSQL concurrency safety.
- The user later approved deployment and task archival; see the release section.

## Screenshot Incident

An early broad test run used the default screenshot directory and refreshed
tracked files in `design/ux-references/easyspeak-2026-10-30/screenshots/`.
Some of those paths were already modified when the session began. Their
pre-test uncommitted bytes were not backed up, so recovery cannot be guaranteed.
The user was informed. A proposed restore of only originally-clean image paths
was denied; no restoration was performed and no workaround was attempted.
All subsequent broad test runs use temporary output directories. Leave binary
diffs uncommitted for user review.

## Vocabulary Card Review Follow-Up

User requested the complete phrase/word detail cards to match, rather than
only the example treatment. Added one VocabularyCard shell used in both
production and demo: bordered outer surface, title, meaning, always-visible
explanation/usage, and examples collapsed by default. Ordinary vocab-book
selection stays collapsed. Standalone phrase detail now reuses PhraseCard.

- Lint and production build: pass.
- Card/demo focused suite: 25 passing test executions.
- Existing responsive/favorites/audio/lookup regressions: 30 passing executions.
- Checked screenshots of both themes at 390 and 1440, plus automated layout
  checks at 360/390/768/1024/1440/1920.
- Outputs are exclusively under `/private/tmp/easyspeak-vocabulary-*`.
- Backend unchanged in this follow-up. The 201/206 full-suite results above
  are the previous baseline, not a claim of another full run for this review.

## Production Release And Closeout

User authorization: deploy, commit and archive this task.
Live version: 0.3.4, November 6, 2026.
API release 20261106-152605; final frontend release 20261106-154123.

- Backend full tests: 206 passed; release helper tests: 16 passed.
- Broader frontend run: 212 passed, one hardcoded-origin test failure.
  Fixed that test to use baseURL; 14 demo/changelog rechecks passed.
- Three local release-boundary cases passed after fixing late responses.
- New and compatibility images passed isolated PostgreSQL clone checks.
- Final public bundle: 17 browser cases passed, and all 64 resources matched
  the manifest. Settings' visible v0.3.4/date/full summary matched live health.
- Live read checks preserved lesson/publication counts and learning progress.
- No production lesson approvals, generation, learner writes or paid calls.
- Screenshot diffs remain outside the source commit.

Full artifacts, backup and rollback details:
`docs/deployments/2026-11-06-learning-experience.md`.
