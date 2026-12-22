# v0.29.4 - Camp Roleplay Pinned Task Card & Global Scroll Bounds - 20261222-104939

Date: 2026-12-22 10:49:39 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.3"}`
- Version: **0.29.3 -> 0.29.4** (`PATCH` bump)
- Work commit: `f444c93` (`feat(camp,ui): pin roleplay task checklist card and bound app scrollbars`)
- Release commit: `154c726` (`feat(release): ship v0.29.4 pinned camp roleplay tasks and bounded scrollbars`)
- Web release identity: `20261222-104939`; changelog label `2026-12-22 10:49:39` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-22T03:54:06.281081317Z` (`2026-12-22 11:54:06` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.4"}`

## Shipped changes

1. **打卡营第五部分（AI 角色扮演）任务清单与提示卡置顶 (`RoleplayStep.tsx`, `CampDay.tsx`, `camp.css`, `camp.spec.ts`)**:
   - 将 `.camp-roleplay__tasks`（任务清单与急救提示）固定在 `.camp-day-head` 下方（`flex: none`，超出 `min(220px, 34dvh)` 内部独立滚动）。
   - 多轮对话、长结算卡片在 `.camp-chat-log`（`flex: 1 1 0; min-height: 0; overflow-y: auto`）内独立滚动，告警与输入栏（`.camp-roleplay__alert`、`.camp-roleplay__composer`）固定底部；Day 7 `final` 沉浸步骤同步生效。
   - 新增 Playwright 回归测试覆盖 `390×844` 与 `1440×900` 多轮滚动。
2. **全站滚动视口与弹窗边界收敛 (`index.html`, `App.tsx`, `experience.css`, `CampLanding.tsx`, `LearnSession.tsx`, `QuizPlay.tsx`, `Review.tsx`, `AnswerFeedback.tsx`, `Conversation.tsx/css`, `Speaking.css`, `admin.css`, `components.css`, `AchievementCelebration.css`, `Achievements.css`, `CheckInReminderCard.css`, `RecapCardDialog.css`, `TrialLessonModal.tsx`, `DictPopup.tsx`, `scroll-bounds.spec.ts`)**:
   - 通过 `<html class="app-viewport">` 隔离主应用与独立 demo 页，将 `html/body/#root` 锁定到 `100dvh; overflow: hidden`，使滚动条收敛在 `.app-main`、`.viewport-scroll` 与焦点页 `.focus-page__scroll` 内，避免超出上下安全区（`--sat`/`--sab`）、底部导航栏及固定操作栏；补齐 `@media print` 重置。
   - 修复短视口（如 `360×380`）下口语对话结束后的滚动裁剪问题：仅在页面容器本身溢出且复盘卡未展开时补滚 `.conversation-page` 保持最新消息完整可见。
   - 收敛管理后台侧栏、各类模态弹窗/浮层及词典弹窗的安全区与 `max-height` 边界；新增 `scroll-bounds.spec.ts` 覆盖 16 条核心路由 × 4 种视口及弹窗边界。

## Guarded Web + Config-only Backend deployment

Deployed via `deploy/release_web_progress.py` (`umask 022`, `PATCH_FILES = ("app/config.py",)`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261222-104939`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261221-201755` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261221-201755`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261222-104939` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261222-104939`
- Previous image: `sha256:d8f7ff90f201bd31b4af5326889c8b756563265d67fbd2e3f1fa84d5f031d499`
- Candidate image: `sha256:b8888201ba5bb86272c6877649ed5dd5bb5cbc5119dfe29448aed9ecea126bbe` (`easyspeak-api:achievements-20261222-104939`)
- Rollback image: `easyspeak-api:rollback-20261222-104939`
- Database backup: `8431901` bytes, SHA-256 `349e10aa57d0b6d8039676660e9e994588a4f3d27b7a0d2fb06e3c3afc6a46bb`
- Isolated `--network none` smoke (`checkin_release_smoke.py`): passed (`"checkin_table": true`, `"production_database_touched": false`).
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Artifact hashes

- `backend-patch.tar.gz` (`4083` bytes): `306076c7d9fdf92e4edb6f164c165542074e6267c8f564000b231fc489d60c17`
- `web.tar.gz` (`4672278` bytes): `dddd93f1a53f0391c0a622ea2734e4c23a72ca84286f56212a63e32b0f4e5389`
- `manifest.json` (`23002` bytes): `e0a9b935cba13a10c83dea50e3f267458e2951daa85aa6f041af2dc0e7812e89`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.4.zip`
- Size: `4707758` bytes
- SHA-256: `e1d6458e255955a7e940f89ff803e63be5d09aae9e641823ba5acc0702716ba1`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live `ota` preserved at **`0.29.3`** (`GET /api/v1/app/release-notes` -> `200`, `current_version = "0.29.3"`).
- Restored local `web/dist` to Web/PWA build (`205` precache entries, `7102.47 KiB`).

## Verification

- Pre-release gates:
  - `cd web && npm run lint && npm run build` -> passed (0 errors, 31 pre-existing warnings, `387ms`).
  - `cd web && npx playwright test tests/changelog.spec.ts` -> `88 passed (4.2s)`.
  - Targeted Playwright regression suite (10 specs: `conversation`, `conversation-experience-upgrade`, `scroll-bounds`, `camp`, `trial-lesson`, `mobile-update-modal`, `phrase-lookup`, `learn-flow-enhancements`, `admin`, `checkin-reminder`) -> `120 passed (3.2m)`.
- Live production checks:
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.4"}`.
  - `GET /` (`2986` bytes, SHA-256 `d37b73d4c48adeb5027e71b98782789c63392fb047316935f0025aa055a04127`) and `GET /sw.js` (`16363` bytes, SHA-256 `da3f581989a3ba32cdd8f20af4d8068078f65281c1086293a21e1b05a05a12a8`) matched `manifest.json`.
  - `GET https://easyspeak.amazingzz.xyz/api/v1/app/release-notes` -> `current_version = "0.29.3"` (live OTA untouched).

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，填写 `0.29.4` 面向用户的更新说明、预览弹窗并点击「**正式发布热更新**」，推送给移动端用户。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261222-104939
umask 022
python3 release_web_progress.py rollback \
  --release 20261222-104939 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
