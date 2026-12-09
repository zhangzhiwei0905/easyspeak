# v0.28.12 - Admin Users Operational Analytics, Merged Funnel & Customizable Table - 20261209-200624

Date: 2026-12-09 20:06:24 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.11"}`
- Version: **0.28.11 -> 0.28.12** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `e40dc52` (`e40dc5294e750cdd48c39e796f8e80f910b625b`)
- Web release identity: `20261209-200624`; changelog label `2026-12-09 20:06:24` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-09T12:11:32.777066041Z` (`2026-12-09 20:11:32` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.12"}`

## Shipped changes

- **Admin Users analytics & server-side query upgrades (`backend/app/schemas/admin.py`, `backend/app/routers/admin.py`, `backend/tests/test_admin_users_analytics.py`)**:
  - Added synchronous `GET /api/v1/admin/users/analytics?days=7|14|30` returning multi-day trends (`daily_trend`), D1/D3/D7 registration retention cohorts (`retention_cohorts`), `activity_breakdown`, `streak_breakdown`, `version_health`, `quota_buckets`, and `survey_summary` with O(1) SQL queries.
  - Upgraded synchronous `GET /api/v1/admin/users` with combinable server-side search (`q`), dimension filters (`only_new`, `activity`, `streak`, `platform`, `difficulty`, `version`, `has_conversation`, `quota_bucket`, `reminder`, `survey`), sorting (`sort_by`, `sort_dir`), and pagination (`page`, `page_size`, `filtered_total`, `pages`), preserving backward compatibility when `page` is omitted.
- **Unified Admin「用户管理」& merged「学习漏斗」workspace (`web/src/components/admin/*`, `web/src/pages/Admin.tsx`, `web/src/types/admin.ts`, `web/src/styles/admin.css`, `web/package.json`)**:
  - Removed standalone「学习漏斗」from the admin sidebar, widened the container (`.admin--wide`), and unified KPI drill-down cards with three sub-tabs:「运营分析」(default),「学习漏斗」, and「用户列表」.
  - Added tree-shaken `echarts` SVG visualization (`AdminEChart.tsx`) powering the 7/14/30-day multi-series trend chart, difficulty distribution donut, and daily funnel chart (responsive light/dark theming, reduced-motion support, and 375px zero-overflow clipping).
  - Implemented customizable user table (`AdminUsersTableTab.tsx`, `userColumns.ts`) supporting 16 optional data columns + pinned `user` & `actions`, 5 presets, visibility toggles, drag/button reordering persisted in `localStorage` (`easyspeak_admin_users_cols_v1`), 20/50/100 pagination, 3-state sorting, and the right slide-over detail drawer (`AdminUserDrawer.tsx`:概览资料 / 学习轨迹 / 通知推送 + quota/delete actions).
- **Interactive design prototype (`design/admin-users-redesign-demo/`)**:
  - Archived the approved Phase 1 offline HTML demo (`index.html`, `styles.css`, `data.js`, `app.js`).

## Guarded Web + Backend deployment

`deploy/release_v02812.py` deployed the 3-file backend patch (`app/config.py`, `app/routers/admin.py`, `app/schemas/admin.py`) alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261209-200624`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261209-200624/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261209-164944` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261209-164944`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261209-200624` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261209-200624`
- Candidate image: `sha256:384c4801b57e9b574492384887ba9fc34cdd4046c07303bd494d69146b29bbcf` (`easyspeak-api:achievements-20261209-200624`)
- Rollback image: `sha256:7181bb6c944133da6d46536040de118b6f609957f5803f1b26b35f3d3a3c46ab` (`easyspeak-api:rollback-20261209-200624`)
- Database backup: `database.dump`, `3416048` bytes, SHA-256 `54946d2087302aa3881d852c4c96297f1cd328a099cccbe8be29cc748117f3d0`
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

No native iOS/Android rebuild is required because only backend handlers/schemas and frontend JS/CSS changed. Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.11` until the administrator edits user-facing release notes and clicks「正式发布热更新」in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.12.zip`
- Size: `4581448` bytes
- SHA-256: `63907703b81a4582732ae956ff46a70cc8c617d3f9a4bd0828492afb14589468`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.11` (`pending_ota.version = "0.28.12"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`183` Workbox precache entries).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `68d8d51aaee052095bfb3f973db9e4a5e2e1d215f32a3dee71cc6415bc734f5c`
- Web archive (`web.tar.gz`) SHA-256: `73625632c43b5e5deb981f1c3a46e59f926986755d5b3573e81c9746402384be`
- Release `manifest.json` SHA-256: `c9693afa7e2a603fce47c1b0480aaf9cd99dd8eea286f430829c7c1b58f1c081`
- Public `index.html` (`3044` bytes) SHA-256: `7a41cba2f726630d9ba5393f0d22d4b7d23d8d5bfda36e8e3b4bd5355cc98ae4`
- Public `sw.js` (`15172` bytes) SHA-256: `2b73027180b0b0d861f5a0af45bb0ae57d3009af7b0613b381eb2209809a16b7`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote isolated `--network none` smoke (`release_v02812_smoke.py` inside `easyspeak-api:achievements-20261209-200624`): passed (`{"status": "ok", "version": "0.28.12", "health": {"status": "ok", "version": "0.28.12"}, "analytics_verified": true, "users_pagination_verified": true, "funnel_summary_verified": true}`).
- Backend unit suite (`test_admin_users`, `test_admin_users_dashboard`, `test_admin_new_users`, `test_admin_users_analytics`, `test_client_version_tracking`, `test_learning_funnel`, `test_reminder_plan`, `test_publication_quality`): **67/67 passed**.
- Web lint (`npm --prefix web run lint`, 206 files, 0 errors, 6 pre-existing warnings outside `web/src/components/admin/*`) & Web/Mobile builds passed.
- Playwright E2E (mocked API context):
  - `tests/changelog.spec.ts` + `tests/admin.spec.ts` (post-bump `v0.28.12`): **80/80 passed**.
  - Prior `tests/admin.spec.ts` + `tests/admin-redeem.spec.ts`: **26/26 passed** (375px mobile zero-overflow verified).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.12"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`15172` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.11"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261209-200624
umask 022
python3 release_v02812.py rollback \
  --release 20261209-200624 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
