# v0.29.22 - Timed Free-Open Camps, Clean Redeem Flow & iOS Build 13 - 20261226-090111

Date: 2026-12-26 09:01:11 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.21"}`
- Version: **0.29.21 -> 0.29.22** (`PATCH` bump)
- iOS Native Archive: `MARKETING_VERSION = 0.29.22`, `CURRENT_PROJECT_VERSION = 13` (synced `ios/App/App/public/`, ready to Archive & Upload in Xcode)
- Work commit: `33ca496` (`feat(camp): switch camps and quota redeem to timed free-open and redeem-only flow`)
- Release commit: `ff758dc` (`feat(release): ship v0.29.22 timed free-open camps and iOS build 13`)
- Web release identity: `20261226-090111`; changelog label `2026-12-26 09:01:11` Asia/Shanghai
- Public health after activation: `{"status":"ok","version":"0.29.22"}`
- Database schema migrations: None (uses existing `app_settings` keys `camp.<slug>.free_open_mode`, `camp.<slug>.free_open_start_at`, `camp.<slug>.free_open_end_at`; legacy `travel` camp defaults safely to `always_free`).

## Shipped changes

1. **打卡营定时免费开放窗口（默认 3 天）与到期转兑换码（`backend/app/utils/camp.py`, `backend/app/schemas/camp.py`, `backend/app/routers/camp.py`, `backend/app/routers/admin_camp.py`, `backend/app/utils/conversation_sessions.py`）**：
   - 新增 `free_open_mode`（`timed` / `always_free` / `redeem_only`）、`free_open_start_at` / `free_open_end_at`（UTC ISO `Z`）、`free_window_state`（`always_free` / `scheduled` / `open` / `ended` / `redeem_only`）与 `free_enroll_available`。
   - `timed` 模式下仅填开始时间自动按 `+3` 天填充结束时间；未到开始时间展示预告并拦截提前报名（`403 camp_scheduled`）及非白名单兑换；窗口内开放免费参与；到期自动切换为仅兑换码加入（`403 free_window_closed`）。
   - `conversation_sessions` 额度不足 `402` 提示更新为「对话额度不足，请使用兑换码兑换后再试」。
2. **全站隐藏价格/原价/待定价/联系客服购买（`web/src/components/CampEntryCard.tsx`, `web/src/components/CampPromoModal.tsx`, `web/src/pages/CampList.tsx`, `web/src/pages/CampLanding.tsx`, `web/src/pages/Recharge.tsx`, `web/src/pages/Recharge.css`, `web/src/pages/Conversation.tsx`, `web/src/lib/camp.ts`, `web/src/lib/quota.ts`, `web/src/types/api.ts`）**：
   - 移除打卡营全部 `¥`、划线原价、「待定价 / 待管理员定价开放」、「内测折扣 / 限时特惠」与「免费领取」，改为定时开放预告、限时免费剩余时长及到期转兑换码文案；`pickPromoCamp` 仅对开放免费参与的营自动弹窗。
   - `/recharge` 更名为「兑换对话额度」，删除 `PACKAGES`（`¥18 / ¥55 / ¥148`）及「联系客服购买」文案，无障碍标签更新为 `aria-label="兑换码兑换"`，统一支持 `ES-` 与 `CAMP-` 兑换码并保留余额与流水。
   - 对话页额度不足按钮更新为「去兑换」，流水 `redeem` 标签改为「兑换码兑换」。
3. **管理后台定时开放配置与移动端打包裁剪（`web/src/components/AdminCampPanel.tsx`, `web/src/App.tsx`）**：
   - 后台训练营面板移除定价配置与实付/原价列，改为「参与方式与限时开放」及「立即开放 3 天免费」「设为开始后 3 天 / 7 天」快捷按钮。
   - `App.tsx` 以 `__MOBILE_BUILD__ ? null : lazy(...)` 排除 `Admin`，移动端包体彻底移除 `Admin-*.js`（含后台 ECharts），保留设置页「检查更新 / 热更新」与既有测试手机号登录逻辑。

## Guarded Web + Backend deployment

