# v0.29.15 - Unified 7-Source Activity Definition, Streaks & Achievements Backfill - 20261224-102519

Date: 2026-12-24 10:25:19 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.14"}`
- Version: **0.29.14 -> 0.29.15** (`PATCH` bump)
- Work commit: `60ebe8b` (`feat(activity,achievements): unify 7-source active definition, sync streaks/achievements, and expose last_active`)
- Release commit: `bf083c5` (`feat(release): ship v0.29.15 unified activity definition, streak & achievement sync`)
- Web release identity: `20261224-102519`; changelog label `2026-12-24 10:25:19` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-24T02:29:01.499666466Z` (`2026-12-24 10:29:01` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.15"}`

## Shipped changes

1. **统一全站 7 类活跃来源与 04:00 切日 (`backend/app/utils/activity.py`, `backend/app/schemas/user.py`)**:
   - 统一 `ACTIVITY_SOURCES = ("learn", "review", "quiz", "camp", "speaking", "conversation", "checkin")`，全部采用 `Asia/Shanghai` 凌晨 `04:00` 业务日切日：
     - 每日学习（`LearnSession.created_at`）、复习（`ReviewLog.reviewed_at`）、测验（`QuizRecord.answered_at`）、每日打卡（`LearningCheckIn.created_at`，非 `local_date`）。
     - 打卡营（关联 `CampEnrollment.openid`）：`CampAttempt.created_at`、有效 `CampDayProgress`（`completed_at IS NOT NULL OR steps_json != '{}'`）的 `started_at`/`completed_at`、有效 `CampRoleplaySession`（`user_turns > 0 OR status == 'completed'`）的 `created_at`/`ended_at`。
     - 口语翻译：`SpeakingAttempt.created_at`（仅 `status == 'ready'`，排除失败尝试）。
     - AI 实时对话：`ConversationSession`（仅 `status IN ('settled', 'settled_unverified')` 且 `voice_connected_at IS NOT NULL` 或任一时长字段 `> 0`，使用 `coalesce(voice_connected_at, started_at, ended_at, settled_at, token_issued_at)`，排除 `pending` 与 0 秒未连接记录）。
   - `TodayActivity` 增量补充 `camp_activities`、`speaking_attempts`、`conversation_sessions`、`checkins`（均默认 `0`）；`_latest_activity_sources` 覆盖全部 7 类来源。
   - 新增 `sync_user_activity_fields()`：按统一快照更新 `study_streak`、`total_study_days`（单调不减兜底）与 `last_study_date`（不回退）。
2. **写入链路同步与成就判定 (`backend/app/utils/achievements.py`, `backend/app/routers/camp.py`, `backend/app/routers/speaking.py`, `backend/app/utils/conversation_sessions.py`, `backend/app/utils/quota.py`)**:
   - `AchievementEvent.finish(applied=True)` 调用 `sync_user_activity_fields()`，保持 `applied=False` 无副作用。
   - 新增 `sync_user_activity_and_achievements()`（行锁 `FOR UPDATE` + 同步字段 + 补发成就）与 `safe_sync_user_activity_by_openid()`（commit 后尽力同步，避免与 `UserQuota` 锁顺序冲突）。
   - 接入打卡营（`submit_camp_step`、`submit_camp_speak`、`roleplay_user_turn`、`finish_roleplay`、`checkin_camp_day`）、口语翻译（`submit_attempt` 成功落库）与 AI 实时对话（`finalize_relay`、`settle_unidentified_elevenlabs`、`settle_session` commit 后）写入链路；不持有 DB 行锁跨外部 AI/STT 调用。
   - 保持全部 18 枚成就定义、门槛与永久解锁语义不变，非连续类成就（如 `first_learn`、`quiz_20`）不被打卡营/口语/对话虚增。
