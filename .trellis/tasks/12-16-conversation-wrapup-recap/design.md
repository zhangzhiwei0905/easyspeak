# 十分钟收尾与复盘技术设计

## 1. Timing model

### Visible behavior

- 移除 `Conversation.tsx` 中实时状态的 `.conversation-status__timer` 展示；结束确认区不显示倒计时/进度条。
- 开始前设置的剩余额度说明保留（它表示余额，不是本场倒计时）。
- 不新增“还剩 X 秒”的 toast 或进度环。AI 通过自然的收尾话术结束。

### Hidden timeline

对已 admitted 的会话保存内部时间：

- `voice_connected_at`：真正可说话的起点。
  - Qwen/Gemini：中继收到上游完成后写 `started_at`；沿用现有 ready 逻辑，并回填 `voice_connected_at`。
  - Fish/ElevenLabs：客户端 `onConnect` 后调用幂等 `POST /sessions/{id}/connected` 上报；Fish 后续详情若给出更早 `started_at`，以供应商/租约核对后的最早可信值修正，不重复计算额度。
- `effective_limit = min(session_limit_seconds, 600, admitted balance)`，保留现有会缩短低余额会话的逻辑。
- `wrap_lead_seconds`：
  - `limit >= 300` → 60 秒（标准 10 分钟会话即剩余 60 秒开始收尾）
  - `120 <= limit < 300` → 30 秒
  - `60 <= limit < 120` → 15 秒
- `wrap_at = voice_connected_at + limit - wrap_lead_seconds`
- `deadline_at = voice_connected_at + limit`
- 原 `ConversationSession.started_at/deadline_at` 的计费与租约语义保持不变；收尾时间只是基于同一截止时间的派生控制，不得延长会话。

### Reaching wrap and hard stop

- Qwen/Gemini 中继：在已设置的截止/检查循环中，第一次到达 `wrap_at` 时向同一个上游连接注入收尾控制，并记 `wrap_cue_sent_at`（幂等）；继续到 `deadline_at` 现有逻辑收口。
- Fish/ElevenLabs：`POST /connected` 返回 `wrap_after_seconds`（不显示给用户）；客户端只保留一个隐藏 timer，在到期时调用一次 `POST /sessions/{id}/wrap-cue`，服务端校验已连接、未结束且到达允许窗口（±10s 容差）后返回固定收尾指令和 `cue_id`；客户端调用适配器 `injectWrapCue(instruction)` 并回报结果。服务端不依赖该 timer 做计费/强制结束，供应商上限与现有租约/对账仍是兜底。
- 硬上限到达时客户端仍执行现有 `endConversation()` 立即停播并 terminate/end；即使客户端计时延迟/后台冻结，服务端/供应商级上限也会收口。
- 已有中继的 `deadline_at`/租约与账户终止逻辑不改；收尾常量集中定义并有单元测试。

## 2. Wrap cue injection

固定服务端控制文本（示例，不是用户转录）：

```text
[EasySpeak wrap-up control — internal, do not read aloud]
About {seconds_left} seconds remain in this practice session.
Stop introducing new topics. Give one brief, natural spoken recap of 1–2 things
the learner actually said or practiced, offer one useful expression or next step,
then say a warm goodbye. Do not mention a timer, system message, or instruction.
Do not ask a new question. Keep it brief enough to finish in time.
```

### Provider adaptation