Deployed via `deploy/release_v02922.py` (`umask 022`, `PATCH_FILES = ("app/config.py", "app/schemas/camp.py", "app/utils/camp.py", "app/routers/camp.py", "app/routers/admin_camp.py", "app/utils/conversation_sessions.py")`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261226-090111`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261226-000528` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261226-000528`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261226-090111` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261226-090111`
- Previous image: `sha256:2c2f7709252648bb2d45ad1dbcc62bd02a0ff6a83db53376bc04398a41b29b71`
- Candidate image: `sha256:9a2f5527457298a58559a6138b7923998f024ebce097eed7f2539c6147dd4363` (`easyspeak-api:achievements-20261226-090111`)
- Rollback image: `easyspeak-api:rollback-20261226-090111`
- Database backup: `10676120` bytes, SHA-256 `ceec681358a90fdf2c34d96a0c6ffe2ae7fa8171d8e099f29238caa781b288eb`
- Isolated `--network none` smoke (`v02922_release_smoke.py`): `SMOKE_OK v0.29.22` passed locally and on server.

## Artifact hashes

- `backend-patch.tar.gz` (`35774` bytes): `d92fd2bc5dfd315244202d3b34bf2c3526680ece0fd265324233a114a2e553e1`
- `web.tar.gz` (`4703394` bytes): `b81c9ba4a45facacf09c431c20edc513e16fc1861441ead2633cfa3ebdbfa43c`
- `manifest.json` (`23815` bytes): `f799c014416c5fceff707b1d3fc4516568f2ca39c0ca5a8d95f6d8587ec656ee`
- `index.html` (`2994` bytes): `19a15a53d26e16c1858651ddae606942823c6bc0a66e15b6aef4f014a263b652`
- `sw.js` (`16525` bytes): `9bf3c287e75e6aab5d871e03f920c91ef922d12b466ce8fb357e58a5bff33b61`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.22.zip` (HTTPS SHA-256 verified)
- Size: `4375052` bytes (down from `4739206` bytes after removing `Admin` / ECharts from mobile bundle)
- SHA-256: `66ea50afdd3246180c04718e1a6da994bec4e873983fd810b8aa3f8b53a765ff`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes auto-prefilled from `web/src/lib/changelog.ts` (`notes_source = "changelog_auto"`).
- Live `ota` preserved untouched at **`0.29.21`** (`published_at = 2026-12-26T00:05:54.711022+00:00`).

## Verification

- Backend unit tests (`test_camp.py`, `test_quota.py`): `47/48` passed (including new `test_timed_free_open_window_lifecycle`; pre-existing `test_short_checkin_sentence_and_legacy_window_normalization` hardcodes `d0 = date(2026, 12, 17)` past 7-day window as of `2026-12-26`).
- Local & remote smoke (`v02922_release_smoke.py`): `SMOKE_OK v0.29.22`.
- `cd web && npm run lint && npm run build`: exit `0` (`0 errors`, `dist/sw.js` generated).
- Playwright E2E: `camp.spec.ts` + `recharge.spec.ts` + `conversation.spec.ts` + `mobile-right-hand-controls.spec.ts` + `scroll-bounds.spec.ts` (`71/71` passed); `changelog.spec.ts` + `recharge.spec.ts` after `aria-label` & changelog update (`112/112` passed).
- Live checks: `GET /api/v1/health` -> `{"status":"ok","version":"0.29.22"}`; `GET /` SHA-256 matches `19a15a53d26e16c1858651ddae606942823c6bc0a66e15b6aef4f014a263b652`; `GET /sw.js` SHA-256 matches `9bf3c287e75e6aab5d871e03f920c91ef922d12b466ce8fb357e58a5bff33b61`.
- Synced `ios/App/App/public/assets/` audit: `Admin*` = 0 files, `¥` = 0 matches, `充值` = 0 matches; `注销账号` and `检查更新` present. Note: historical strings inside `web/src/lib/changelog.ts` (bundled into `jsx-runtime-*.js`, not rendered in user UI) still contain `原价` / `待定价` / `联系客服`.

## Rollback

```bash
ssh aliyun "python3 /home/zhangzhiwei/apps/easyspeak/release-uploads/20261226-090111/release_v02922.py rollback --release 20261226-090111 --folder /home/zhangzhiwei/apps/easyspeak/release-uploads/20261226-090111 --root /home/zhangzhiwei"
```
