# v0.27.1 - Admin Users API performance optimization - 20261204-103952

Date: 2026-12-04 10:39:52 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.0"}`.
- Version: **0.27.0 -> 0.27.1** (PATCH: eliminate 4N `public_memory` N+1 queries, merge duplicate activity log scans into PostgreSQL date-grouped queries, and offload sync admin user endpoints to FastAPI threadpool).
- Work commit: `66459f7`.
- Release metadata commit: `28e058c`.
- Web release identity: `20261204-103952`; changelog label `2026-12-04 10:39:52` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-04 11:06:58` Asia/Shanghai (`2026-12-04T03:06:58.219079978Z`).
- Public health after activation: `{"status":"ok","version":"0.27.1"}`.

## Performance bottleneck & fixes

- **Root cause**: On `v0.27.0` (173 users), `GET /api/v1/admin/users` took `1,263.8 ms` end-to-end inside `easyspeak-api-1`, with **`1,236.6 ms` (97.8%)** spent in a per-user N+1 loop calling `public_memory(db, user.openid)` (4 queries per user = ~692 extra SQL round trips), plus an unused `UserProgress` query and double scans on `LearnSession`/`QuizRecord`/`ReviewLog`.
- **Changes**:
  - `backend/app/utils/memory_projection.py`: added `public_memory_summaries()` to compute `(learned_items, avg_mastery)` for all users in 2 grouped queries (public `Word` + `Phrase` with formal `UserProgress` membership), matching `public_memory()` 100%.
  - `backend/app/routers/admin.py`: skipped redundant `UserProgress` query when `memory_enabled(db)` is active, consolidated `LearnSession`/`QuizRecord`/`ReviewLog` aggregates + active Shanghai dates into 3 single-pass queries via `_load_activity_aggregates()` (using PG `timezone('Asia/Shanghai', timezone('UTC', ...))` date grouping), added fast empty-user short-circuit, and converted `list_users`, `get_users_new_summary`, and `mark_users_seen` from `async def` to `def` for threadpool execution.

## Guarded deployment

`deploy/release_admin_users_perf_v0271.py` deployed the scoped 3-file backend patch alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261204-103952`
- Release state: `releases/achievement-20261204-103952/state.json`
- Previous backend/Web: `backend-20261204-093357` / `web-20261204-093357`
- Current backend/Web: `backend-20261204-103952` / `web-20261204-103952`
- Candidate image: `sha256:7560a2212004d6c3337f2e34f54c420db33e22ca1fa5063032af4af7282675e7` (`easyspeak-api:achievements-20261204-103952`)
- Previous/rollback image: `sha256:764805fc561984613373cf4d9a703f70bc28c80f8eac2bbc07fccd88e4c32531` (`easyspeak-api:rollback-20261204-103952`)
- Database backup: `database.dump`, `1108957` bytes, SHA-256 `202dcf2045e9f23f6b29ddcd811a1e820fdc480311e55d52e11e851ccae71c92`

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `bd3ccb69632d8633456caa4590a349e2e397730976d944ccec4c956a1ae52cdb`
- Web archive (`web.tar.gz`) SHA-256: `283daab2b49feb7c3523881924c115e6ef576a2494f3ed0c6c554c3d4e4f3077`
- Public `index.html` SHA-256: `dacb09b41da8c080b1295a25caf3a1f9df702ceb8d256c13d6a91ee9f2d3afa6`
- Public `sw.js` SHA-256: `0c26222f96a86fe5f38f704d6796b6b51bd8128397e4e0e32a65898c1a1fd1be`
- Public main JS (`assets/index-4Rj8xOZs.js`) SHA-256: `6234dc2c272927ccdbf4ba4f4a561e1376ee4364aa54b91b8808215232643c27`
- Public main CSS (`assets/index-Cn4DLixB.css`) SHA-256: `9404cc73259fdc2b5ffcb22f4093a32c2dccda31650f7038a20b5648249aa962`

## Verification & Latency Comparison

- Backend unit tests (`test_admin_users_dashboard`, `test_difficulty_content`, `test_db_deadlock_guards`): 15/15 OK.
- Web lint/build (`cd web && npm run lint && npm run build`): 0 lint errors, clean build.
- Playwright (`tests/changelog.spec.ts`, `tests/admin.spec.ts`): 40/40 passed.
- Isolated candidate-image smoke (`admin_users_perf_v0271_release_smoke.py`) passed on server (`{"status": "ok", "version": "0.27.1", "queries": 11}`).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.1"}`.
  - Public `/`, `/sw.js`, `/assets/index-4Rj8xOZs.js`, and `/assets/index-Cn4DLixB.css` returned `200` and matched manifest SHA-256 byte-for-byte.
  - Live `GET http://127.0.0.1:8000/api/v1/admin/users` inside `easyspeak-api-1` (now 192 users, 145,949 bytes, 14-day trend):
    - Before (`v0.27.0`, 173 users): **`1,263.8 ms`**
    - After (`v0.27.1`, 192 users): call 1 **`50.0 ms`**, call 2 **`31.3 ms`** (`~25x–40x` faster, `200 OK`)

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261204-103952
umask 022
python3 release_admin_users_perf_v0271.py rollback \
  --release 20261204-103952 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