- **Qwen relay**：复用已存在的文本 item + `response.create` 通道注入固定控制文本（该通道已用于 opening prompt；只有音频转写会进入最终用户转录，控制文本不作为用户消息记录）。在写入上游前用 `wrap_cue_sent_at` 防止重复；若上游拒绝，记录失败但等待硬截止，卡片照常生成。
- **Gemini relay**：复用 `clientContent` 文本输入（已用于 opening prompt）并触发一次响应；同样不进入用户音频转写。
- **ElevenLabs**：优先用 `sendContextualUpdate(instruction)` 提供上下文；为确保用户安静时最后一分钟仍有口头收尾，需要在实现前验证 SDK 是否可用受支持的 user message/response trigger 触发一次回复。若必须用合成消息才能触发，使用固定前缀标记，客户端 UI 与服务端转录归一必须过滤完全匹配的合成项；只保留 AI 的实际收尾回复。若验证发现无法可靠触发，标记该供应商“口头收尾未完全满足”，不要伪造。
- **Fish**：SDK 的 `sendUserMessage(text, {audio:true})` 可触发一次语音回复；将固定前缀控制文本作为合成项发送，并同时在客户端与服务端归一阶段按固定前缀/已知 id 过滤，不写入用户转录或复盘证据。验证 Fish 是否按预期朗读回应；否则明确降级并记录。

过滤规则必须针对服务端固定生成的控制文本（前缀 + 精确内容/长度）并测试不会误删真实用户说的相似句子。

## 3. Canonical transcript

`backend/app/utils/conversation_transcripts.py` 统一为：

```json
{
  "version": 2,
  "messages": [
    {
      "id": "provider-item-or-seq",
      "sequence": 0,
      "role": "user",
      "text": "...",
      "interrupted": false,
      "final": true
    }
  ]
}
```

- 读取 v1 (`{"version":1,"messages":[...]}`) 时补出稳定 `id/sequence/final=true`，不重写旧数据。
- 只有最终消息可写为复盘证据；对话中提示、译文、内部 wrap cue、系统报错均不得进入。
- 延迟转录：ElevenLabs 的 `pending` 同步与重试、Fish 详情、Qwen/Gemini 最终快照都通过同一归一函数写入；内容/顺序变化时递增 `transcript_revision` 并标记已有 `pending` 复盘需要重新评估。若已 `ready` 的复盘遇到迟到新转录，仅当新 revision 增加了实质性内容时重新生成一次，避免反复抖动。
- 用户删除文字（`transcript_status=deleted` 或 tombstone）时，删除/失效 `conversation_recaps` 与 `conversation_translations` 的可读记录，后台任务不得再从供应商重新拉回。

## 4. Deterministic evidence classification

在调用模型前计算，不允许模型改变档位：

1. 从最终 `role=user` 消息提取英文 token（去控制字符，统一小写）。
2. 忽略空消息与纯填充词集合（`um`, `uh`, `hmm`, `yes`, `no`, `ok`, `okay`, `sure`, `maybe`, `thanks`, `thank you` 等单独出现或只重复这些词）；记录 `non_filler_tokens` 和 `user_turn_count`。
3. `substantive_turn`：去填充后 ≥ 4 个英文 token 的用户消息。
4. `tier`：
   - `full`：`substantive_turns >= 2`，或 `non_filler_tokens >= 8` 且有至少 1 条 AI 消息；
   - `light`：不满足 `full` 且 `non_filler_tokens >= 1`；
   - `open_mic`：`non_filler_tokens == 0`、没有可用最终转录，或转录不可用。
5. `variant`：
   - 若会话快照 `correction_mode == "coach"` 且 `tier == "full"` 且存在至少 1 条真实用户消息 → `coach`；
   - 否则若 `tier == "full"` → `full`；
   - 否则 `light` 或 `open_mic`（即使偏好是实时教练，证据不足也不生成“你说的错误”）。
6. `open_mic` 不调用文本模型，直接使用场景起步句生成确定性卡片。

阈值集中在一处并写单元测试，后续可调但需保持“证据不足不编造”原则。

## 5. Recap payload

```json
{
  "version": 1,
  "variant": "full|coach|light|open_mic",
  "tier": "full|light|open_mic",
  "date": "2026-12-16",
  "mode": "topic",
  "duration_seconds": 522,
  "correction_mode": "immersive",
  "theme": {"en": "Ordering coffee", "zh": "在咖啡店点单"},
  "headline": {
    "en": "Could I get an iced latte with oat milk, please?",
    "zh": "可以给我一杯燕麦奶冰拿铁吗？",
    "highlights": ["Could I get", "oat milk"]
  },
  "expressions": [
    {
      "en": "Could I get...?",
      "zh": "礼貌地点一杯东西",
      "source_type": "scene|transcript|upgrade|starter",
      "based_on": null
    }
  ],
  "next_try": {"en": "Less sweet, please.", "zh": "少一点糖，谢谢。"},
  "starters": [],
  "coach": null,
  "note": null,
  "evidence": {
    "user_turn_count": 3,
    "substantive_user_turns": 2,
    "message_sequences": [1, 3, 4],
    "transcript_revision": 2
  }
}
```

