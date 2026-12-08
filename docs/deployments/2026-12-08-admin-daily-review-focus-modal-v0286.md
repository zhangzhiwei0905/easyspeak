# v0.28.6 - Admin Daily Review Date-Theme Selector & Focus Modal - 20261208-144930

Date: 2026-12-08 14:49:30 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.5"}`
- Version: **0.28.5 -> 0.28.6** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: redesign Admin 「每日课程 → 内容审核」 into outer date-theme selection cards with date/theme search and a wide day-focused review modal for reviewing all difficulty tiers of the selected day).
- Work commit: `6424046`
- Web release identity: `20261208-144930`; changelog label `2026-12-08 14:49:30` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-08T07:32:27.872568321Z` (`2026-12-08 15:32:27` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.6"}`

## Shipped changes

- **Shared daily content review helpers (`web/src/lib/contentReview.ts`)**:
  - Extracted shared status/cover/generation/audit formatting helpers, `dedupeActiveRevisions()`, `shanghaiCalendarDate()`, `relativeDayTag()` (`今日` / `明日`), and `leadRevisionOfDay()`.
- **Outer date-theme selector (`web/src/components/ContentReviewQueue.tsx`, `web/src/styles/admin.css`)**:
  - Updated review pagination to `PAGE_SIZE = 60` (multiple of 3) to avoid splitting same-day tiers across pages.
  - Replaced inline preview walls and accordions with compact `.admin-day-card` date-theme selector cards featuring real-time date/theme search filtering, a quick「聚焦审核今日」entry when today's Shanghai date is present, per-day batch checkboxes (with indeterminate state), cover flags, day-level actions, and clickable tier shortcut chips.
- **Day-focused review modal (`web/src/components/DayReviewFocusModal.tsx`, `web/src/components/AdminContentWorkspace.tsx`, `web/src/components/AdminDayAuditModal.tsx`)**:
  - Added three-part `DayReviewFocusModal` (`z-index: 60`) with sticky day header (cover, date/theme, release time, prev/next day switcher, date-theme dropdown, stacked「AI 审核本日」trigger at `z-index: 70`, and `Escape` guard when the AI audit modal or mutation is active).
  - Supports `三档总览` side-by-side preview of final push phrases/words and AI scores/summaries as well as single-tier deep review (`替换对比` / `短语` / `单词`, cover retry, audit revert, auto-advance to next pending tier on publish, and day-level batch approval), keeping zero horizontal overflow at `375px`.
- **Guarded release scripts (`deploy/release_v0286.py`, `deploy/release_v0286_smoke.py`)**:
  - Added config-only backend version bump release wrapper (`app/config.py`) and isolated SQLite `--network none` smoke verification.

## Guarded Web + Backend deployment

`deploy/release_v0286.py` deployed the 1-file backend version bump (`app/config.py`) alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261208-144930`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261208-144930/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261208-111600` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261208-111600`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261208-144930` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261208-144930`
- Candidate image: `sha256:4c0a5f06d4fd42a51d6ff054a71a167871533758fd9cdc967a15c1e2e8777277` (`easyspeak-api:achievements-20261208-144930`)
- Rollback image: `sha256:6b56507f17737fcd6dcc759dcf4593611e533cd60ed7099cf4973796452d3be5` (`easyspeak-api:rollback-20261208-144930`)
- Database backup: `database.dump`, `2710204` bytes, SHA-256 `180b77480aaba1c500c3293061bbab8f910755b57eededac19ad97d19f41cb77`
- Base-image note: `docker.m.daocloud.io` returned `401 Unauthorized` on `HEAD /v2/library/python/manifests/3.11-slim` after local `python:3.11-slim` and BuildKit cache had been pruned on `aliyun`; pulled `registry-1.docker.io/library/python:3.11-slim` (`sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34`) via the host proxy and tagged `python:3.11-slim`, after which `release_v0286.py build` completed cleanly without modifying `Dockerfile` or daemon configuration.
- Verified `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.5` until the admin edits user-facing release notes and clicks 「正式发布热更新」 in Admin 「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.6.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.6.zip` (`chmod 644`)
- Size: `3752665` bytes
- SHA-256: `25f81a2d1255f08dddd447eff10158b8468864d15a6c806d72365b84ac470c57`
- Compatibility baseline: `min_native_version = "0.26.1"`, `min_native_build = 4`, `mandatory = false`
- Live OTA preserved untouched: `0.28.5` (`pending_ota.version = "0.28.6"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build`.

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `4377c10915585e898e7f655e014b20858e0ef9cdeaa55a2b7ef6a570a301527e`
- Web archive (`web.tar.gz`) SHA-256: `0aa7dcfbb8b6a74212868111ff98d59c99530ce7f4aae94b724a223bdbd2c438`
- Release `manifest.json` SHA-256: `593009380f10d36d81576b8957e1d1a6bd0e59b5aedc51475ed67bf46b119dbc`
- Public `index.html` (`3036` bytes) SHA-256: `e73df64d9873337c492c65c7127f847bfff6da3cc71bc14daaa66151429ce9f4`
- Public `sw.js` (`13248` bytes) SHA-256: `2c5e11bdf56d947c135bf6df2f5f651427f595c95378febc6f4aa93bf890c68c`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -v`): 99/99 passed.
- Web lint (`cd web && npm run lint`) & Web/Mobile builds (`npm run build`, `npm run build:mobile`): 0 errors.
- Playwright suites (`tests/changelog.spec.ts`, `tests/admin.spec.ts`, covering 375px mobile modal/list overflow, date-theme filtering, focus modal 3-tier overview + single-tier deep review, date switching, stacked AI audit modal, and today shortcut auto-advance): **69/69 passed**.
- Local & server isolated `--network none` smoke (`release_v0286_smoke.py`): passed (`{"status": "ok", "version": "0.28.6", "health": {"status": "ok", "version": "0.28.6"}, "revision_list_preview_verified": true, "revision_detail_payload_verified": true}`).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.6"}`
  - `GET /` (`3036` bytes) and `GET /sw.js` (`13248` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `HEAD /downloads/ota/easyspeak-ota-0.28.6.zip` -> `200` (`Content-Length: 3752665`)
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.5"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261208-144930
umask 022
python3 release_v0286.py rollback \
  --release 20261208-144930 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
