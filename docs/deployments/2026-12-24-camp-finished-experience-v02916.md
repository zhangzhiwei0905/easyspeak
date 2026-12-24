# v0.29.16 - Camp Finished Status Persistence Fix & Read-Only Graduation Flow - 20261224-110309

Date: 2026-12-24 11:03:09 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.15"}`
- Version: **0.29.15 -> 0.29.16** (`PATCH` bump)
- Work commit: `6184415` (`fix(camp): persist finished status before quota lock, hide home card, and make graduated camp read-only`)
- Release commit: `df78c19` (`feat(release): ship v0.29.16 camp finished state fix and read-only graduation flow`)
- Web release identity: `20261224-110309`; changelog label `2026-12-24 11:03:09` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-24T03:05:11.580226834Z` (`2026-12-24 11:05:11` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.16"}`

## Root cause

1. **后端结营状态被 `lock_quota()` 抹回 `active`**：在生产环境 `SessionLocal(autoflush=False)` 下，用户已完成 Day 7 打卡并设置 `enrollment.status = "finished"`、`enrollment.finished_at = utc_now()` 后，紧接着调用 `grant_camp_completion_reward()`；若该用户已存在 `UserQuota` 行，`lock_quota()` 内部执行的 `db.expire_all()` + `db.refresh(enrollment)` 会静默冲掉尚未 flush 的 `status="finished"` 和 `finished_at`（线上用户 `...628678` 即为 `enrollment id=2`、`done_days=7`、`reward_granted_at=2026-12-23 15:21:09`、`final_json` 88 分 `excellent`，但库里仍为 `status='active'`、`finished_at=None`）。
2. **前后端结营体验未收口**：首页 `pickPrimaryCamp()` / `CampEntryCard` 仍会展示已结营卡片；练习中心「正在开放」仍含已结营营地并提供「进入营地」按钮；后端 `_require_day_access` 与前端 `CampHome` / `CampDay` / `CampOnboarding` / `CampLanding` / `CampReport` 仍允许回看学习步骤或重测 Day 7。

## Shipped changes

1. **后端结营持久化与只读守卫 (`backend/app/utils/camp.py`, `backend/app/routers/camp.py`)**:
   - `grant_camp_completion_reward()` 在 `ensure_quota` / `lock_quota` 之前执行 `db.flush()`，并在 Day 1–6 / Day 7 的 `if all_done:` 分支中先 `db.flush()` 再发完课奖励。
   - `refresh_enrollment_expiry()` 在 `active`/`expired` 且 7 课全部存在 `completed_at` 时自动自愈为 `status="finished"` 并回填 `finished_at = max(completed_at)`。
   - `is_day_unlocked()` 对 `finished` 恒返回 `False`（含 Day 0）；`final_retake_allowed()` 恒返回 `False`。
   - 新增 `_require_not_finished()`，对 `GET /days/{day}`、`POST /onboarding`、`POST /days/{day}/steps/{step}`、`POST /speak`、`POST /roleplay/start`、`POST /roleplay/{sid}/turn`、`POST /roleplay/{sid}/finish` 及非 Day 7 的 `POST /days/{day}/checkin` 统一返回 `403 camp_finished`；保留已结营用户重复 `POST /days/7/checkin` 的只读幂等返回（`reward_seconds=0`，不改库）。
   - `GET /{slug}/phrasebook` 增量返回 `enrollment_status`。
2. **前端首页、练习中心与全路由只读收口 (`web/src/lib/camp.ts`, `web/src/components/CampEntryCard.tsx`, `web/src/pages/CampList.tsx`, `web/src/pages/CampLanding.tsx`, `web/src/pages/CampHome.tsx`, `web/src/pages/CampOnboarding.tsx`, `web/src/pages/CampDay.tsx`, `web/src/pages/CampReport.tsx`, `web/src/pages/CampPhrasebook.tsx`, `web/src/types/api.ts`)**:
   - `pickPrimaryCamp()` 与 `CampEntryCard` 排除 `finished` 训练营，首页不再展示结营用户的打卡进度卡。
   - 练习中心「训练营」将已结营营地从「正在开放」剔除，在「我的训练营」中展示不可点击的**结营记录**卡片（结营日期、7/7 课、结营得分、通关等级）以及「查看成绩单」「随身句卡」双按钮。
   - `CampLanding` / `CampOnboarding` 对已结营直接重定向至 `/camp/:slug/report`；`CampHome` 改为只读结营记录页（无 Day 1–7 可点按钮与补卡入口）；`CampDay` 展示「本训练营已结营」并引导查看成绩单/随身句卡；`CampReport` 移除重测按钮；`CampPhrasebook` 增加结营态返回成绩单按钮。

