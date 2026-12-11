# v0.28.16 - Unified Live AI Progress Bars Across Generation and Review - 20261211-095812

Date: 2026-12-11 09:58:12 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.15"}`
- Version: **0.28.15 -> 0.28.16** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `e83856f` (`e83856f16f5c3d70866f2d876f216db62336de5a`)
- Web release identity: `20261211-095812`; changelog label `2026-12-11 09:58:12` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-11T02:02:56.122931182Z` (`2026-12-11 10:02:56` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.16"}`

## Shipped changes

- **Backend real-time stage & progress reporting (`backend/app/utils/content_gen.py`, `backend/app/utils/gen_jobs.py`, `backend/app/utils/autofill.py`, `backend/app/routers/quiz.py`)**:
  - Wired `on_thinking` + `on_delta` + `on_status` callbacks in `content_gen._chat` and `generate_day_content` so reasoning models emit live thinking progress (`10%–32%`) before the first output token arrives, followed by streaming (`32%–92%`), validating (`93%`), repairing (`25%` on retries), saving (`95%`), and completion (`100%`).
  - Added `update_job_status` (throttled `>= 0.45s` with immediate stage transitions) and `_start_progress_bridge` for non-streaming cover image jobs (`start_image_job`, `start_revision_image_job`, `start_category_image_job`), per-question `on_progress` reporting in `prewarm_content_distractors`, and exposed `stage` + `stage_label` in `gen_jobs.list_issues` while scoping `base_hash` lookup strictly to content jobs (`preview`, `regenerate`, `autofill`).
- **Unified frontend live progress UI (`web/src/components/AIJobProgress.tsx`, `web/src/lib/aiJobProgress.ts`, `web/src/styles/admin.css`, `web/src/types/admin.ts`)**:
  - Built reusable `AIJobProgressCard`, `AIJobProgressModal`, and `pollGenJob` components displaying step pills, accessible `role="progressbar"` fill bars, numeric percentages, stage labels, provider/model badges, and live elapsed seconds across desktop and `360px` mobile viewports.
  - Wired synchronous live progress across:
    - 「每日课程 → 生成异常 → 重新生成」（`AdminContentWorkspace.tsx`）
    - 「每日课程 → 单日编辑 → 替换预览 / 生成主题封面 / 预热干扰项」（`Admin.tsx`）
    - 「每日课程 → 内容审核 → 重试生成封面」（`DayReviewFocusModal.tsx`）
    - 「大类封面 → 重新生成大类 / 单日封面」（`Admin.tsx`）
    - 「口语题库 → AI 补题」（`AdminSpeakingWorkspace.tsx` 增加实时 `已耗时 Xs` 计时）

## Guarded Web + Backend deployment

`deploy/release_v02816.py` deployed the 5-file backend patch (`app/config.py`, `app/routers/quiz.py`, `app/utils/autofill.py`, `app/utils/content_gen.py`, `app/utils/gen_jobs.py`) alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261211-095812`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261211-095812/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261211-085609` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261211-085609`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261211-095812` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261211-095812`
- Candidate image: `sha256:c079ca857e5018a1d607ad8353e1bc634425588d474d43de40736d5293644be` (`easyspeak-api:achievements-20261211-095812`)
- Rollback image: `sha256:2e516cc9a6b9e137b0e72b947c84c6d4fc8920a09b865f443af1115281a24f58` (`easyspeak-api:rollback-20261211-095812`)
- Database backup: `database.dump`, `4005480` bytes, SHA-256 `bde7b2035a49ff2cb409c01ff8e2ac1bec26883dc5ce970ef2dc6f6eed3571b9`
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink restored.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.15` until the administrator edits user-facing release notes and clicks「正式发布热更新」in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.16.zip`
- Size: `4595124` bytes
- SHA-256: `81259326f2c359bf8a99f66d3dc76f18b76f4cd2040245e0555bc70e872046bb`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.15` (`pending_ota.version = "0.28.16"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `cd web && npm run build` (`184` Workbox precache entries, `6723.68 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `38377` bytes) SHA-256: `50284a4a91e105431919b6a193113a03bfad875b80cb8e2fad8aa352ffb9f736`
- Web archive (`web.tar.gz`, `4570425` bytes) SHA-256: `b04a66a8c3354ed5b3041a1c2c17dfd077346c8757bf268ee911a09dfc90a686`
- Release `manifest.json` (`21142` bytes) SHA-256: `ce1c73af90f73392b459a38bb1f6545c19f76e3839c82577a84c189b0c67c952`
- Public `index.html` (`3044` bytes) SHA-256: `150c143f8422e12b66db2369c5287776f526574ec68b633b8da26665481cf8ad`
- Public `sw.js` (`15226` bytes) SHA-256: `0532bc5fade6d784acf1ea0557c579abb65f4ea65ac63741b5ef5f14f0d5f011`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote isolated `--network none` smoke (`release_v02816_smoke.py` inside `easyspeak-api:achievements-20261211-095812`): passed (`{"status": "ok", "version": "0.28.16", "health": {"status": "ok", "version": "0.28.16"}, "job_stage_verified": true, "issues_stage_verified": true, "non_date_jobs_verified": true}`).
- Backend unit tests (`test_admin_ai_providers_and_day_audit.py`: **10/10 passed**; plus `test_admin_content_ai.py`: **49/49**, `test_autofill.py`: **10/10**, `test_publication_quality.py`: **38/38**, `test_quiz_distractor_prewarm.py`: **5/5**, `test_admin_speaking.py`: **10/10** prior to the `0.28.16` version bump).
- Web lint & build (`cd web && npm run lint && npm run build`): passed (`0` errors, `184` precache entries).
- Playwright E2E (`tests/changelog.spec.ts` + `tests/admin-workspace.spec.ts`: **78/78 passed** after version bump; full admin suite `admin-workspace`, `admin-covers`, `admin-prewarm`, `admin-speaking`, `admin`: **49/49 passed** prior to version bump).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.16"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`15226` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /downloads/ota/easyspeak-ota-0.28.16.zip` -> `200`, `4595124` bytes, SHA-256 matched
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.15"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261211-095812
umask 022
python3 release_v02816.py rollback \
  --release 20261211-095812 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
