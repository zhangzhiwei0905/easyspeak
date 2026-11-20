# v0.20.0 - speaking batch review - 20261120-154849

Date: 2026-11-20 15:48:49 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.19.0 -> 0.20.0** (MINOR).
- Work commit: `0d055ec`.
- Web release identity: `20261120-154158`; changelog label
  `2026-11-20 15:41:58` Asia/Shanghai.
- API activation: `2026-11-20T07:48:27.936025629Z`
  (`15:48:27` Asia/Shanghai).
- Web activation: `2026-11-20 15:48:49.565593102` Asia/Shanghai.
- Public and server-local health after activation:
  `{"status":"ok","version":"0.20.0"}`.

## Shipped behavior

Administrators can now review pending speaking prompts in batches. The current
page supports individual selection and select-all, with bulk publish and bulk
reject actions. Rejection uses one shared reason. The backend accepts 1-50
unique pending IDs, locks the selected rows, publishes or rejects all of them
atomically, and returns without partial updates when any ID is missing or no
longer pending. Batch publishing increments each affected category version
once.

AI candidate generation now exposes a polling progress bar in the admin page.
The job moves through context preparation, generation, validation and pending
bank insertion with staged percentages. A heartbeat bridges the long model
call while it runs. This is synchronized staged UI feedback, not token-level
model streaming. Generated candidates remain pending until an administrator
explicitly selects and reviews them.

## Guarded deployment

`deploy/release_speaking.py` reused the guarded versioned release flow with the
same exact 16-file backend scope introduced by `0.19.0`. The scope already
contained all changed backend files, so no unreviewed backend paths were added.
Preparation verified archive membership and hashes, preserved the live backend
and runtime `.env` except `APP_VERSION`, verified all 97 static files, created
and listed a fresh PostgreSQL backup, and tagged the rollback image. Backend
activation checked realtime admission and transport idleness before restarting,
then required the candidate to report `0.20.0`.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261120-154158`
- Release state:
  `releases/achievement-20261120-154158/state.json`
- Previous backend/Web: `backend-20261120-144031` /
  `web-20261120-144031`
- Current backend/Web: `backend-20261120-154158` /
  `web-20261120-154158`
- Candidate image:
  `sha256:e07a6973f31d89b21b6a13a9553693cadd9e42f47b080b1ba435928729d510a7`
- Previous/rollback image:
  `sha256:a6ec55c853bfee21198058d15cd6eb5c137e77495fd618f86e35a94fa8f4384c`
- Rollback tag: `easyspeak-api:rollback-20261120-154158`
- Manifest SHA-256:
  `8ac9f461256e5beeee1b97240ad3990466a85115abf158f73884dc1b7a751328`
- Backend archive SHA-256:
  `568fcd38997c05cf244a74b8b129413117f86abe9c4c7117470cd5ea4f5b4f86`
- Web archive SHA-256:
  `c51bd4dd15c6904ea386f52e05ca4f76fbadda8c711a661303bfc99ce223586a`
- Public index SHA-256:
  `de938a9d83f15ec71ee0c1bd9d28d15dddebabd5276063769413aa0b7381976d`
- Public service worker SHA-256:
  `c89e94dcfff8a9b8b9d2117711572a619c18c1c959c74835bb084d19db2a116e`
- Public main application JS SHA-256:
  `3d03b4d75321e76bc8eedbbd72fe7ba8f17cad460935881e6d39a65c33f60745`
- Database backup: `database.dump`, 546064 bytes, mode `0600`, SHA-256
  `45e36e9ec7368204dddd62f109094e16ee3b893edd4492a2f8516a9a525e2f47`;
  `pg_restore --list` passed.

## Verification

- Full backend: 515 passed, 34 isolated-PostgreSQL tests skipped by their
  existing precondition.
- Deploy release tests: 93 passed.
- Full Playwright baseline: 544 passed before the final release metadata edit.
- Focused admin-speaking and changelog Playwright after the release edit:
  21 passed.
- Lint, TypeScript and production PWA builds passed with speaking enabled and
  disabled. The enabled build is the deployed `dist`.
- Local isolated SQLite smoke passed generation progress, 20 pending
  candidates, mixed-batch atomic rollback, batch publish, shared-reason batch
  rejection and job counts.
- The server candidate image passed the same network-disabled SQLite smoke.
  It did not call paid providers, touch the production database, persist raw
  audio or write unified memory.
- PostgreSQL now contains the released schema and data. The fresh backup was
  independently listed successfully with `pg_restore --list`.
- Live OpenAPI contains
  `/api/v1/admin/speaking/questions/batch-review`; the authenticated category
  endpoint returned all 10 categories; an empty batch request returned `422`
  without changing data.
- API startup logs contain only the two existing Pydantic `register` shadow
  warnings, with no traceback or startup error.
- Public `/`, `/admin` and `/practice/speaking` return `200`. Public index,
  service worker and main JS hashes match the release manifest.
- A production-bundle browser check loaded `/admin`, showed 10 speaking
  categories and the batch controls, advanced a mocked generation progress bar
  `35 -> 55 -> 82%`, and found zero horizontal overflow at 390px and 1440px.

## Residual acceptance

No paid STT, TTS, text-model or generation call was made during production
activation. No real pending prompt was published or rejected by the release
smoke. Those paths are covered by isolated provider-mocked backend and browser
tests; the first real administrator batch remains the operational acceptance
step.

## Rollback

The rollback restores both previous versioned targets and the saved image while
leaving additive schema changes in place. Do not restore the database dump over
ongoing production data during a code rollback.

```bash
cd ~/apps/easyspeak/release-uploads/20261120-154158
umask 022
python3 release_speaking.py rollback \
  --release 20261120-154158 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```

After rollback, verify public health, `/`, `/sw.js` and
`/practice/speaking` again.
