# v0.29.19 - Self-Service Account Deletion & Admin Churn Analytics - 20261225-144328

Date: 2026-12-25 14:43:28 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.18"}`
- Version: **0.29.18 -> 0.29.19** (`PATCH` bump)
- Work commit: `5d15d8e` (`feat(account): add self-service account deletion with optional feedback and admin analytics`)
- Release commit: `a54a679` (`feat(release): ship v0.29.19 self-service account deletion and admin churn analytics`)
- Web release identity: `20261225-144328`; changelog label `2026-12-25 14:43:28` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-25T06:46:43.095261173Z` (`2026-12-25 14:46:43` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.19"}`

## Shipped changes

1. **后端新增自助注销接口、审计表与外键安全清理服务（`backend/app/models/account_deletion.py`, `backend/app/models/__init__.py`, `backend/app/utils/account_deletion.py`, `backend/app/schemas/user.py`, `backend/app/routers/user.py`）**：
   - 新增 `account_deletions` 表（无 `users.openid` 外键），保存脱敏账号标识、单向 `account_hash`、选填原因与补充说明（最多 500 字）、终端/版本信息及注销前学习/打卡/对话/额度/训练营快照。
   - 新增 `POST /api/v1/user/account/delete`（请求体可选，原因与说明均非必填）；若存在进行中的 AI 对话则返回 `409`；注销后原 JWT 立即失效（`401`）并支持原手机号/邮箱重新注册。
   - `purge_user_owned_data` 按严格子表→父表顺序清理用户关联数据（覆盖训练营、对话体验、记忆状态/活动、口语练习、签到/额度、收藏、通知/Push Token、学习记录与邮箱验证码），保留 `RedeemCode` / `CampRedeemCode` 核销事实、`UserFeedback`、`UserExceptionLog` 与 `AccountDeletionRecord`。
   - `DELETE /api/v1/admin/users/{user_id}` 复用 `has_live_conversation_lock` 与 `purge_user_owned_data`，且不写入 `source="self"` 自主注销统计。
2. **管理端新增注销运营统计与明细页签（`backend/app/schemas/admin.py`, `backend/app/routers/admin.py`, `web/src/components/admin/AdminAccountDeletionsTab.tsx`, `web/src/components/admin/AdminUsersWorkspace.tsx`, `web/src/components/admin/AdminUsersAnalyticsTab.tsx`, `web/src/types/admin.ts`, `web/src/styles/admin.css`）**：
   - `GET /api/v1/admin/users/analytics` 扩展 `deletion_summary`（复用已加载用户集合计算活跃哈希，维持既有 `<= 15` SQL 预算）。
   - 新增 `GET /api/v1/admin/users/deletions` 支持按时间、原因（含 `none` 未选原因）、是否有反馈、终端及关键词筛选与分页。
   - 「运营分析」新增「账号注销与流失反馈」卡片并支持按原因下钻；「用户管理」新增「注销记录」页签（4 项 KPI 卡 + 原因/留存时长/终端分布 + 可筛选明细表）。
3. **用户端两步确认注销流程与隐私政策更新（`web/src/lib/accountDeletion.ts`, `web/src/components/DeleteAccountModal.tsx`, `web/src/pages/Settings.tsx`, `web/src/lib/api.ts`, `web/src/lib/auth.ts`, `web/src/lib/reminders.ts`, `web/src/types/api.ts`, `web/src/styles/experience.css`, `web/public/privacy/index.html`）**：
   - 设置页新增「注销账号」入口与两步确认弹窗：第一步展示不可逆提醒与 8 项常用原因多选及 500 字补充说明（均选填），第二步展示反馈摘要并要求勾选不可逆确认框。
   - 注销成功后清理本地 token、phone、email、缓存与提醒状态并回到登录门；409 冲突内联提示且保留登录态。
   - 更新 `web/public/privacy/index.html` 第六条自助注销说明。

## Guarded Web + Backend deployment

Deployed via `deploy/release_v02919.py` (`umask 022`, `PATCH_FILES = ("app/config.py", "app/models/__init__.py", "app/models/account_deletion.py", "app/utils/account_deletion.py", "app/schemas/user.py", "app/routers/user.py", "app/schemas/admin.py", "app/routers/admin.py")`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261225-144328`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261225-085232` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261225-085232`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261225-144328` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261225-144328`
- Previous image: `sha256:2186e83cd191a25c6722c939c4200a8395503b577e484d3201c296d2fd6192c9`
- Candidate image: `sha256:e1f4ae98f042f9b44365a992b111ebb254507c75f9d784146d18d87de7e63d27` (`easyspeak-api:achievements-20261225-144328`)
- Rollback image: `easyspeak-api:rollback-20261225-144328`
- Database backup: `10288853` bytes, SHA-256 `9a18272d0283547f80763bcbfcd9337ef410f6e555e0e536de2e9ab9ab5a3278`
- PostgreSQL table check: `public | account_deletions | table | easyspeak` verified present on startup.
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; symlink `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` verified intact.
- Isolated `--network none` smoke (`v02919_release_smoke.py`): `SMOKE_OK v0.29.19` passed locally and on server.

## Artifact hashes

- `backend-patch.tar.gz` (`59006` bytes): `7b610c6bae814e5cb6ce57eeeec1cc10fbd20fe48bae2326aef2bd63abdb6f27`
- `web.tar.gz` (`4700717` bytes): `c2f5099e14f9ef6def63f59e342cc25c193ec6946fe236e2acf53e4c41c4080b`
- `manifest.json` (`24012` bytes): `b6044e835e22209b5f1bfe386c08130a8dd7e1d14744c62998ad9e51bbc22646`
- `index.html` (`2994` bytes): `3ef8bddceeacf86905df02fc3f71acbc65bc59756872042ed00d821e1b5ba474`
- `sw.js` (`16525` bytes): `573ea169a62421f18373387ad428e3091f733bb52db08937de28223e806c2bc6`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.19.zip` (`HTTP 200 OK`)
- Size: `4736905` bytes
- SHA-256: `9fac528e5913171eb5c3848e5958be7d6e243af5845aeb90e8894b6d43bfc181`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes auto-prefilled from `web/src/lib/changelog.ts` (`notes_source = "changelog_auto"`).
- Live `ota` preserved untouched at **`0.29.17`** (`GET /api/v1/app/release-notes` -> `current_version = "0.29.17"`).
- Restored local `web/dist` to Web/PWA build (`dist/sw.js` generated).

## Verification

- Backend unit tests (`test_account_deletion.py`, `test_admin_users.py`, `test_admin_users_analytics.py`, `test_admin_users_dashboard.py`): `25/25` passed.
- `npm --prefix web run lint && npm --prefix web run build` -> exit `0` (`0 errors`).
- Playwright E2E: `tests/account-deletion.spec.ts` + `tests/admin.spec.ts` + `tests/auth-lifecycle.spec.ts` (`104/104`), `tests/changelog.spec.ts` (`103/103`).
- Local & remote smoke (`v02919_release_smoke.py`) -> `SMOKE_OK v0.29.19`.
- Live checks: `GET /api/v1/health` -> `{"status":"ok","version":"0.29.19"}`; `GET /` (`200`, SHA-256 matches); `GET /sw.js` (`200`, SHA-256 matches); `GET /privacy/` (`200`, contains `设置 → 注销账号`); `GET /api/v1/app/release-notes` -> `current_version: "0.29.17"`; `HEAD .../easyspeak-ota-0.29.19.zip` -> `200 OK` (`4736905` bytes).
