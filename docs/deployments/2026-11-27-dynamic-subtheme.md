# v0.21.3 - dynamic unique sub-theme generation - 20261127-093830

Date: 2026-11-27 09:38:30 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.21.2 -> 0.21.3** (PATCH, content generation deduplication + live duplicate renames).
- Work commit: `e89778d`.
- Release metadata commit: `7cc0988`.
- Web release identity: `20261127-093830`; changelog label
  `2026-11-27 09:38:30` Asia/Shanghai.
- API activation: `2026-11-27T01:43:16.357052243Z`
  (`09:43:16` Asia/Shanghai).
- Web activation: `2026-11-27 09:43:20.938212749` Asia/Shanghai.
- Public and server-local health after activation:
  `{"status":"ok","version":"0.21.3"}`.

## Shipped behavior

Daily content generation keeps the 10-category rotation (`ROTATION`) but
switches to dynamic sub-theme mode from rotation loop 2 onward (or whenever a
static slot name already exists). `content_gen.py` collects all previously used
sub-themes from both `daily_contents` and active `content_revisions`
(`pending`/`approved`/`released`), injects same-category forbidden sub-themes
into the prompt, validates that the model's proposed `theme_zh` and `theme_en`
are non-placeholder, distinct from broad category names, and unique across the
library, and preserves the validated titles instead of overwriting them with the
30-day static rotation name.

In the live database, the 2 published loop-2 duplicates and 7 upcoming
approved/pending drafts (`2026-11-26` through `2026-12-04`) were renamed to
match their actual lesson content (syncing both `daily_contents` and
`content_revisions`), leaving zero duplicate sub-themes across the entire
library.

## Guarded deployment

`deploy/release_dynamic_subtheme.py` reused the guarded feedback flow with an
exact two-file backend patch (`app/config.py`, `app/utils/content_gen.py`),
built from a clean `git archive HEAD` snapshot so all other live backend modules
remain untouched.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261127-093830`
- Release state: `releases/achievement-20261127-093830/state.json`
- Previous backend/Web: `backend-20261127-085300` / `web-20261127-085300`
- Current backend/Web: `backend-20261127-093830` / `web-20261127-093830`
- Candidate image:
  `sha256:47136d4cb88107917768bbf2f52f14b220a4634145eed5be8d3f22b3d6731fb3`
- Previous/rollback image:
  `sha256:f7866736820d146b37612235be6d44d0238418330a58b3c968b0da68ec10dcd3`
- Rollback tag: `easyspeak-api:rollback-20261127-093830`

## Artifact hashes

- Manifest SHA-256:
  `fd5fbd2a9535eb10a3e9ae3ee963d8b51e4e21200677c489cf39c7e611654869`
- Backend archive SHA-256:
  `fcfd0c43291961b533e4d32b72ec1c426f1d919161177a1e273ecc00a8e55e62`
- Web archive SHA-256:
  `6e029970e023677bb9981b026094d3833c1e79939ff9246a3ffdb65f19e30643`
- Public index SHA-256:
  `7f8aec3b34b71b852dee0636319498496d9601216b9c71a4b24545116499c98f`
- Public service worker SHA-256:
  `79fddb455c38dc3e1aa041f8fe94ded122efb717f967d65ba74682c172c7546e`
- Public main CSS (`assets/index-BnYGUr40.css`) SHA-256:
  `8c34377790c49c463291f9991a4fdb52d1e6ecaa5431c013da63cf5197c87686`
- Public main JS (`assets/index-ClJBXGPs.js`) SHA-256:
  `16668a7e693e7d8c382b1eacf8b68c7d8b713a7e4b9a5cbcb95552e97f2775a5`
- Database backup: `database.dump`, 642829 bytes, mode `0600`, SHA-256
  `b8fc4c0fbadea5d417c68fc3e400f124417569f0688d5747b2415419ebdeb369`.

## Verification

- Backend pytest (`tests/test_admin_content_ai.py`, `tests/test_autofill.py`): 57/57 passed.
- Playwright `tests/changelog.spec.ts`: 19/19 passed.
- Candidate-image isolated SQLite smoke passed with network disabled.
- Live DB deduplication check after renaming `2026-11-26`~`2026-12-04`: `DUP_DAILY: {}`, `DUP_ALL: {}`.
- Live container dry-run `build_prompt(db, date(2026, 12, 5))` confirmed `dynamic_theme=True` with existing same-category themes injected.
- Public `/api/v1/health`, `/`, `/sw.js`, `/manifest.webmanifest`, main CSS and main JS returned `200` and matched the release manifest byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261127-093830
umask 022
python3 release_dynamic_subtheme.py rollback \
  --release 20261127-093830 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```

After rollback, verify public `/api/v1/health`, `/` and `/sw.js`.
