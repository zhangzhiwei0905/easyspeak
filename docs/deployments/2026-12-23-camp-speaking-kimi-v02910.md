# v0.29.10 - Admin Camp Merge, Speaking Text Input & Kimi Temperature Compatibility - 20261223-180228

Date: 2026-12-23 18:02:28 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.9"}`
- Version: **0.29.9 -> 0.29.10** (`PATCH` bump)
- Work commit: `15332ce` (`feat(camp,speaking,ai): merge camp into admin users with search/progress, add speaking text input, and add Kimi temperature compat`)
- Release commit: `29feb0c` (`feat(release): ship v0.29.10 admin camp merge, speaking text input & Kimi temperature compat`)
- Web release identity: `20261223-180228`; changelog label `2026-12-23 18:02:28` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-23T10:06:46.880677636Z` (`2026-12-23 18:06:46` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.10"}`

## Shipped changes

1. **管理后台训练营并入「用户管理」，支持学员搜索与步骤级学习进度 (`backend/app/routers/admin_camp.py`, `web/src/pages/Admin.tsx`, `AdminUsersWorkspace.tsx`, `AdminCampPanel.tsx`, `camp.css`, `types/api.ts`)**:
   - 移除后台侧边栏独立的「训练营」入口，合并为「用户管理」视图下的「训练营」子标签，并透传 `refreshTick`。
   - `GET /api/v1/admin/camp/students` 新增 `q` 模糊搜索（手机号、尾号、邮箱、`openid`、昵称、场景中英文），返回 `all_total`、`pages`、`day0_completed`、`current_day_steps_done/total` 与 `D0`–`D7` `days_summary`。
   - `GET /api/v1/admin/camp/students/{openid}` 新增 `summary`、有序 `steps_detail`、按日 `attempt_count/roleplay_count` 及作答 `step_label`/`prompt_zh`。
   - 前端新增搜索框（输入自动跳转「学员」列表）、分页、`D0`–`D7` 状态条及右侧滑出式学习进度抽屉（支持 `Esc` 关闭与上一位/下一位切换）。
2. **口语翻译新增文字输入作答模式 (`backend/app/utils/speaking_audio.py`, `backend/app/routers/speaking.py`, `web/src/components/AIStageProgress.tsx`, `Speaking.tsx`, `Speaking.css`)**:
   - 抽取共享 `validate_english_transcript` 校验逻辑，支持 `POST /api/v1/speaking/sessions/{session_id}/attempts` 以 `audio` 或 `text` 二选一提交。
   - 文字模式跳过 ElevenLabs STT、仅校验评估模型可用，事务在异步评估前执行 `db.rollback()`，持久化 `stt_provider="text"`、`stt_model="text_input"`、`stt_language="en"`、`audio_duration_seconds=0.0`，响应补充 `input_mode`。
   - 前端新增「语音作答 / 文字输入」切换器（自动取消并释放麦克风）、`Ctrl/⌘ + Enter` 提交、字数计数/清空、跨句保持输入模式、`422`/`502` 差异化重试逻辑与「文字输入 / 语音转写」徽章。
3. **AI 模型温度参数兼容修复 (`backend/app/utils/provider.py`)**:
   - 线上实测火山方舟 `kimi-k3.2-flash` 关闭思考时仅接受 `0.6`、开启思考时仅接受 `1.0`，而省略 `temperature` 在两种模式下均可 `200` 返回。
   - 为 `kimi-k*` 主动省略 `temperature` 并纳入关思考参数判断；同时为 `chat_completion` 与 `chat_completion_stream` 新增通用 `400` 固定温度/不支持温度自动回退及上限 256 条的内存缓存（按 `(base_url, model, thinking_enabled)` 键控）。

## Guarded Web + Backend deployment