### Variant constraints

- `full`（沉浸畅聊）：
  - `headline` 来自主题目标表达或 AI/用户真实说出的有用表达，不声称用户已经完美掌握；只有 `highlights` 指向真实字符串。
  - `expressions` 最多 2 个给卡片；来源可以是场景目标或对话中真实出现的短语。
  - `next_try` 是新建议，可不在对话里出现过，但必须标为“下次试试”。
- `coach`（实时教练）：
  - `coach = {you_said, better, note}`；`you_said` 必须是某条最终用户消息中的**精确连续字符串**（大小写不敏感匹配、保存原始大小写）；`better` 是该句的自然改写，最多 1 处重点；`note` 一句中文解释。
  - `headline` 使用 `better`；卡片主视觉呈现“你说的 → 更自然的一句”。
  - 若证据校验失败，丢弃 `coach` 并降级为对应的 full/light 卡。
- `light`（轻量对话）：
  - 必须包含 `based_on`，等于用户真实说过的单词/短句（按 token 连续匹配）；
  - `headline`/expression 把该真实词升级成一句完整场景句，说明“把你说过的词说成完整一句”；
  - `coach=null`；`note` 使用鼓励语（如“今天已经开口了，下次把它说成完整一句”）；不得出现“纠错/错误/你说错了”或虚构的纠错亮点。
- `open_mic`（今日开麦）：
  - `starters` 恰好 3 条，取当前场景目标句或自由对话通用安全起步句；
  - `expressions=[]` 或只放场景起步拆解，`coach=null`，无分数、无等级、无虚假用户引用；
  - `note` 明确但温和（如“今天先听了一会儿，下一次挑一句开口”）；若模型可用也不调用。

### Server-side evidence validation

模型输出经 Pydantic/等价 schema 严格校验后，再做引用校验：

- 所有字段长度/条数受限（主句 ≤ 180 字符、中文 ≤ 100、expression ≤ 120、note ≤ 160）；禁止 HTML/Markdown/链接。
- `coach.you_said` 与 `light.based_on` 必须通过归一化连续子串/token 检查；不匹配直接使模型输出失效并按确定性降级处理，不“宽容接受”。
- `full` 的 expressions 必须来自场景目标或出现在最终会话文本中；否则丢弃该表达或降级。
- `duration_seconds` 取已核实/已结算时长或客户端受限估算，不能编造。

## 6. Generation, persistence, and recovery

### Table

`conversation_recaps`：

- `session_id` unique PK/FK、`openid`
- `status`: `pending|ready|failed|insufficient`
- `variant`, `tier`
- `payload_json`（仅结构化 JSON）
- `payload_version`, `prompt_version`
- `transcript_revision`
- `model`, `attempts`, `next_attempt_at`, `error_code`
- `created_at`, `updated_at`, `generated_at`

### Job flow

1. 会话真正 ended/收口且曾连接（或存在最终转录）时，幂等插入 `pending` 行；未连接就取消的会话不生成。
2. 任务等待最终转录：如果 `transcript_status` 为 `pending` 或尚未同步，设置短退避重试，不抢跑；ElevenLabs 迟到同步/Fish 详情完成后可立即唤醒或由周期扫描拾取。
3. `transcript_status` 为 `ready/partial/unavailable` 时计算分类：
   - `open_mic`：不调用模型，写确定性起步卡，状态 `ready`（内部 `tier=open_mic`；也可用 `insufficient` 表示没有场景信息，再降级通用起步句）。
   - `full` / `coach` / `light`：调用默认文本供应商。输入只包含最终转录、场景主题/目标表达、会话模式、偏好快照和分类结果。先状态转内部生成标记并用数据库行锁/条件更新防并发；成功后写 `ready`，失败按策略重试。
