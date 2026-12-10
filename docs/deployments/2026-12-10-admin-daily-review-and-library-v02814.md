# v0.28.14 - Conclusion-First Admin Content Review & Date-Aggregated Content Library - 20261210-162254

Date: 2026-12-10 16:22:54 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.13"}`
- Version: **0.28.13 -> 0.28.14** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `b20a5e4` (`b20a5e419169f169fb43eb043b708a7809c25874`)
- Web release identity: `20261210-162254`; changelog label `2026-12-10 16:22:54` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-10T08:28:26.315047779Z` (`2026-12-10 16:28:26` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.14"}`

## Shipped changes

- **Conclusion-first Admin daily content review & converged statuses (`backend/app/routers/admin.py`, `web/src/components/ContentReviewQueue.tsx`, `web/src/components/DayReviewFocusModal.tsx`, `web/src/components/AdminDayAuditModal.tsx`, `web/src/lib/contentReview.ts`, `web/src/lib/publicationState.ts`, `web/src/styles/admin.css`)**:
  - Updated `GET /api/v1/admin/content/revisions` to return per-date `day_summaries` (aggregating tier generation progress, active running jobs, AI pass/flag counts, replacement totals, average scores, and workflow counts even under status filters) and converged `audit_state` aliases (`passed` matching `pass|revised`, `pending_audit` matching `unaudited|reverted`).
  - Redesigned `ContentReviewQueue` into a compact conclusion-first board showing date/theme, content generation conclusion (`已生成 3/3` / `待补全 X/3` / `生成中 X/3`), AI review conclusion, and workflow status; clicking any row opens `DayReviewFocusModal` for full multi-tier inspection, AI conclusions, and before/after diffs (`修改对比`).
  - Converged workflow labels to `待评审` / `已评审未发布` / `已发布` / `已驳回` and AI labels/filters to `待 AI 评审` / `AI 评审通过` / `AI 预警`.
- **Date-aggregated Admin content library (`backend/app/routers/admin.py`, `web/src/components/AdminContentLibrary.tsx`, `web/src/components/AdminContentWorkspace.tsx`, `web/src/components/AdminPager.tsx`, `web/src/types/admin.ts`)**:
  - Added `GET /api/v1/admin/content/library/days` extracting shared `_apply_library_filters()` while preserving `GET /api/v1/admin/content/library` compatibility; paginates by distinct dates (PostgreSQL/SQLite safe) and batch-loads `phrases_preview`, `words_preview`, and per-tier `matched` search flags.
  - Built date-aggregated library cards showing cover, Chinese/English theme, category, introduction, inline `初级 / 中级 / 高级` tier tabs, search-match highlighted preview chips, inline expand/collapse of all entries, and direct AI audit/editor triggers.

## Guarded Web + Backend deployment

`deploy/release_v02814.py` deployed the 2-file backend patch (`app/config.py`, `app/routers/admin.py`) alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261210-162254`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261210-162254/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261210-102159` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261210-102159`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261210-162254` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261210-162254`
- Candidate image: `sha256:d78172c816cc78017d1690a4d1b64bb78e77312cb30a9c4ee34abc37176423fc` (`easyspeak-api:achievements-20261210-162254`)
- Rollback image: `sha256:fcb09dfa92a177f99ceba37c9a69e2824eebd6de1044d00ab5cb0dbe4016a705` (`easyspeak-api:rollback-20261210-162254`)
- Database backup: `database.dump`, `3763372` bytes, SHA-256 `f6edf6f6b116ae2272df9efa74c40b76bf4d51b91faf8b503e23010c4db32f99`
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink restored.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.12` until the administrator edits user-facing release notes and clicks「正式发布热更新」in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.14.zip`
- Size: `4586153` bytes
- SHA-256: `1cbbe10c0595958be9a7da2056992b39751e52101a7930264dd43726842d28a1`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.12` (`pending_ota.version = "0.28.14"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`183` Workbox precache entries, `6685.75 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `37274` bytes) SHA-256: `4306bfe35ae92859e59223e0fc37f153ecc9b7371ff3b0bbe9026330ef72034c`
- Web archive (`web.tar.gz`, `4561442` bytes) SHA-256: `dfc1563d1288a427e09c334829a9c09df482d285cf7c0538df2d8c9a2d74f0a4`
- Release `manifest.json` (`20742` bytes) SHA-256: `8580f36205842e7aa4e595289f07697b941b27f9ec90687bbae4f418b2ba2b94`
- Public `index.html` (`3044` bytes) SHA-256: `90922958502cd06d5ea5398b074f6014bbecb9b3a58f412ec43b65c723371436`
- Public `sw.js` (`15172` bytes) SHA-256: `a2de2a10bf8e44bcbedcb8c017a8f89d04cd2b66fa67871b22c7bd6101131776`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote isolated `--network none` smoke (`release_v02814_smoke.py` inside `easyspeak-api:achievements-20261210-162254`): passed (`{"status": "ok", "version": "0.28.14", "health": {"status": "ok", "version": "0.28.14"}, "revision_day_summary_verified": true, "library_days_verified": true}`).
- Backend unit tests (`test_publication_quality`: **38/38 passed**; `test_content_audit`, `test_admin_ai_providers_and_day_audit`, `test_difficulty_content`: **17/17 passed**).
- Web lint (`npm --prefix web run lint`, 208 files, 0 errors, 7 pre-existing warnings) & builds (`npm run build:mobile`, `npm --prefix web run build`): all passed.
- Playwright E2E (`tests/changelog.spec.ts`, `tests/admin.spec.ts`, `tests/admin-workspace.spec.ts`, `tests/admin-prewarm.spec.ts`, `tests/audio-email-difficulty.spec.ts`, `tests/feedback-and-nav.spec.ts`): **108/108 passed** (`1.2m`).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.14"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`15172` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /downloads/ota/easyspeak-ota-0.28.14.zip` -> `200`, `4586153` bytes, SHA-256 matched
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.12"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261210-162254
umask 022
python3 release_v02814.py rollback \
  --release 20261210-162254 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