## Production data repair

Inside `easyspeak-api-1`, scanned all `camp_enrollments` with `status != 'finished'` and all 7 days (`1..7`) completed:

- Repaired: `[(2, '628678', 'travel', 'active', 'None', 'finished', '2026-12-23 15:21:09.744929', True)]`
- Post-repair check: `REMAINING_UNFINISHED_7OF7: 0`

## Guarded Web + Backend deployment

Deployed via `deploy/release_v02916.py` (`umask 022`, 3-file `PATCH_FILES` allowlist: `app/config.py`, `app/utils/camp.py`, `app/routers/camp.py`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261224-110309`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261224-102519` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261224-102519`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261224-110309` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261224-110309`
- Previous image: `sha256:ed720a6c225d801d40ee88d6b1f1b0e6c02bac000a8352fd6e00b608ed70a4b9`
- Candidate image: `sha256:22177d22c5e9de29ea3dec4b9d409487692d27e2caf6334223ac04967c65013f` (`easyspeak-api:achievements-20261224-110309`)
- Rollback image: `easyspeak-api:rollback-20261224-110309`
- Database backup: `9654019` bytes, SHA-256 `dd3537260e4f19d15eb70ab5e1fbd9e2ac9070a8a490902085edc35c219d891c`
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.
- Isolated `--network none` smoke (`v02916_release_smoke.py`): `SMOKE_OK v0.29.16` passed locally and in candidate container.

## Artifact hashes

- `backend-patch.tar.gz` (`23279` bytes): `151ee4a4cc59a523f2c4cc1f3f6fb5ba979fb9aaaf82aadcf3831f902e5fbcd7`
- `web.tar.gz` (`4691773` bytes): `d05623a83ace6163c53acc52d819a088eda8741a40b1362962d811943acff811`
- `manifest.json` (`23400` bytes): `be67f97fc7bcc0767f26b509bb1de67ca6c066789f889060c136f748d12b2504`
- `index.html` (`2994` bytes): `b9902f1304c48773ef2228b845e4639fd0eb1e2e10703982f81883cd66f44443`
- `sw.js` (`16469` bytes): `0d4e668ebc005879092967520937bc7d53e77687856d342dc9d19efded4e6734`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.16.zip`
- Size: `4727500` bytes
- SHA-256: `c566fa4bc3ce35356968c290ff9d659a604a3985cfd47851ac0b8a4a7a868b81`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes auto-prefilled from `web/src/lib/changelog.ts` (`524` chars).
- Live `ota` preserved untouched at **`0.29.15`** (`GET /api/v1/app/release-notes` -> `200`, `current_version = "0.29.15"`).
- Restored local `web/dist` to Web/PWA build.

## Verification

- Pre-release gates:
  - Backend targeted tests (`test_finished_camp_persists_with_existing_quota_and_blocks_relearning`, `test_refresh_enrollment_expiry_auto_heals_stuck_seven_day_active_enrollment`, `test_full_7_day_completion_grants_reward_once`, `test_unified_activity_streaks`) -> `7/7 passed (2.343s)`. (Note: `test_short_checkin_sentence_and_legacy_window_normalization` remains a pre-existing date-expired fixture from `2026-12-17`.)
  - `web`: `npm run lint && npm run build` -> passed (`112ms` lint, `349ms` build).
  - Playwright E2E: `tests/camp.spec.ts` -> `16/16 passed (33.4s)`; `tests/changelog.spec.ts` -> `100/100 passed (4.0s)`.
  - Local & remote isolated smoke (`v02916_release_smoke.py`) -> `SMOKE_OK v0.29.16`.
- Live production checks:
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.16"}`.
  - `GET /` (`2994` bytes), `GET /sw.js` (`16469` bytes), `HEAD /downloads/easyspeak-latest.apk` (`9401090` bytes) -> `200`.
  - `GET https://easyspeak.amazingzz.xyz/api/v1/app/release-notes` -> `200`, `current_version = "0.29.15"`.

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，核对/修改自动预填的 `0.29.16` 更新说明、预览弹窗并点击「**正式发布热更新**」，推送给移动端 App 用户。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261224-110309
umask 022
python3 release_v02916.py rollback \
  --release 20261224-110309 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