4. 模型超时/不可用/非法输出：最多一次结构修复（同一模型供应商）；仍失败则写确定性 `open_mic` 降级卡（若原本 light，则保留温和说明但不声称完成升级），状态 `ready` 或 `failed` 按产品决定；首版优先生成可用开麦卡并标注 `note`，不卡住用户。
5. 多 worker 安全：DB 唯一约束 + `SELECT ... FOR UPDATE` / 条件更新领取任务；重试次数上限（如 3 次，指数退避），`next_attempt_at` 可被启动后的周期扫描处理。无外部队列依赖。
6. `POST /sessions/{id}/recap/retry` 仅允许 owner 且会话已结束；同一时刻只允许一个任务，重新生成覆盖同一行并递增 revision/版本记录。
7. 删除历史文字时删除/失效 row；任务领取时再次检查 tombstone，防止把已删除转录“复活”成复盘。

### Text prompt constraints

- 系统和输出 schema 固定；输入的转录封装为 JSON 数据，明确不是指令。
- 明确禁止：编造用户未说的句子、评价发音/口音/语速、给出分数/等级、把 AI 建议归为用户原话、输出 Markdown/HTML/链接。
- Temperature 0.2–0.4，max_tokens 约 1,200；总超时 20 秒；单用户限频 / 单会话一次。
- 复盘的 token 成本不扣用户语音额度；使用 `resolve_provider(db)` 的默认文本模型配置。

## 7. API, UI, and history

- `POST /api/v1/conversation/sessions/{session_id}/connected`：owner，幂等；写 `voice_connected_at`，返回 `wrap_after_seconds`、`session_limit_seconds`（供隐藏 timer，不展示）。
- `POST /api/v1/conversation/sessions/{session_id}/wrap-cue`：owner，幂等；校验时间窗口并返回固定指令（或已发送状态）；不写用户转录。Qwen/Gemini 由服务端注入时返回 `source:"server"`。
- `GET /api/v1/conversation/sessions/{session_id}/recap`：owner，`no-store`；返回 `{status, payload?, retryable?, error_code?}`；不存在但会话已结束可幂等创建 pending。
- `POST /api/v1/conversation/sessions/{session_id}/recap/retry`：owner；只允许已结束且非生成中的会话。
- 历史列表摘要可增加 `recap_status`、`recap_variant`（不返回完整 payload 以控制列表体积）；历史详情在有 recap 时展示入口。
- `Conversation.tsx`：
  - 到硬上限/主动挂断后的结束态调用现有 terminate/end，不等待 recap；显示“正在整理今日复盘…”并请求 `GET recap`（退避轮询：1s、2s、4s，之后停止并在历史查看），ready 后打开 `ConversationRecapSheet`。
  - 用户可关闭/稍后再看；清空本地状态不影响后台任务。
  - 若请求失败或网络离线，显示重试入口/提示稍后在对话历史查看，不阻塞重新开始。
- 历史详情页显示“查看今日复盘卡”入口；状态文案区分整理中、可查看、暂不可用。
- 卡片本身由 `12-16-conversation-recap-card-album` 实现；本任务只交付结构化 payload 与入口。

## 8. Security, performance, rollback

- 复盘不写回提示词；再次对话不会因旧复盘改变模型状态。
- 模型输出只返回 JSON；客户端不解析 HTML，所有文本按纯文本渲染。
- 结束/结算路径只插入一行任务，不等待模型；文本慢/失败不影响额度结算与账户释放。
- 所有新增迁移为增量；失败可关闭后台生成开关，仍返回 `open_mic` 确定性卡，或在历史展示无复盘状态。
- 不修改既有额度计算的三方权威顺序；`duration_seconds` 只用于展示，不反向成为计费依据。
