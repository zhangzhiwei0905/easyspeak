# 偏好与系统提示词快照技术设计

## 1. Preference domain

### Table

新增 `user_conversation_preferences`：

| 列 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `openid` | PK/FK | — | 用户 |
| `correction_mode` | VARCHAR(16) | `immersive` | `immersive` / `coach` |
| `show_translation_toggle` | BOOLEAN | `true` | 设置页控制是否在对话页展示 AI 译文开关 |
| `translation_enabled` | BOOLEAN | `false` | 对话页右上角译文开关的持久化状态 |
| `updated_at` | TIMESTAMP | now | 更新时间 |

偏好不存 `AppSetting` 全局键，也不用客户端唯一权威；跨端一致性由服务端保证。旧客户端不认识新字段时忽略即可。

### API

- `GET /api/v1/conversation/preferences`（JWT，`no-store`）：无记录时懒创建默认行或直接返回默认对象。
- `PUT /api/v1/conversation/preferences`（JWT，`no-store`）：
  - body 允许局部字段；
  - `correction_mode` 只允许 `immersive|coach`；
  - 布尔字段严格布尔；
  - 返回更新后的完整对象；
  - 限频并拒绝未知字段，避免静默写错。
- 新建会话时由服务端在准入事务前读取偏好并冻结，不信任客户端随会话创建传来的模式。

### UI

- `web/src/pages/Settings.tsx` 增加“口语对话”设置块：
  - 纠错方式二选一（单选卡片/分段控件），默认沉浸畅聊；每项有一句中文解释；
  - “在对话页显示 AI 译文开关”开关，默认开；
  - 保存采用局部乐观更新，失败回滚并提示。
- `Conversation.tsx` 开始前设置区域显示当前纠错模式和一个“修改”入口（跳转 `/settings`），让用户知道本次对话将使用的模式；实时对话中不提供切换。
- 首次渲染使用本地缓存（例如 `storage` 既有封装）显示偏好，后台 GET 覆盖；缓存仅偏好字段。

## 2. Policy snapshot

### Building block

新增服务端模块（建议 `backend/app/utils/conversation_policy.py`），统一入口：

```python
build_policy_snapshot(
    *,
    base_prompt: str,
    learner_difficulty: str,
    mode: str,
    scenario: dict | None,
    preferences: ConversationPreferences,
) -> dict
```

返回结构（仅服务端保存与提供方使用）：

```json
{
  "version": "conv-policy-2026-12-v1",
  "mode": "free|topic",
  "correction_mode": "immersive|coach",
  "learner_difficulty": "beginner|intermediate|advanced",
  "learner_cefr": "A1-A2|B1-B2|C1-C2",
  "system_prompt": "...",
  "opening_prompt": "...",
  "wrap_policy_version": "conv-wrap-2026-12-v1",
  "prompt_hash": "sha256..."
}
```

- `prompt_hash` 只用于审计/排查，不返回给普通客户端。
- `opening_prompt` 继续按级别和场景生成，并受纠错模式影响：沉浸畅聊不暗示会纠错，实时教练也不在开场自我介绍里承诺“句句纠错”。
- 总长度设硬上限（例如 12,000 字符），超限拒绝生成快照并在服务端报错，不截断安全/纠错规则。

### Composition order (later sections win)

1. **Base**：供应基础教学与安全规则；管理员自定义 Gemini 文本只替换这一层。
2. **Level**：继续使用 `DIFFICULTY_CONVERSATION_GUIDANCE`，并移除其中“纠正错误”的硬编码表述，改为中性难度/句长/词汇指引。
3. **Scenario**：自由对话或场景实战主题、目标表达、角色设定；移除 `build_topic_scenario` 里固定“Correct only important mistakes”。
4. **Correction mode**：只插入一段 `IMMERSIVE_RULES` 或 `COACH_RULES`。
5. **Hint rule**：仅用户明确求助时给很短提示，不因沉默主动提示；不替用户长篇代答。
6. **Wrap rule**：当系统提示已进入最后收尾阶段，停止开新话题，简短回顾 1–2 个真实内容并自然结束。
7. **Output rules**：短句英语口语、通常每轮一个追问、短回答也有意义、不输出 Markdown/列表、不声称发音/口音评分、不假装记住未提供的跨会话信息。

### Correction policy strings

- **沉浸畅聊 `immersive`**
  - 不主动指出语法、用词、发音或表达错误，不把对话变成测验；
  - 优先回应真实意思并保持话题流畅；
  - 若无法理解，只做一次简短澄清，不借机讲解语法；
  - 错误留到结束后复盘，不在对话中记录或宣称已纠错。
- **实时教练 `coach`**
  - 先回应用户真实意思，再在自然句子里最多纠正 1 个重要错误（影响理解的语法、时态、关键用词或明显不自然表达）；
  - 每轮不叠加多个纠错，不打断表达，不纠正无关紧要的小错误；
  - 不做发音、口音、语速评分，也不根据文字推断听感；
  - 若本轮没有重要错误，不为了纠错而纠错。

### Base prompt cleanup

必须排查并改写以下位置的冲突语句：

