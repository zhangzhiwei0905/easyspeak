# 对话体验升级跨模块设计

## 1. Existing boundaries

- 前端会话入口：`web/src/pages/Conversation.tsx`，通过 `web/src/lib/conversation.ts` 适配 `elevenLabsConversation.ts`、`qwenConversation.ts`（Qwen/Gemini 中继）、`fishAudioConversation.ts`。
- 后端会话与计费：`backend/app/routers/conversation.py`、`backend/app/utils/conversation_sessions.py`、`backend/app/models/quota.py`。
- 已存在服务端最终转录快照：`backend/app/utils/conversation_transcripts.py` 与 `ConversationSession.transcript_json`；历史接口已统一为 `view=unified`，详情接口返回 `{role, text, sequence?, interrupted?}`。
- 已存在文本模型解析层：`backend/app/utils/provider.py` 的 `resolve_provider(db)` / `chat_completion(...)`，默认使用后台配置的默认供应商。提示、翻译、复盘都不应绕过该层直连厂商。
- 已存在原生音频桥：`web/src/lib/nativeAudio.ts`、`ios/App/App/SceneDelegate.swift`、`android/app/src/main/java/xyz/amazingzz/easyspeak/NativeAudioPlugin.java`。原生相册保存应复用同样的本地 Capacitor 插件模式。

## 2. Shared product contracts

### 2.1 User preferences

- 权威存储：新增 `user_conversation_preferences`，按 `openid` 唯一，首次读取懒创建默认值。
- 字段：
  - `correction_mode`: `immersive`（默认）| `coach`
  - `show_translation_toggle`: boolean（计划默认 `true`）
  - `translation_enabled`: boolean（计划默认 `false`）
  - `updated_at`
- `GET /api/v1/conversation/preferences` 返回当前用户偏好；`PUT` 做整体/局部校验更新。
- 前端可缓存到 `localStorage`/Capacitor Preferences 以先渲染，但服务器是跨端权威；缓存只保存偏好，不保存提示词、转录或供应商密钥。
- 新会话在准入时读取一次偏好并写入会话快照；进行中的会话不随偏好更新改变。

### 2.2 Session policy snapshot

- 所有供应商的新会话共享同一份服务端构建的会话策略：
  1. 基础教学与安全约束；
  2. 学习者水平与 CEFR 指南；
  3. 自由对话或场景实战上下文；
  4. 纠错模式（沉浸畅聊 / 实时教练）；
  5. 提示规则（仅用户明确求助时给很短提示，不按沉默主动插话）；
  6. 收尾规则（末段停止开新话题、做简短口头收尾）；
  7. 输出约束（短句、英语口语、通常每轮一个追问、不虚构发音评分）。
- 现有 `DEFAULT_GEMINI_SYSTEM_PROMPT`、`build_topic_scenario`、`TUTOR_INSTRUCTIONS` 中硬编码的纠错句子必须改为中性描述，由统一的纠错策略段最终决定，避免“沉浸畅聊”仍被基础提示词要求纠错。
- 会话快照保存 `prompt_version`、`correction_mode`、`wrap_policy_version` 及内部完整策略；对外响应只返回安全的 `session_features` 和模式标识，不把内部提示词作为普通 UI 数据暴露。
- 提供方接入方式：
  - Qwen/Gemini：后端中继在 `session.update` / `setup.systemInstruction` 中使用完整快照。
  - Fish：`create_agent_session` 的 `system_prompt` / `first_message_prompt` 使用完整快照。
  - ElevenLabs：通过会话启动的受支持 prompt override 下发由后端组装的同一策略文本。该文本会存在于已认证会话的客户端配置中，因此不得包含密钥、内部 URL 或其他秘密；响应必须 `no-store`，不记录到日志。

### 2.3 Canonical final transcript

- 统一消息信封：`{id, sequence, role: "user"|"agent", text, interrupted, final, received_at?}`。
- 只有 `final=true` 的完整消息可作为提示锚点、翻译源和复盘证据；partial/delta 只用于实时显示，不持久化为独立消息。
- 服务端 `transcript_json` 保持向后兼容：读取 v1，新增字段可选；新写入增加归一化顺序、`transcript_revision` 与完整/部分状态。迟到转录（ElevenLabs、Fish 详情回调等）更新同一会话并触发待生成复盘重新评估。
- 删除历史文字的既有语义不变；删除后不得再基于云端转录重新生成或恢复复盘内容。

