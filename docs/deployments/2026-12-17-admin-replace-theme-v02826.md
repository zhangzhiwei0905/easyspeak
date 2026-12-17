# v0.28.26 - Admin Whole-Day Theme Replacement with Learner-Data Guard - 20261217-110637

Date: 2026-12-17 11:06:37 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.25"}`
- Version: **0.28.25 -> 0.28.26** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `3adeb7c` (`3adeb7c0e258bf6e88ab567652fbdeb4432ca786`)
- Web release identity: `20261217-110637`; changelog label `2026-12-17 11:06:37` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-17T03:12:35.295373848Z` (`2026-12-17 11:12:35` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.26"}`

## Shipped changes

- **Admin whole-day theme replacement backend (`backend/app/utils/content_gen.py`, `backend/app/utils/publication.py`, `backend/app/utils/gen_jobs.py`, `backend/app/routers/admin.py`)**:
  - Extended `build_prompt` and `generate_day_content` with `_current_day_themes`, `_merge_excluded_themes`, `force_new_theme`, `override_category`, `override_theme`, `extra_excluded_themes`, and blank `theme_en` auto-fill support.
  - Added `day_theme_replace_guard` checking `LearnSession`, `LearnSessionDraft`, `UserProgress`, `Favorite`, `ReviewLog`, `QuizRecord`, `MemoryState`, `MemoryAssessment`, and `MemoryEvent`, blocking whole-day theme replacement whenever learner records already reference the date.
  - Added `start_replace_theme_job` (`replace_theme`): generates lead `intermediate` tier first to lock unified theme metadata, concurrently generates `beginner` & `advanced` tiers on separate DB sessions, atomically stages all 3 `pending` revisions and supersedes old active revisions without inheriting old theme artwork (`inherit_sibling_image=False`, `inherit_image=False`), and launches one fresh cover-image job.
  - Added `GET /api/v1/admin/content/day/{target}/replace-theme-preview`, `POST /api/v1/admin/content/day/{target}/replace-theme`, and running `replace_theme` day-summary state handling.
- **Admin Content Review theme replacement UI (`web/src/components/AdminReplaceThemeModal.tsx`, `web/src/components/AdminContentWorkspace.tsx`, `web/src/components/ContentReviewQueue.tsx`, `web/src/components/DayReviewFocusModal.tsx`, `web/src/types/admin.ts`, `web/src/lib/contentReview.ts`, `web/src/styles/admin.css`)**:
  - Added `替换主题` actions on both review list rows and `DayReviewFocusModal` header (opening `AdminReplaceThemeModal` cleanly stacked above the focus modal with nested Escape support).
  - Supports both `AI 自动换新主题` (`auto`, optional category switch) and `自定义指定主题` (`custom`, category + Chinese theme + optional English theme auto-filled by AI), live 4-step / 3-tier progress tracking, `原主题 -> 新主题` diff summary, `查看新草稿` jump-to-review shortcut, and blocked warning alert when learner records exist.
- **Release metadata, tests & guarded deploy tooling (`backend/app/config.py`, `backend/tests/test_replace_theme.py`, `web/src/lib/changelog.ts`, `web/tests/admin-workspace.spec.ts`, `web/tests/changelog.spec.ts`, `deploy/release_v02826.py`, `deploy/release_v02826_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.26`, updated `APP_CHANGELOG` & tests, added unit + E2E tests, and created the 5-file guarded release wrapper and `--network none` offline SQLite smoke check.

## Guarded Web + Backend deployment

`deploy/release_v02826.py` deployed the 5-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving server `.env`, database data, and unrelated runtime files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261217-110637`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-093121` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-093121`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-110637` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-110637`
- Candidate image: `sha256:ca14f9176b74249f9ef1ab8991e6b94ecaf72be9b02acd7b5c8b1172d8d0947e` (`easyspeak-api:achievements-20261217-110637`)
- Rollback image: `sha256:e17e5e914c8013c6f4c6ee6b61812119ac61542b3780adbcc2c3f32ffcc1d9fe` (`easyspeak-api:rollback-20261217-110637`)
- Database backup: `5786228` bytes, SHA-256 `2f351f67e3fb30b242a86a473bfa21dedd24c432d9ead23f46d90ec2ca6b4e2e`
- Verified staged Web permissions (`BAD_DIRS=0`, `BAD_FILES=0`) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.25`, published by admin at `2026-12-17T01:49:06.321775+00:00`, until the administrator fills user-facing release notes and publishes `0.28.26` in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.26.zip`
- Remote upload via `deploy/publish_ota.py ota --version 0.28.26 --min-native-version 0.28.2 --min-native-build 8 --skip-build`
- Size: `4633022` bytes
- SHA-256: `d0c3374c499a7eedb5a2e0d3a3d4ef323b93b616ab45b5520986b46cfdeb21ae`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.25` (`pending_ota.version = "0.28.26"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`187` precache entries, `6860.88 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `69302` bytes) SHA-256: `972869feafc293af2ae190753fb3cf0a64e0a5b5c65cc51364bd62daadbaf702`
- Web archive (`web.tar.gz`, `4608293` bytes) SHA-256: `b2ed4129b42d1607d7a88039317262299ade60b5a6e8f143af9ef8210ed4af7d`
- Release `manifest.json` (`21500` bytes) SHA-256: `9ab6177eb8bce3eb2b16d4ba54d74e891cd1c047a5c3361f2c5ba4b27ada8146`
- Public `index.html` (`3052` bytes) SHA-256: `e4dadcf11abbccdc13b5f1cd367010aeb698133162e2d0ae3aa914f1b909f0d7`
- Public `sw.js` (`15421` bytes) SHA-256: `08156f6fd638111cac278eb3c48398617b1e7ae5bc4a6d49dda021844c97a91c`
- Staged OTA archive (`easyspeak-ota-0.28.26.zip`, `4633022` bytes) SHA-256: `d0c3374c499a7eedb5a2e0d3a3d4ef323b93b616ab45b5520986b46cfdeb21ae`

## Verification

- Backend unit suites (`tests/test_replace_theme.py`, `tests/test_publication_quality.py`, `tests/test_content_audit.py`, `tests/test_autofill.py`): **58 passed** (`6.581s`).
- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99 passed** (`1.589s`).
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02826_smoke.py`): passed (`{"status": "ok", "version": "0.28.26", "replace_preview_ok": true, "learner_guard_409_ok": true, "prompt_exclusion_ok": true, "production_database_touched": false}`).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): passed (`0` errors; `187` Workbox precache entries, `6860.88 KiB`).
- Playwright E2E (`tests/changelog.spec.ts`, `tests/admin-workspace.spec.ts`): **93 passed** (`38.9s`, `0` failed).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.26"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`15421` bytes) -> `200`, SHA-256 matched local `web/dist`
  - `GET /downloads/ota/easyspeak-ota-0.28.26.zip` -> `200`, `4633022` bytes, SHA-256 `d0c3374c499a7eedb5a2e0d3a3d4ef323b93b616ab45b5520986b46cfdeb21ae` matched `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.25"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

1. Verify Web behavior on `https://easyspeak.amazingzz.xyz/admin` (`每日课程 → 内容审核` row action & `单日聚焦审核 → 替换主题`, auto/custom flows & learner-data guard).
2. When ready to push a mobile update (note: this release updates Admin UI/backend only), open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), enter user-facing release notes for `0.28.26`, preview the update dialog, and click **正式发布热更新**.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261217-110637
umask 022
python3 release_v02826.py rollback \
  --release 20261217-110637 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
