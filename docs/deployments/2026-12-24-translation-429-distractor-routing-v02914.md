# v0.29.14 - Translation 429 Fix, Distractor Routing & Generic Scene Routing - 20261224-093442

Date: 2026-12-24 09:34:42 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.13"}`
- Version: **0.29.13 -> 0.29.14** (`PATCH` bump)
- Work commit: `5161458` (`feat(ai,conversation): stop translation 429 storms, route hard_distractor with thinking budget, and replace vendor presets with generic manual routing`)
- Release commit: `6447dd8` (`feat(release): ship v0.29.14 translation 429 fix, distractor routing & generic scene routing`)
- Web release identity: `20261224-093442`; changelog label `2026-12-24 09:34:42` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-24T01:44:35.703169516Z` (`2026-12-24 09:44:35` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.14"}`

## Shipped changes

1. **AI 对话译文 429 风暴修复 (`backend/app/utils/conversation_translations.py`, `web/src/types/api.ts`, `web/src/lib/conversationTranslations.ts`, `web/src/pages/Conversation.tsx`, `web/src/pages/ConversationHistory.tsx`)**:
   - 前端将自动翻译与手动重试改为会话级 `translationEpochRef` + `translationMountedRef` 生命周期防重：流式 `transcript` 更新不再取消在途请求或清空 `inflight` 集合，仅在切换会话/登出/卸载时递增 epoch 丢弃过期结果。
   - 后端改为**先查 `conversation_translations` DB 缓存与长度校验**，再仅对未命中缓存的 `missing` 条目计算频控（上限放宽至 `40 次 / 120 条` 每 60s），避免命中缓存也消耗配额。
   - 前端对 `HTTP 429` / `error_code === "rate_limited"` 透传并展示明确提示「请求过快，请稍后重试」，替代笼统的「翻译失败」。
2. **测验干扰项生成 `hard_distractor` 路由与思考预算保护 (`backend/app/utils/provider.py`, `backend/app/utils/ai_client.py`)**:
   - `SCENE_ROUTING_SPECS` 新增 `hard_distractor`（`测验题库 · 干扰项生成`，共 10 项）。
   - `ai_client._current_config()` 优先按 `scene_key="hard_distractor"` 解析模型路由（回退 `prompt.hard_distractor` 与默认供应商）。
   - `ai_client._call_deepseek()` 在 `thinking_enabled=True` 且 `max_tokens < 4096` 时自动提升至 `4096`，避免 Gemini 等思考模型被思考 token 耗光输出预算返回 `finish_reason=MAX_TOKENS` 空内容。
3. **管理后台「场景模型路由」去预置通用化 (`web/src/components/AdminAISettingsPanel.tsx`, `web/src/styles/admin.css`)**:
   - 移除硬编码厂商预置按钮（`效率场景一键套用国内极速` 与 `套用分层推荐（轻交互火山 / 评分智谱）`）及文案中的厂商模型写死示例。
   - 新增通用手动「批量配置」工具栏，支持按范围（全部 / 高频与实时交互 / 后台异步生成）自由选择执行供应商、模型（下拉或自定义输入）及思考开关，一键写入草稿后再统一保存，并适配移动端单列布局。

## Guarded Web + Backend deployment

