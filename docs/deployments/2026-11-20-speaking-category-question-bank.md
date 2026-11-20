# v0.19.0 - speaking category question banks - 20261120-144327

Date: 2026-11-20 14:43:27 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.18.0 -> 0.19.0** (MINOR).
- Work commit: `221f8cd`.
- Web release identity: `20261120-144031`; changelog label
  `2026-11-20 14:40:31` Asia/Shanghai.
- API activation: `2026-11-20T06:43:03.509483815Z` (`14:43:03` Asia/Shanghai).
- Web activation: `2026-11-20 14:43:27` Asia/Shanghai.
- Public and server-local health after activation:
  `{"status":"ok","version":"0.19.0"}`.

## Shipped behavior

Speaking translation now uses the ten canonical categories instead of one
hardcoded hotel scene. Each category remains visible and independent, but it
cannot start a round until at least 20 prompts are published. Every round
freezes exactly ten unique prompts and samples never-practiced prompts first,
then latest scores below 75, then the least recently practiced prompts.

Administrators can request exactly 20 AI candidates for one category with an
optional focus. Generation is asynchronous, persisted, recoverable and limited
to one running job per category. Candidates remain pending until each question
is reviewed individually; the release has no batch publish path. Admin review
covers Chinese text, intent, references, key language, difficulty, subscene
tags and register.

Each learner attempt continues to use ElevenLabs for STT and TTS. The text LLM
scores semantic accuracy, grammar, expression flow, naturalness and context
fit, then gives targeted corrections, usage contrasts, the most natural version
and a retry focus. Feedback is based only on the transcript, never pronunciation
or acoustic delivery. Speaking records remain independent from `MemoryState`,
`UserProgress` and review schedules, and raw audio is not persisted.

Previously started hotel sessions remain readable and completable from their
frozen snapshots. The old prompts are retired as `legacy` and are not copied
into any new category bank.

## Guarded deployment

`deploy/release_speaking.py` reused the guarded versioned release flow with
exactly 16 reviewed backend files. It validated archive scope and hashes,
preserved the live backend and runtime `.env` except `APP_VERSION`, verified all
97 static files, created and listed a fresh PostgreSQL backup, checked the
realtime admission/transport guard before restart, and restored the previous
backend automatically if the candidate did not report `0.19.0`.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261120-144031`
- Release state: `releases/achievement-20261120-144031/state.json`
- Previous backend/Web: `backend-20261120-103703` /
  `web-20261120-103703`
- Current backend/Web: `backend-20261120-144031` /
  `web-20261120-144031`
- Candidate image: `sha256:a6ec55c853bfee21198058d15cd6eb5c137e77495fd618f86e35a94fa8f4384c`
- Previous/rollback image:
  `sha256:22ad2b0bb56e78d0a5e63a9ebee5bed603e2d430648e013b7dd1e18e1fc0a33a`
- Rollback tag: `easyspeak-api:rollback-20261120-144031`
- Manifest SHA-256:
  `31d5fec1ffb8a934d93f004eb95fdacab7488c876c106310f3f4544b75d2b0e2`
- Backend archive SHA-256:
  `7ca68bf6bfd7683ace185e3a2530f8b3e0211fa61fe4c03dc438e1be67a61f89`
- Web archive SHA-256:
  `8f462e86c6e2252d3055f7db70318ce7ac2bbf638850c18f2eec9664c9c76841`
- Public index SHA-256:
  `da19f638e39eb487b20a4e18dcb00bce85303222d87a9f5b6c9c9c14a8dc451e`
- Public service worker SHA-256:
  `e53ab4061b742e4b673bbf18a2330aeb7063a345694fdf2ffefcad4a6c77d49d`
- Database backup: `database.dump`, 538131 bytes, mode `0600`, SHA-256
  `b8e088c11bc620d69c618152a330402a32b5790c20a4d1104e8ce9f4d6c6a9c8`;
  `pg_restore --list` passed.

## Verification

- Full backend: 512 passed, 34 isolated-PostgreSQL tests skipped by their
  existing precondition.
- Full Playwright: 542 passed.
- Deploy release tests: 93 passed; changelog Playwright: 15 passed.
- Lint, TypeScript and production PWA builds passed with speaking enabled and
  disabled.
- The server candidate image passed network-disabled SQLite smoke for ten
  categories, 20 pending candidates, transcript evaluation, no persisted raw
  audio, no unified-memory writes and no production database access.
- PostgreSQL now has the ten canonical categories plus the retained legacy
  hotel category. The old session remains; all ten old prompts are `legacy`.
  There are zero published and zero pending prompts before administrator work.
- API startup logs contain only the two existing Pydantic `register` shadow
  warnings, with no traceback or startup error.
- The authenticated production category page renders all ten categories as
  `题库准备中`. Desktop and 390px mobile checks show no horizontal overflow.
- All 97 staged static files match the manifest. Public `/` and `/sw.js` return
  `200` and match their release hashes. `/practice/speaking` returns the new
  application shell.
- Unauthenticated speaking and legacy scene requests retain
  `Cache-Control: no-store`.

## Residual acceptance

All categories intentionally start in `preparing`. An administrator must
generate, review and publish at least 20 prompts in one category before a
production learner round can start. No new paid STT/TTS/evaluator call or
physical-device microphone run was made during activation; those checks follow
after the first bank is published.

## Rollback

The rollback restores both previous versioned targets and the saved image while
leaving the additive schema and new tables in place. Do not restore the database
dump over ongoing production data during a code rollback.

```bash
cd ~/apps/easyspeak/release-uploads/20261120-144031
umask 022
python3 release_speaking.py rollback \
  --release 20261120-144031 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```

After rollback, verify public health, `/`, `/sw.js` and `/practice/speaking`
again.