- `backend/app/utils/conversation_provider.py` 的 `DEFAULT_GEMINI_SYSTEM_PROMPT`：当前有 “Gently offer a more natural version ... after they finish”；
- `backend/app/utils/conversation_scenario.py` 的 `build_topic_scenario`：当前有 “Correct only important mistakes gently after responding”；
- `backend/app/utils/qwen_relay.py` 的 `TUTOR_INSTRUCTIONS`：当前有 “Correct only important mistakes”；
- `backend/app/utils/fish_audio.py` 的 `TUTOR_INSTRUCTIONS`：同上。

基础规则改为描述角色、口语风格、短回答与明确求助处理；纠错只由统一的纠错策略段承担。管理员自定义 Gemini prompt 允许保留自己的风格，但 UI 文案说明系统会在末尾追加不可覆盖的对话策略。

## 3. Provider application

### Session creation

`POST /api/v1/conversation/sessions`：

1. 读取用户偏好。
2. 构建 `scenario_snapshot_json`（既有历史/场景用途）和 `policy_snapshot_json`（新列）。
3. 保存到 `ConversationSession`，同时写 `prompt_version`。
4. 依据不同供应商传递策略：
   - **Qwen / Gemini**：会话建立后由中继从数据库读取 `policy_snapshot_json`；现有中继的场景读取逻辑扩展为优先读取该快照。上游 session.update/setup 的 instructions 使用完整 `system_prompt`；opening prompt 沿用中继注入逻辑。客户端看不到完整提示词。
   - **Fish**：`create_agent_session(...)` 接收策略快照的 `system_prompt` 与 `opening_prompt`，写入现有 `overrides.system_prompt / first_message_prompt`。不需要客户端传提示词。
   - **ElevenLabs**：在已认证、`no-store` 的 bootstrap 中附上供 SDK 启动使用的 prompt override 字段（由服务端生成，仅包含策略文本），`elevenLabsConversation.ts` 将其传给 `startSession` 所支持的 `overrides.agent.prompt`（按安装版本类型验证具体字段）。不得包含任何密钥/内部 URL；客户端不持久化、不日志输出该字段。若当前 SDK/Agent 不支持可靠的 prompt override，先实现并验证兼容方式，再宣称 EleventLabs 支持；不能静默忽略偏好。

### Sync vs admin test

- 管理员在线试测（`AdminVoiceTestStudio`）保持独立、不扣用户额度；若使用相同基础提示词常量，应同步清理其中强制纠错句，或显式传入默认 `immersive` 策略，避免测试行为与线上不一致。
- 会话期间修改偏好不会重建当前 provider session。

## 4. Final-message envelope

为避免后续任务重复解析 provider 事件，统一前端消息事件：

```ts
type ConversationMessage = {
  id: string
  role: 'user' | 'agent'
  text: string
  final: boolean
  interrupted?: boolean
}
```

- `VoiceCallbacks.onMessage` 增加 `final: boolean`（或事件包装里表达），旧调用方可默认视为 `true`。
- 各适配器映射：
  - Qwen/Gemini 中继：最终 `transcript` 事件 → `final: true`（当前中继只发 final）。
  - Fish：`onAgentResponseDelta` → `final: false` 的同 id 更新；`onAgentResponse` → `final: true`；`onTranscriptSnapshot` 的已完成行 → `final: true`；用户最终转录 → `final: true`。
  - ElevenLabs：SDK 只提供最终 `onMessage` 时 → `final: true`；若 SDK 后续提供 partial 事件，按事件类型区分，不把 partial 当最终。
- `Conversation.tsx` 继续按 `role + id` 替换同一行；新增 `final` 状态仅用于内部消费者，不改变现有显示。
- 历史详情接口在读取旧 `transcript_json` 时生成连续 `sequence` 并返回 `final: true`，不要求迁移旧数据；新写入保持只存最终消息。

## 5. Database compatibility

- `ConversationSession` 增量列：
  - `policy_snapshot_json TEXT`
  - `prompt_version VARCHAR(64)`
  - `prompt_hash VARCHAR(64)`
- 通过 `conversation_schema.py` 对 SQLite/PostgreSQL 幂等 `ADD COLUMN`；新表 `user_conversation_preferences` 由建表流程创建并建唯一主键。
- 旧会话 `policy_snapshot_json` 为空时：
  - 历史展示不受影响；
  - 复盘可把纠错模式视为 `immersive`（旧行为可能并未严格沉浸，但不会回写旧会话）；
  - 不尝试用新提示词重新启动旧会话。

## 6. Security, performance, rollback

- 偏好 GET/PUT 前端缓存仅保存公开偏好，不缓存提示词或策略哈希。
- 提示词构建为纯本地字符串/哈希计算，不引入额外网络调用。
- 会话创建不增加外部模型调用；ElevenLabs bootstrap 响应仍 `no-store`。
- 回滚：旧代码忽略新表和 `policy_snapshot_json` 列；如果提示词新策略出现问题，可通过 `prompt_version` 配置回退到旧策略文本，但保留偏好 UI 与数据。