Deployed via `deploy/release_v02914.py` (`umask 022`, 4-file `PATCH_FILES` allowlist: `app/config.py`, `app/utils/ai_client.py`, `app/utils/conversation_translations.py`, `app/utils/provider.py`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261224-093442`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261224-090026` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261224-090026`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261224-093442` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261224-093442`
- Previous image: `sha256:35a8327573c5bc6981fd6d9deb419535c98fa919748c3cdf638e2d7b0219f028`
- Candidate image: `sha256:8de3628e09ef7a63114ad32117450daa71a83eecae8897318f7cc0e4ff0293a8` (`easyspeak-api:achievements-20261224-093442`)
- Rollback image: `easyspeak-api:rollback-20261224-093442`
- Database backup: `9504578` bytes, SHA-256 `4791cbdf72387c2b5317b27803bf6bd5525483d533e741ecfd395ef590cccd2b`
- Isolated `--network none` smoke (`v02914_release_smoke.py`): `SMOKE_OK v0.29.14` passed locally and in candidate container.
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Artifact hashes

- `backend-patch.tar.gz` (`26057` bytes): `abc2568e02f6968488a04fe3666639ae7c25cb0ea89176d578a90e541679a6cd`
- `web.tar.gz` (`4691157` bytes): `cd363eea2620f7a0c7f6d0ec04cf8961035610dd06257102aaa817699dbb0640`
- `manifest.json` (`23421` bytes): `09c87a06202a189520d2b5f8c7764e1a4d602edaf98473cff8a243e461898ea3`
- `index.html` (`2994` bytes): `ed70df425f74e708680e50423df5679ed0042cd3adca428adf899728130309b9`
- `sw.js` (`16422` bytes): `fb695d1dd2e7365eadebfa433332a87bafb8b51d1c0f40786b180200236a8b19`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.14.zip`
- Size: `4725432` bytes
- SHA-256: `5eb47026e77f349ff75ae720094e53d3ae9b3f631c56d27d3163efb3d8b9cdb7`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes source: **`changelog_auto`** (automatically pre-filled from `web/src/lib/changelog.ts`).
- Live `ota` preserved untouched at **`0.29.13`** (`GET /api/v1/app/release-notes` -> `current_version = "0.29.13"`).
- Restored local `web/dist` to Web/PWA build.

## Post-deploy live mitigation

- Via `PUT http://127.0.0.1:8000/api/v1/admin/ai/config` (`200`), bound `hard_distractor` to `火山方舟 / kimi-k3.2-flash / thinking_enabled=false` (provider_id `f36063ff0f6c4689`, matching the other 8 live scenes; editable anytime in Admin「场景模型路由」).
- Triggered distractor prewarm for today's (`2026-12-24`「桌游之夜」) 3 published `daily_content` rows:
  - `145` (`intermediate`, job `5f5405170315`)
  - `146` (`advanced`, job `55cb6b4e80ea`)
  - `147` (`beginner`, job `47583d5ad0dc`)
- Observed `ai_call_logs` after `2026-12-24 01:44:35` UTC: **56 / 56 `success`** via `火山方舟 / kimi-k3.2-flash` (`avg_ms=1002`, `min_ms=797`, `max_ms=1915`, **0 errors**), writing **51** new `distractor_cache` rows (up from 96% failure / `avg 6408ms` on `gemini-4-helium` earlier that morning).

## Verification

- Pre-release gates:
  - Backend unit tests (`test_admin_ai_providers_and_day_audit.py`, `test_conversation_experience.py`, `test_distractor_upgrade.py`) -> `40/40 passed (4.317s)`.
  - `cd web && npm run lint && npm run build` -> passed (0 errors; `174ms` lint, `431ms` build).
  - Deploy unit suite (`test_release_*.py` & `test_publish_ota.py`) -> `99/99 + 6/6 passed`.
  - Local & remote isolated smoke (`v02914_release_smoke.py`) -> `SMOKE_OK v0.29.14`.
  - Playwright E2E: `tests/admin.spec.ts` + `tests/conversation-experience-upgrade.spec.ts` -> `29/29 passed (49.4s)`; `tests/changelog.spec.ts` -> `98/98 passed (4.0s)`.
- Live production checks:
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.14"}`.
  - `GET /` (`2994` bytes) and `GET /sw.js` (`16422` bytes) -> `200`, SHA-256 matched `manifest.json`.
  - `HEAD https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk` -> `200` (`9401090` bytes).
  - `GET https://easyspeak.amazingzz.xyz/api/v1/app/release-notes` -> `200`, `current_version = "0.29.13"` (live OTA untouched).

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，核对/修改自动预填的 `0.29.14` 更新说明、预览弹窗并点击「**正式发布热更新**」，推送给移动端 App 用户。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261224-093442
umask 022
python3 release_v02914.py rollback \
  --release 20261224-093442 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