### 2.4 Async text tasks

- 提示、翻译、复盘统一使用 `resolve_provider(db)` 所得文本供应商；不新增硬编码模型名。
- 每个任务都必须具备：长度/条数硬限制、输入注入隔离（转录按数据而不是指令处理）、Pydantic/等价严格校验、超时、单用户限频、幂等/去重、可观测的错误码（不含原文）。
- 语音主链路永远不等待文本模型：提示有即时兜底、翻译异步替换、复盘后台生成。
- 建议预算基线（实现时可按实际模型再调，但不得取消）：
  - 提示：输入最多 6 条最终消息、总计 ≤ 2,500 字符；输出 ≤ 300 字符；总超时 4s。
  - 翻译：单条 ≤ 1,200 字符；批量每次最多 8 条；总超时 6s。
  - 复盘：输入去重且限制在 64 条最终消息、≤ 12,000 字符；总超时 20s；一次结构修复后仍失败则使用确定性降级卡。
- 客户端不直接访问文本模型，不接收模型名称、密钥或原始供应商错误体。

### 2.5 Timing and channel contracts

- 不向用户展示倒计时，但内部保留隐藏时间线；服务端以音频真正连通/中继 ready 后记录的起始时间为权威。
- 端点能力：
  - 中继供应商（Qwen/Gemini）由服务端在达到收尾时间时直接向上游注入收尾指令，到硬上限强制关闭并收口。
  - 客户端直连供应商（ElevenLabs/Fish）在 `onConnect` 幂等上报已连接，服务端返回/确认隐藏时间线；前端只负责在收尾时刻触发一次幂等 `wrap-cue` 请求并调用适配器能力，硬结束仍由服务端租约/截止时间与供应商上限兜底。
- 收尾指令以“停止开新话题、用约 45–60 秒做 1–2 点口头回顾并自然结束”为目标；用户中途继续说话时允许极短回应，但不再展开新话题。
- 各供应商必须实现统一适配器接口：`injectWrapCue(instruction)`、`interrupt(reason)`（若能力支持）、`setCaptureGate(open/closed)`、`getAudioRoute()`、`reportMetadata(event)`。不支持的能力显式降级，不伪造成功。

### 2.6 Recap payload and card data

- 服务端只存储和返回结构化复盘 JSON，不返回任意 HTML/脚本。
- 顶层必要字段：
  - `version`, `variant` (`full|coach|light|open_mic`), `tier` (`full|light|open_mic`)
  - `date`（Asia/Shanghai 日期）, `mode` (`free|topic`), `duration_seconds`, `correction_mode`
  - `theme {en, zh}`, `headline {en, zh}`
  - `expressions[]`（最多 2 个用于气泡卡；记录 `source_type`）
  - `next_try {en, zh}`
  - `starters[]`（`open_mic` 状态 3 句）
  - `coach`（实时教练时 `{you_said, better, note}`）
  - 内部 `evidence {user_turn_count, substantive_user_turns, message_ids}`，默认不显示在卡片
- 内容变体与证据规则由 `conversation-wrapup-recap` 定义并验证；卡片渲染器不能自行推断用户说过什么。
- 卡片渲染只用 payload 和本地品牌字体资源；同一 payload 的预览和导出共用同一份绘制逻辑。

## 3. Data flow

1. 用户打开对话设置/页面：读取偏好（本地缓存先渲染，后台刷新）。
2. 点击开始：后端校验额度与单会话，读取偏好，构建并保存提示词快照；启动所选供应商会话。
3. 音频与消息：适配器应用回声门控；消息以统一最终信封更新前端转录；服务端/客户端定位当前问答。
4. 提示：每个 AI 最终问题后后台预取下一轮提示到客户端会话缓存；点击立即展示缓存或本地场景兜底，不写入转录。
5. 翻译：右上角开关决定是否对 AI 最终消息发起异步翻译；结果作为附属文本显示并缓存，不进入提示词/复盘输入。
6. 收尾：服务端隐藏时间线达到收尾点时注入收尾指令；10 分钟上限或用户挂断时立即停播并结算。
7. 复盘：后台任务等待/重试最终转录并可靠归一，做证据分级，调用默认文本供应商或确定性模板，生成结构化 payload。
8. 卡片：结束页/历史页用本地 Canvas 绘制品牌气泡卡；Native 调用本地相册插件保存，Web 分享/下载。