Deployed via `deploy/release_v02910.py` (`umask 022`, 5-file `PATCH_FILES` allowlist):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261223-180228`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261223-120229` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261223-120229`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261223-180228` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261223-180228`
- Previous image: `sha256:666906d74c7242225e591ed31707d67eaa4ff3110e341103172ce4f8f145cd9b`
- Candidate image: `sha256:f12b73f0d578f188778a010884e96bca330ccc652b230efae7fcc3c0ff68ae74` (`easyspeak-api:achievements-20261223-180228`)
- Rollback image: `easyspeak-api:rollback-20261223-180228`
- Database backup: `9155093` bytes, SHA-256 `2d55d53b688858e7abf556c5353fd619266f8342dc75e62b54fb36f28343f1e0`
- Isolated `--network none` smoke (`v02910_release_smoke.py`): `SMOKE_OK v0.29.10` passed (local and remote container).
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Artifact hashes

- `backend-patch.tar.gz` (`36450` bytes): `16229f9cdffbe74dcd3f23b1e51797cdb2d6ea866c80f219c4d7541aa53bae17`
- `web.tar.gz` (`4684023` bytes): `b6779009da46b8ff2a4a573ab314dc70f0a273e3a5d085b520c4fa0f5bfc4524`
- `manifest.json` (`23303` bytes): `aa3d364d55ebefffba7f9101a08f2898701f7c87f45d9a2b3d5d1541a5a23976`
- `index.html` (`2910` bytes): `df2c2ea5e33a26ec99ef50d925893901a126964f35ad4840cffd315e989c9969`
- `sw.js` (`16319` bytes): `e701ebecd6deb6241cdf84ba987e76ab803e8fef33c4626401f42c79555ef037`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.10.zip`
- Size: `4719208` bytes
- SHA-256: `fc2dc799fef17efbe33d66951e1d86b11c7341f32cc6bb65c43b2f38fd35b7a6`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes source: **`changelog_auto`** (automatically pre-filled from `web/src/lib/changelog.ts`).
- Live `ota` preserved untouched at **`0.29.9`** (`GET /api/v1/app/release-notes` -> `current_version = "0.29.9"`).
- Restored local `web/dist` to Web/PWA build (`204` precache entries, `7146.20 KiB`).

## Verification

- Pre-release gates:
  - Local isolated smoke (`v02910_release_smoke.py`) -> passed.
  - Deploy unit suite (`test_release_*.py`) -> `99 passed (1.732s)`.
  - Backend unit tests (`test_camp.py`, `test_speaking.py`, `test_admin_ai_providers_and_day_audit.py`, `test_admin_users.py`) -> `68 passed (7.241s)`.
  - `npm --prefix web run lint && npm --prefix web run build` -> passed.
  - Playwright E2E (`tests/changelog.spec.ts`) -> `94 passed (5.3s)`; pre-bump work verification (`tests/camp.spec.ts`, `tests/admin.spec.ts`, `tests/speaking.spec.ts`) -> `49 passed (1.4m)`.
- Live production checks:
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.10"}`.
  - `GET /` (`2910` bytes) and `GET /sw.js` (`16319` bytes) -> `200`, SHA-256 matched `manifest.json`.
  - `HEAD https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk` -> `200 OK`.
  - `GET https://easyspeak.amazingzz.xyz/api/v1/app/release-notes` -> `200`, `current_version = "0.29.9"` (live OTA untouched).
  - Read-only live probe inside `easyspeak-api-1` using deployed `provider.py` (zero DB/`ai_call_logs` writes):
    - `conversation_translation` (`kimi-k3.2-flash`) -> `ok=true`, `translated=2`, `1284ms`.
    - `speaking_eval` (`kimi-k3.2-flash`) -> `ok=true`, `score=100`, `1733ms`.

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，核对/修改自动预填的 `0.29.10` 更新说明、预览弹窗并点击「**正式发布热更新**」，推送给移动端 App 用户。
2. **可选路由调整**：线上 `speaking_question_gen` 目前仍为 `gemini-4-helium`（`thinking_enabled=true`）；实测 `kimi-k3.2-flash`（`thinking_enabled=false`）连续两次均一次通过 20 题校验（15–17s），如需切换可直接在后台「场景模型路由」调整。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261223-180228
umask 022
python3 release_v02910.py rollback \
  --release 20261223-180228 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
