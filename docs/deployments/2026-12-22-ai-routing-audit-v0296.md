# v0.29.6 - Ark Thinking-Off, Gemini Audit Proxy Fix & Evaluator Resilience - 20261222-170709

Date: 2026-12-22 17:07:09 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.5"}`
- Version: **0.29.5 -> 0.29.6** (`PATCH` bump)
- Work commit: `8340d5c` (`fix(ai,audit,speaking): support Ark thinking-off, fix Gemini audit proxy, harden evaluator & audit controls`)
- Release commit: `0bfd84e` (`feat(release): ship v0.29.6 Ark thinking-off, Gemini audit proxy fix & evaluator resilience`)
- Web release identity: `20261222-170709`; changelog label `2026-12-22 17:07:09` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-22T09:12:27.231667986Z` (`2026-12-22 17:12:27` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.6"}`

## Shipped changes

1. **补全火山方舟（DeepSeek / 豆包）关闭深度思考参数 (`backend/app/utils/provider.py`, `AdminAISettingsPanel.tsx`)**:
   - `_build_protocol_request()` 关闭思考时新增匹配 `volces.com` / `volcengine.com` / `doubao*`，注入 `thinking: {"type": "disabled"}`；未匹配网关保持不注入。
   - 更新供应商弹窗深度思考说明文案。
2. **修复 Gemini 内容审查绕过 `GEMINI_PROXY` + 新增独立思考开关 (`content_audit.py`, `schemas/admin.py`, `routers/admin.py`, `gen_jobs.py`, `AdminDayAuditModal.tsx`)**:
   - 移除 `run_day_ai_audit()` 内部自建裸 `httpx.AsyncClient(timeout=240.0)`，改为复用 `provider.py` 带 `GEMINI_PROXY` 的连接池，解决选择 Gemini 审核必卡 135s 超时的问题。
   - 按日联合审计接口与弹窗新增可选 `thinking_enabled` 覆盖（跟随供应商 / 开启思考 / 关闭思考（提速））。
3. **口语评分无损归一化与禁词强化 (`speaking_evaluator.py`)**:
   - 强化提示词明确禁止任何音频/发音评判字眼及限定各维度满分上限与 8 个合法 `issue_type`。
   - 扩展 `_normalize_evaluation_raw()`：剔除额外总分字段、限幅 `dimension_scores`、丢弃空白 `original` 诊断项、空 `contrast` 归为 `None`、常见越界 `issue_type` 安全对齐枚举；严格保留音频禁词与必需 `contrast` 校验。
4. **修复口语批量出题初始模型展示 & 新增分层推荐预设 (`speaking_gen_jobs.py`, `AdminAISettingsPanel.tsx`)**:
   - `start_generation_job()` 改为 `resolve_provider(session, scene_key="speaking_question_gen")`。
   - 「场景模型路由」在同时启用火山方舟与智谱时新增「套用分层推荐（轻交互火山 / 评分智谱）」一键按钮。

## Guarded Web + Backend deployment

Deployed via `deploy/release_ai_routing_audit_v0296.py` (`umask 022`, 8-file `PATCH_FILES` allowlist):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261222-170709`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261222-153714` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261222-153714`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261222-170709` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261222-170709`
- Previous image: `sha256:e6aa072f996c4c8bc134b17622ea27c6d1cbf6dcbd67596e08f6fdadb6227837`
- Candidate image: `sha256:a19c780327061356c4ec026e4e35af2190f934ee72527c920cb64fa9c6f62e5f` (`easyspeak-api:achievements-20261222-170709`)
- Rollback image: `easyspeak-api:rollback-20261222-170709`
- Database backup: `8578149` bytes, SHA-256 `78de5bb019520d6297ef7d47b8044cb1fccfddfbb52600d944577f28b07129fa`
- Isolated `--network none` smoke (`ai_routing_audit_v0296_release_smoke.py`): `SMOKE_OK v0.29.6` passed (local and remote container).
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Artifact hashes

- `backend-patch.tar.gz` (`99761` bytes): `5feaca4dd8e5a13ad37e80b85b84123f1f2b23f2e249b5aa016f944062d233b3`
- `web.tar.gz` (`4674581` bytes): `fbb361d140c5b6efbd23415566b4086c201a92bcf1ac69f25c3b844994ddf778`
- `manifest.json` (`23703` bytes): `ca7615e14cdb43ad88806981a83ccb3215adb7cbdc176aa7264a81bd0de02164`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.6.zip`
- Size: `4711644` bytes
- SHA-256: `b6aa4cc58db92cef028397392cdaa5a085dcdc84728cad41c7977b8f5f69665d`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Notes source: **`changelog_auto`** (automatically pre-filled formatted summary from `web/src/lib/changelog.ts`).
- Live `ota` preserved at **`0.29.5`** (`GET /api/v1/app/release-notes` -> `200`, `current_version = "0.29.5"`).
- Restored local `web/dist` to Web/PWA build (`205` precache entries, `7117.31 KiB`).

## Verification

- Pre-release gates:
  - Local isolated smoke (`ai_routing_audit_v0296_release_smoke.py`) -> `SMOKE_OK v0.29.6`.
  - Backend pytest (`test_admin_ai_providers_and_day_audit.py`, `test_content_audit.py`, `test_speaking.py`, `test_admin_speaking.py`) -> `48 passed`.
  - `cd web && npm run lint && npm run build` -> passed (0 errors, `389ms`).
  - `cd web && npx playwright test tests/changelog.spec.ts` -> `90 passed (5.2s)`.
  - `cd web && npx playwright test tests/admin.spec.ts` -> `25 passed (42.7s)` (pre-bump work verification).
- Live production checks:
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.6"}`.
  - `GET /` (`2986` bytes, SHA-256 `ebe24766dec1ab77dcdb6defcbb71a5d8c8a4fc903df727ce37e5a84acdcf2e6`) and `GET /sw.js` (`16363` bytes, SHA-256 `76bca5c7cabc8ad5457a6b7a0e752726d96412b1e6baadeb9076400c848c0c2f`) matched `manifest.json`.
  - `GET https://easyspeak.amazingzz.xyz/api/v1/app/release-notes` -> `current_version = "0.29.5"` (live OTA untouched).

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，检查自动预填的 `0.29.6` 更新说明、预览弹窗并点击「**正式发布热更新**」。
2. **推荐线上路由切换（按需）**：在 **Admin → AI 模型与提示词** 开启 `Gemini` 供应商的「深度思考」（利于异步 `gemini-4-helium` 内容生成），并在「场景模型路由」点击「**套用分层推荐（轻交互火山 / 评分智谱）**」后保存。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261222-170709
umask 022
python3 release_ai_routing_audit_v0296.py rollback \
  --release 20261222-170709 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