3. **管理后台聚合、时区修复与真实最近活跃 (`backend/app/routers/admin.py`, `backend/app/schemas/admin.py`, `backend/app/utils/learning_funnel.py`)**:
   - 修复 `_pg_study_business_day_col()`：自动识别 `TIMESTAMPTZ`（`speaking_attempts.created_at` 仅执行一次 `func.timezone("Asia/Shanghai", ts_col)`），naive UTC 时间戳执行两次 `timezone()`，避免 PostgreSQL 反向偏移。
   - 将 `ConversationSession` 并入 `_load_activity_aggregates()`，3 张打卡营表合并为 1 条 `union_all` 查询，在保持 `/admin/users` 与 `/admin/users/analytics` 恒定 O(1) 查询预算（`<= 15`）前提下覆盖全部 7 类活跃来源（PG 与 SQLite 双分支）。
   - 新增 `AdminUserOut.last_active_date` / `last_active_at` 并更新 `sort_by=last_active` 排序优先级；`build_user_learning_journey()` 同步补充测验、打卡营、口语翻译与 AI 对话时间戳。
4. **前端展示 (`web/src/types/api.ts`, `web/src/pages/Profile.tsx`, `web/src/types/admin.ts`, `web/src/components/admin/AdminUsersTableTab.tsx`, `web/src/components/admin/AdminUserDrawer.tsx`)**:
   - 「我的」页面 `todayActive` 覆盖全部 7 类当日活跃来源。
   - 管理后台用户表格与详情抽屉的「最近活跃」展示 `last_active_date ?? last_study_date` 与 `fmtDateTime(last_active_at ?? last_learn_at)`。
5. **存量用户幂等回填脚本 (`backend/scripts/backfill_user_activity_and_achievements.py`)**:
   - 支持 `--dry-run` / `--apply`，按单用户短事务持锁更新 `study_streak`/`total_study_days`/`last_study_date` 并补发符合条件的成就，日志仅输出脱敏 openid 后 6 位。

## Guarded Web + Backend deployment