## 4. Data model and migration shape

- 新表：`user_conversation_preferences`、`conversation_recaps`、`conversation_translations`。
- `ConversationSession` 仅做增量列，不重写旧表：
  - `preference_snapshot_json`（或安全等价形式）
  - `prompt_version`
  - `voice_connected_at`
  - `wrap_cue_sent_at`
  - `transcript_revision`
- 复用 `conversation_schema.py` 的幂等增量迁移模式；SQLite 与 PostgreSQL 都需要可重复启动。新表通过既有建表流程创建，新增旧表列必须幂等 `ADD COLUMN`。
- 所有历史旧会话读取时使用兼容默认值：纠错模式视为 `immersive`、无快照时可补建当前偏好但不回写历史行为、无复盘时按需生成或返回 `open_mic`。
- 新表均按 `openid` 做所有权校验；会话删除文字时关联的翻译缓存/复盘在读取层失效，避免“删了原文还能看到旧复盘”的隐私回归。

## 5. Provider capability matrix (initial; verify before coding assumptions)

| 能力 | Qwen | Gemini | Fish | ElevenLabs |
| --- | --- | --- | --- | --- |
| 服务端完整提示词 | 现有 `session.update` | 现有 setup | 现有 session overrides | 启动时 prompt override，经认证客户端下发且不记录 |
| 收尾指令注入 | 中继上游文本控制，需协议验证 | `clientContent` 文本控制，需协议验证 | 适配器/SDK 控制需验证；无可靠通道时由服务端硬收口+app 端提示 | `sendContextualUpdate` 可用 |
| AI 播放期间门控 | 自有 PCM 帧门控 | 自有 PCM 帧门控 | SDK 麦克风静音/输入能力需验证 | SDK `setMuted` 能力需验证 |
| 用户主动打断 | 客户端先停播 + 中继取消 | 客户端先停播 + 中继取消 | SDK `interrupt()` 可用 | SDK 原生没有公开 interrupt 时显式降级，不提供假按钮 |
| 本地播放音量控制 | 自有 AudioContext | 自有 AudioContext | SDK 管理 | SDK 管理，注意 iOS 音频会话重配 |
| 最终转录 | 中继快照 | 中继快照 | 服务端详情同步 | 结束详情同步（迟到需重试） |

## 6. Privacy, security, reliability

- 不保存原始音频；诊断不包含音频、转录文本、令牌或查询串。
- 所有新增接口使用现有 JWT 鉴权、所有权检查、`Cache-Control: no-store`、输入长度和速率限制。
- 复盘与提示将转录视为不可信数据：系统指令与数据分段，拒绝 Markdown/HTML/链接，校验字段枚举与长度。
- 卡片图片不经过服务端；相册权限只请求“添加照片”所需最小权限，不请求读取整个相册。
- 任何失败都不能改变计费事实：文本模型失败不等于会话失败，也不得重复扣费或重复发起供应商会话。

## 7. Rollout and rollback

- 可分阶段发布：先音频修复与偏好/快照，再提示/翻译，再收尾/复盘，最后卡片与原生相册。每阶段都应可独立回滚且保留旧客户端兼容。
- 文本智能能力用服务端开关/配置可降级：关闭时提示仍展示本地场景兜底，翻译开关隐藏或提示暂不可用，结束后仍给出确定性开麦/场景卡。
- 数据库只做增量列和新表；旧版本代码忽略新列/新表。回滚代码无需删除新表。
- 原生相册插件必须随新壳发布；旧壳通过能力检测走分享/下载兜底。任何原生商店发布、OTA 发布或线上部署均需另行确认。
