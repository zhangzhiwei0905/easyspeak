# 偏好与系统提示词快照执行计划

## Order

1. 偏好表/API 与默认值
2. 统一策略构建器与基础提示词清理
3. 会话快照持久化与四供应商接入
4. 最终消息信封归一
5. 设置与开始页 UI
6. 逐供应商提示词审查和回归

## Checklist

- [x] 新增 `user_conversation_preferences` 模型/表与幂等迁移；实现 GET/PUT `/api/v1/conversation/preferences`，包含默认值、严格类型校验、`no-store`、所有权。
- [x] 为 `ConversationSession` 增加 `policy_snapshot_json`、`prompt_version`、`prompt_hash` 增量列与 SQLite/PostgreSQL 迁移回归。
- [x] 新建 `conversation_policy.py`：定义版本化组合顺序、沉浸畅聊/实时教练策略、提示规则、收尾规则、输出约束、opening prompt 与长度/哈希校验。
- [x] 清理 `DEFAULT_GEMINI_SYSTEM_PROMPT`、`build_topic_scenario`、`DIFFICULTY_CONVERSATION_GUIDANCE`、Qwen/Fish `TUTOR_INSTRUCTIONS` 中会与偏好冲突的强制纠错语句；保留角色、水平、场景、追问规则。
- [x] 会话创建时读取一次偏好并保存策略快照；管理端 Gemini 自定义提示词作为 base，策略段最后追加。
- [x] 四供应商接入：Qwen/Gemini 中继读取数据库策略；Fish 创建 session 时传 `system_prompt/first_message_prompt`；ElevenLabs 通过受支持 prompt override 传同一策略，验证版本和字段且不日志输出。
- [x] 统一消息信封：扩展 `VoiceCallbacks`/适配器和 `Conversation.tsx`，区分 final/partial，保留按 id 替换；历史 v1 转录兼容读取。
- [x] 设置页新增“口语对话”块（纠错方式、显示 AI 译文开关）并接入本地缓存+服务端持久化；`Conversation.tsx` 开始前显示当前模式与修改入口；进行中不提供切换。
- [x] 写测试（实现于 `backend/tests/test_conversation_experience.py` 与 `web/tests/conversation-experience-upgrade.spec.ts`）：默认沉浸、持久化、会话快照隔离、四供应商策略一致性、ElevenLabs 不泄露秘密、旧转录兼容、设置/对话 UI 联动。
- [ ] 做一份四供应商 × 两模式 × 两难度 × 自由/场景（适用时）的最终提示词差异审查表，确认没有冲突规则（自动化单测已覆盖四供应商与双模式策略校验，独立人工审查矩阵待按需补档）。

## Validation

```bash
backend/.venv/bin/python -B -m unittest backend.tests.test_conversation backend.tests.test_conversation_scenario backend.tests.test_qwen_realtime backend.tests.test_gemini_live backend.tests.test_fish_audio backend.tests.test_quota -v
cd web && npm run lint
cd web && npm run build
cd web && npx playwright test conversation.spec.ts conversation-topic.spec.ts fish-audio-conversation.spec.ts qwen-conversation.spec.ts gemini-conversation.spec.ts
```

新增后端测试建议放在 `backend/tests/test_conversation_preferences.py`、`test_conversation_policy.py`，前端覆盖设置页与对话开始前显示。

## Review gates

- **Prompt gate**：对每种纠错模式实际打印最终 `system_prompt` 做人工审查：沉浸模式不得出现任何“每轮纠错/立即纠正”字样；教练模式不得要求纠正所有错误或评价发音。
- **Admin gate**：确认管理员自定义 Gemini prompt 没有被静默覆盖或丢失，策略段与 UI 说明一致。
- **Privacy gate**：ElevenLabs 的 prompt override 只在已认证 `no-store` 响应中出现，不出现在日志、URL、错误上报或本地持久化。
- **Snapshot gate**：修改偏好不改变已创建会话的数据库快照。

## Rollback

- 偏好表和会话快照列均为增量变更；回滚代码无需删除数据。
- 若某供应商 prompt override 出现兼容问题，可仅对该供应商回退旧启动方式，保留偏好记录与其他供应商行为，但必须在 PRD/交付记录中标记该供应商未完成 R4，不能宣称一致。

## Verification Record (2026-12-16)

- 后端定向单测：`backend/.venv/bin/python -B -m unittest backend.tests.test_conversation backend.tests.test_conversation_scenario backend.tests.test_quota backend.tests.test_qwen_realtime backend.tests.test_gemini_live backend.tests.test_fish_audio backend.tests.test_conversation_experience -v` — 122 passed（含 `test_preferences_defaults_validation_and_persistence`、`test_policy_snapshot_frozen_across_providers_and_relays`）。
- 前端校验与构建：`npm --prefix web run lint`（0 errors）、`npm --prefix web run build`（生成 `web/dist/sw.js`）。
- Playwright E2E：`conversation.spec.ts`、`conversation-topic.spec.ts`、`qwen-conversation.spec.ts`、`gemini-conversation.spec.ts`、`fish-audio-conversation.spec.ts`、`conversation-experience-upgrade.spec.ts` 全部通过（全组对话 9 个 spec 共 86 个用例通过）。