Deployed via `deploy/release_v02915.py` (`umask 022`, 12-file `PATCH_FILES` allowlist including `scripts/backfill_user_activity_and_achievements.py`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261224-102519`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261224-093442` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261224-093442`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261224-102519` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261224-102519`
- Previous image: `sha256:8de3628e09ef7a63114ad32117450daa71a83eecae8897318f7cc0e4ff0293a8`
- Candidate image: `sha256:ed720a6c225d801d40ee88d6b1f1b0e6c02bac000a8352fd6e00b608ed70a4b9` (`easyspeak-api:achievements-20261224-102519`)
- Rollback image: `easyspeak-api:rollback-20261224-102519`
- Database backup: `9630969` bytes, SHA-256 `d599d6825884e3a99af865ade4b8e490ffa709eb7bbf432e79973edbca4221cb`
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.
- Isolated `--network none` smoke (`v02915_release_smoke.py`): `SMOKE_OK v0.29.15` passed locally and in candidate container (note: Dockerfile only copies `app ./app`, so removed the host-only `scripts/` file existence assertion from the stdin container smoke and verified `scripts/backfill_user_activity_and_achievements.py` directly on the host before running).

## Production backfill result

Ran `backfill_user_activity_and_achievements.py` inside `easyspeak-api-1` (copied to `/tmp` for execution and removed afterward):

- Dry-run before apply: `scanned=523 fields_updated=170 users_unlocked=1 total_new_achievements=1 by_achievement={'streak_3': 1}`
- Apply: `scanned=523 fields_updated=170 users_unlocked=1 total_new_achievements=1 by_achievement={'streak_3': 1}`
- Dry-run after apply (idempotency): `scanned=523 fields_updated=0 users_unlocked=0 total_new_achievements=0 by_achievement={}`
- Notable redacted user corrections:
  - `...628678`: `9/28/2026-12-23 -> 21/35/2026-12-24` (`active_days=35`, `longest=21`)
  - `...148d7d`: `1/3/2026-12-23 -> 6/9/2026-12-23` (`active_days=9`, `longest=6`, newly unlocked `['streak_3']`)
  - `...617088`: `3/6/2026-12-15 -> 3/16/2026-12-23` (`active_days=16`, `longest=3`)
  - Verified `...580376` accurately stayed `4/17/2026-12-23` (4 historical `settled/relay_clock` rows had 0s duration and no `voice_connected_at`, properly excluded as noise).

## Artifact hashes

- `backend-patch.tar.gz` (`90244` bytes): `135801303084e124c4ad28b80094af397c747e33218ea5af8e39ac9f9834e38e`
- `web.tar.gz` (`4690639` bytes): `3cb8e21cc884a81c38cccbc347e399f7d21972d62d0ea40b031b429f447cf827`
- `manifest.json` (`24225` bytes): `a3051c9b0dd5cba9d81aab29e4c2020439b5511d45f1ace5f739a2acbf9f3ff3`
- `index.html` (`2994` bytes): `bbd68000f9697421d877368c6b476841cc107239def6aa70acf9051273b2071f`
- `sw.js` (`16422` bytes): `7c2fab8c0b6ad4ccbdb6dd8476ee9e8341dd1239207646e3c511e2e578cbc63f`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.15.zip`
- Size: `4725950` bytes
- SHA-256: `a4200adabec1e98f7cb92899c610201b4bf1c645d69ff6a942f302148be5211f`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes auto-prefilled from `web/src/lib/changelog.ts` (`457` chars).
- Live `ota` preserved untouched at **`0.29.14`** (`GET /api/v1/app/release-notes` -> `200`, `current_version = "0.29.14"`).
- Restored local `web/dist` to Web/PWA build.

## Verification

- Pre-release gates:
  - Targeted backend unit suite (`test_unified_activity_streaks`, `test_achievement_feedback`, `test_user_achievements`, `test_review_quiz`, `test_admin_users`, `test_admin_users_dashboard`, `test_admin_users_analytics`, `test_learning_funnel`, `test_memory_activity`, `test_speaking`, `test_memory_projection.test_due_failure_counts_once_and_correction_is_not_a_second_due_check`) -> `139/139 passed (11.896s)` (including O(1) query budget `<= 15`).
  - `web`: `npm run lint && npm run build` -> passed (`137ms` lint, `365ms` build).
  - Playwright E2E: `tests/changelog.spec.ts` -> `99/99 passed (4.1s)`; `tests/achievements.spec.ts` & `tests/admin.spec.ts` -> all passed.
  - Note on pre-existing unrelated test failures left untouched: `test_camp.py:535` (hardcoded `2026-12-17` window expired on `2026-12-23`), `profile.spec.ts:249` (`useApi` stale-while-revalidate on refresh), `test_content_audit_cli` (sandbox loopback), `test_qwen_realtime:269`, `test_difficulty_content:349`, `test_gemini_duplex_and_routing` (Python 3.9 loop), `test_memory_projection:206`.
  - Local & remote isolated smoke (`v02915_release_smoke.py`) -> `SMOKE_OK v0.29.15`.
- Live production checks:
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.15"}`.
  - `GET /` (`2994` bytes), `GET /sw.js` (`16422` bytes), `HEAD /downloads/easyspeak-latest.apk` (`9401090` bytes) -> `200`.
  - `GET /api/v1/admin/users/analytics?days=14` -> `200` (`total_users=523`, `active_today=2`, `active_yesterday=27`, `active_7d=48`, `streak_2_plus_users=13`, `streak_3_plus_users=10`, `streak_7_plus_users=3`, `max_active_streak=21`).
  - `GET https://easyspeak.amazingzz.xyz/api/v1/app/release-notes` -> `200`, `current_version = "0.29.14"`.

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，核对/修改自动预填的 `0.29.15` 更新说明、预览弹窗并点击「**正式发布热更新**」，推送给移动端 App 用户。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261224-102519
umask 022
python3 release_v02915.py rollback \
  --release 20261224-102519 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
