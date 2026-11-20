# 口语翻译分类题库验收

## Release

- Version: `0.18.0 -> 0.19.0` (MINOR).
- Web release identity: `20261120-144031`.
- Changelog time: `2026-11-20 14:40:31` Asia/Shanghai.
- API activation: `2026-11-20T06:43:03.509483815Z` (`14:43:03` Asia/Shanghai).
- Web activation: `2026-11-20 14:43:27` Asia/Shanghai.
- Public health after activation: `{"status":"ok","version":"0.19.0"}`.

## Implemented

- Ten canonical speaking categories with independent published-question gates.
- Exactly ten unique prompts per frozen session snapshot.
- New-first sampling, then latest score below 75, then least recently practiced.
- AI generation of exactly 20 pending candidates with one running job per
  category, durable status, retry and no auto-publish.
- Per-question edit, publish, reject and disable administration.
- ElevenLabs-only STT/TTS and text-LLM transcript evaluation.
- Five scoring dimensions, targeted corrections, modal/tense/register contrast,
  most natural expression and retry focus.
- Speaking history remains independent from `MemoryState`, `UserProgress` and
  review schedules.
- Legacy hotel sessions remain readable while hotel prompts stay out of every
  new category bank.

## Local Verification

- Full backend: 512 passed, 34 isolated-PostgreSQL tests skipped by their
  existing precondition.
- Full Playwright: 542 passed.
- Speaking and admin speaking browser coverage includes ten categories,
  preparing states, immediate feedback, job polling/retry, per-question review
  and six-width layout.
- `npm run lint` passed.
- `EASYSPEAK_SPEAKING=1 npm run build` passed.
- `EASYSPEAK_SPEAKING=0 npm run build` passed.
- Deploy release tests: 93 passed.
- Changelog Playwright: 15 passed.
- Local isolated speaking smoke passed ten canonical categories, 20 pending
  candidates, transcript-only evaluation, no network, no production database,
  no persisted raw audio and no unified-memory writes.

## Production Verification

- Candidate image built and passed `--network none` SQLite smoke on the server.
- API and public health return `0.19.0`; API startup logs contain only the two
  existing Pydantic `register` shadow warnings and no errors or tracebacks.
- PostgreSQL contains ten new categories while retaining the old hotel category
  and its session. The ten old prompts are `legacy`; zero prompts are published
  or pending before administrator generation.
- The learner category page renders all ten categories as `题库准备中`,
  `已练 0 / 题库 0 / 新题剩余 0`, with start actions disabled.
- Production desktop and 390px mobile checks show no horizontal overflow.
- All 97 staged static files match the manifest. Public `/` and `/sw.js` return
  `200`, and both response hashes match the release manifest.
- Unauthenticated speaking API requests retain `Cache-Control: no-store`.
- Database backup: 538131 bytes, mode `0600`, SHA-256
  `b8e088c11bc620d69c618152a330402a32b5790c20a4d1104e8ce9f4d6c6a9c8`;
  the backup passed `pg_restore --list`.

## Residual Risk

- All ten banks start in `preparing`. An administrator must generate, review and
  publish at least 20 prompts in a category before an authenticated production
  round can start.
- No new paid STT/TTS/evaluator call or physical-device microphone run was made
  during this deployment. Provider integration remains covered by isolated
  mock-boundary tests; real content and device acceptance follow after the first
  bank is published.
- The additive PostgreSQL schema was activated successfully, but load and
  concurrency behavior with many simultaneous generation jobs remains a
  production operational check rather than a release blocker.
