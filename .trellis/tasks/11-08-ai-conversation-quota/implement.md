# 执行计划：AI 对话额度系统

前置阅读：`.trellis/spec/frontend/realtime-conversation.md`、`.trellis/spec/backend/achievements.md`（事务性响应反馈模式）、`backend/app/routers/conversation.py`、`web/src/pages/Conversation.tsx`。

## Step 1 — 后端：模型与配置

- [ ] `backend/app/models/quota.py`：UserQuota / QuotaTransaction / ConversationSession / RedeemCode（按 design.md §2）
- [ ] `backend/app/models/__init__.py` 导出
- [ ] `backend/app/config.py`：`CONVERSATION_GIFT_MINUTES: int = 15`、`CONVERSATION_MIN_START_SECONDS: int = 60`
- 验证：`cd backend && python -c "from app.main import app"` 无导入错误

## Step 2 — 后端：额度服务与路由

- [ ] `backend/app/services/quota_service.py`（或 utils，遵循现有目录习惯——现无 services 目录则放 `app/utils/quota.py`）：`ensure_quota`、`grant`、`deduct_for_session`、`redeem`、`settle_session`、ElevenLabs 详情查询（httpx，超时 8s，不记敏感体）
- [ ] `backend/app/routers/quota.py`：GET /quota/me、POST /quota/redeem（限频 5/min/user）
- [ ] `backend/app/main.py` 注册路由
- 验证：`cd backend && python -m pytest tests/ -x -q`（此时应全绿，新端点无测试）

## Step 3 — 后端：token 预检 + 会话结算

- [ ] `backend/app/routers/conversation.py`：
  - token 端点：ensure_quota → 余额 <60 → 402 detail dict `{message, code:"quota_exhausted", balance_seconds}`；通过则建 ConversationSession(pending, conversation_id)，响应加 `balance_seconds`、`session_limit_seconds`
  - 新增 POST /conversation/session-end（design.md §4.2 幂等结算）
  - token 端点限频 10/min/user
- [ ] `backend/tests/test_quota.py`：全部后端验收用例（mock ElevenLabs）
- 验证：`python -m pytest tests/test_quota.py tests/test_conversation.py -q` 全绿
- 回滚点：Step 1-3 仅新增表/端点 + token 增量字段，可整体 revert

## Step 4 — 后端：管理端兑换码 + 对账脚本

- [ ] `backend/app/routers/admin.py`：POST/GET /admin/redeem-codes（verify_admin，生成用 secrets，列表脱敏）
- [ ] `backend/scripts/reconcile_conversation_usage.py`（或 deploy/ 旁，看现有脚本习惯——backend 无 scripts 目录则新建）：--dry-run 支持
- [ ] test_quota.py 补管理端用例
- 验证：pytest 全绿

## Step 5 — 前端：对话页额度集成

- [ ] `web/src/pages/Conversation.tsx`：进入页拉 /quota/me；额度卡片（余量 mm:ss + 明细链接→/recharge）；402 → "额度不足"态 + 去充值；动态 sessionLimit=min(600,max(60,balance))；到时挂断文案区分；挂断后 POST session-end（sendBeacon/keepalive 兜底）+ toast 本次消耗
- [ ] `web/src/pages/Conversation.css` 增量样式（tokens.css 变量，深浅主题）
- [ ] `web/src/pages/Profile.tsx`：对话入口显示剩余额度（复用 /quota/me，静默失败不阻塞）
- [ ] 更新 `web/tests/conversation.spec.ts`
- 验证：`cd web && npm run lint && npm test`

## Step 6 — 前端：/recharge 页

- [ ] `web/src/pages/Recharge.tsx` + `Recharge.css`：余额卡、兑换码输入+兑换、套餐文案（联系客服，无真实支付）、最近流水列表；路由注册（App.tsx，__CONVERSATION_ENABLED__ 门内）
- [ ] `web/tests/recharge.spec.ts`：兑换成功/失败、360–1920px 无溢出
- 验证：`npm run lint && npm run build && npm test`；`dist/sw.js` 中 NetworkOnly 规则仍先于通用缓存

## Step 7 — 管理端 UI

- [ ] `web/src/pages/Admin.tsx`（+ admin.css）：兑换码生成表单（数量/分钟/批次）→ 结果明文列表（复制按钮）→ 历史码状态列表
- 验证：`npm run lint && npm run build && npm test`

## Step 8 — 全量检查与收尾

- [ ] backend pytest 全量 + web lint/build/test 全量
- [ ] 对照 PRD 验收清单逐条核对
- [ ] spec 更新：`realtime-conversation.md` 增补额度契约（402、session-end、上限=min(600,余额)）；如产生新通用模式则沉淀 backend spec
- [ ] git commit（backend/frontend 可分两个 commit）
- [ ] 部署（用户确认后执行 deploy.sh --backend）：先后端后前端；上线后手动跑一次对账脚本 dry-run 验证

## 风险提醒

- ElevenLabs 会话详情在挂断瞬间可能 404（数据延迟）→ unverified 暂扣 + 对账修正是设计内路径，测试必须覆盖。
- 旧前端 + 新后端中间态不扣费 → 对账兜底；尽量同批部署。
- SQLite（测试）与 PostgreSQL（生产）的 upsert 语法都走 SQLAlchemy `insert().on_conflict_do_nothing()`，两方言均支持。
