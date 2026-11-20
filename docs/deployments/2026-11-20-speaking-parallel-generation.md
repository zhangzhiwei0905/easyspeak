# v0.20.1 - speaking parallel generation - 20261120-161710

Date: 2026-11-20 16:17:10 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.20.0 -> 0.20.1** (PATCH).
- Work commit: `c745f00`.
- Web release identity: `20261120-161036`; changelog label
  `2026-11-20 16:10:36` Asia/Shanghai.
- API activation: `2026-11-20T08:16:45.923108844Z`
  (`16:16:45` Asia/Shanghai).
- Web activation: `2026-11-20 16:17:10.438031570` Asia/Shanghai.
- Public and server-local health after activation:
  `{"status":"ok","version":"0.20.1"}`.

## Shipped behavior

The admin speaking workspace now tracks generation jobs by category instead of
using one page-wide job. Starting a job in one category no longer disables the
AI generation action after switching to another category. Running jobs for all
categories are polled together, while each category keeps its own progress,
completion, failure and retry state.

The backend already isolated its in-memory running-job registry by category.
This release adds a coordinated backend regression proving that `life` and
`travel` jobs can enter generation concurrently, produce distinct job IDs and
commit 20 pending candidates each.

There is no schema or data migration.

## Guarded deployment

`deploy/release_speaking.py` reused the guarded versioned release flow with the
existing exact 16-file backend scope. Preparation verified archive membership,
hashes, version agreement, the 97-file static manifest and a 16-file staged
runtime diff containing only `app/config.py` beyond the newly staged files.
The live backend and runtime environment were preserved except `APP_VERSION`.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261120-161036`
- Release state:
  `releases/achievement-20261120-161036/state.json`
- Previous backend/Web: `backend-20261120-154158` /
  `web-20261120-154158`
- Current backend/Web: `backend-20261120-161036` /
  `web-20261120-161036`
- Candidate image:
  `sha256:d85836dab9d09bd40e4ea70158ebca76a4c96aa14b4decc0813b67f6a8d9b938`
- Previous/rollback image:
  `sha256:e07a6973f31d89b21b6a13a9553693cadd9e42f47b080b1ba435928729d510a7`
- Rollback tag: `easyspeak-api:rollback-20261120-161036`
- Manifest SHA-256:
  `ed733b1ae12f4cdb3f8e6d2ee9d4e4017ae4cdc5e4b95742ef937f162ca98b91`
- Backend archive SHA-256:
  `1fd42626a2827ffc53ec0db4aba65c6b4ed69b9a4d15bc13bd969048816ddd45`
- Web archive SHA-256:
  `8c2172550b785fa2bda614d2dbd9b7f2cd6cc4f5c2ef516655b3668c441bf3b3`
- Public index SHA-256:
  `28fe383e6244e6823c999376435599c2cf0cb303e9c3ad8622787acb6ac981a1`
- Public service worker SHA-256:
  `63bf7b1970adce9ec1375aa11feedf646d71bcf86b9a1afda446c1a3686cc880`
- Public main application JS SHA-256:
  `b3a0e833396b69ebdf984a386eb61869e8d58a977de9b98b93e43269855e5d64`
- Database backup: `database.dump`, 551413 bytes, mode `0600`, SHA-256
  `532929d229023538a778f01092315b82c8cf73425cc339d7870f5257460eeeb2`;
  `pg_restore --list` passed.

## Verification

- Full backend: 516 passed, 34 isolated-PostgreSQL tests skipped by their
  existing precondition.
- Focused admin speaking backend: 9 passed.
- Deploy release tests: 93 passed.
- Focused admin-speaking and changelog Playwright: 22 passed.
- Lint, TypeScript and production PWA builds passed with speaking enabled and
  disabled. The enabled build is the deployed `dist`.
- Local and server candidate-image SQLite smoke passed generation progress,
  20 pending candidates, batch review and speaking evaluation isolation. The
  server smoke ran with Docker networking disabled and confirmed:

  ```json
  {
    "canonical_categories": 10,
    "generated_pending_candidates": 20,
    "batch_review_passed": true,
    "generation_progress_passed": true,
    "provider_called": false,
    "production_database_touched": false,
    "original_audio_persisted": false,
    "unified_memory_written": false
  }
  ```

- Backend activation passed the realtime admission/transport idle guard and
  restarted only after the fresh database backup was verified. Startup logs
  contain only the two existing Pydantic `register` shadow warnings.
- Public `/`, `/sw.js`, `/admin` and `/practice/speaking` returned `200`.
  Public index, service worker and main JS hashes match the release manifest.
- A real Chrome run loaded the deployed `0.20.1` bundle and passed:
  starting with `life` running, switching to `travel`, starting generation
  there, observing both jobs poll, then returning to `life` and seeing its own
  running state. The supported-width check found no horizontal overflow at
  360, 390, 768, 1024, 1440 and 1920 pixels.

## Residual acceptance

No paid text-LLM generation call was made during production activation. The
browser acceptance mocked the API boundary while loading the deployed bundle,
so it did not create, publish or reject real pending prompts. Actual parallel
provider calls remain covered by the coordinated backend regression; the first
real two-category generation remains the operational acceptance step.

## Rollback

The rollback restores both previous versioned targets and the saved API image.
Do not restore the database dump over ongoing production data during a code
rollback.

```bash
cd ~/apps/easyspeak/release-uploads/20261120-161036
umask 022
python3 release_speaking.py rollback \
  --release 20261120-161036 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```

After rollback, verify public health, `/`, `/sw.js` and
`/practice/speaking` again.
