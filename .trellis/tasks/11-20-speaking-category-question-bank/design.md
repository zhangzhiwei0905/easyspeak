# 口语翻译分类题库重构 - 技术设计

## 1. 目标与边界

本设计把现有“一个固定场景、10 道固定题”的口语翻译练习升级为：

- 10 个固定大类，复用主题测验既有分类。
- 每个分类下由管理员维护至少 20 道已发布中译英口语句。
- 每轮按用户历史抽取 10 道题，新题优先，再补低分题和较久未练题。
- 录音、ElevenLabs STT、文本 LLM 评价、ElevenLabs TTS 和 10 句总结继续复用现有链路。
- 口语练习历史与统一学习记忆系统完全独立。

不在本设计中：

- 原始音频持久化或声学评分。
- 学习者练习时实时生成题目。
- 口语题进入 Learn/Quiz/Review 记忆队列。
- 新增自定义分类。

## 2. 当前实现与复用点

现有主要资产：

- `backend/app/routers/speaking.py`：会话、尝试、播放和总结 API。
- `backend/app/utils/speaking_seed.py`：固定酒店场景及增量建表。
- `backend/app/models/speaking.py`：scene/prompt/session/attempt 四张表。
- `backend/app/utils/speaking_evaluator.py`：DeepSeek 文本评价、严格 JSON 校验和确定性总结。
- `backend/app/utils/speaking_audio.py`：ElevenLabs-only STT/TTS。
- `web/src/pages/Speaking.tsx`：分类入口、录音、即时反馈和总结。
- `backend/app/utils/gen_jobs.py`：异步长任务、持久化进度和重启失败恢复模式。
- `web/src/components/AdminContentWorkspace.tsx`：后台审核、分页和任务状态交互模式。

可以直接复用：

- 会话快照、逐句重录、attempt 幂等键和 owner scope。
- ElevenLabs 音频上传、转写、播放授权和 provider fail-closed 契约。
- 五维文本评分、`would/could` 对比、音频claim 拒绝和总结 fallback。
- 后台长任务立即返回 job id、前端轮询、失败记录和重启中断恢复模式。

必须修改：

- 固定 10 题 seed 和场景列表。
- 题目从场景子项升级为带审核生命周期的分类题库。
- 开始会话从固定 prompt 列表改为按用户历史抽样。
- 评价上下文从场景角色改为分类、子场景、沟通意图和口语语域。
- 后端/前端类型和入口文案从 scene 语义迁移到 category 语义。

## 3. 数据模型

### 3.1 保留现有表名，演进语义

本期保留 `speaking_scenes` 和 `speaking_prompts` 表名，避免对已有 session/attempt 外键做破坏性重构。内部把 `SpeakingScene` 当作“分类”，把 `SpeakingPrompt` 当作“分类题目”。

字段映射：

- `speaking_scenes.slug`：分类 key，直接使用 `life|travel|work|...`。
- `speaking_scenes.title`：分类中文名。
- `speaking_scenes.description`：分类说明。
- `speaking_scenes.version`：分类题库版本。
- `speaking_scenes.enabled`：分类运营开关。
- 原有 setting/role/register/difficulty/goal/objectives 字段保留兼容，由分类行填稳定的通用值；新前端不再展示角色扮演语义。

理由：

- `speaking_sessions.scene_id` 和 `speaking_attempts.prompt_id` 已经存在并有历史数据。
- 新建平行 category/question 表会要求把 session 和 attempt 外键改为可空或双轨，增加生产迁移和回滚风险。
- 本轮可以用 API/UI 新命名隔离内部旧命名，后续再单独做纯数据表重命名。

### 3.2 `speaking_scenes` 分类 seed

启动时幂等保证以下 10 个 slug 存在：

```text
life, travel, work, social, shopping,
health, education, communication, emergency, entertainment
```

分类常量应收敛到一个共享模块，口语 seed、quiz、daily、admin 共用同一标签映射，避免新增第二套分类定义。建议新增 `backend/app/categories.py`，现有重复常量逐步改为引用它。

分类行始终 `enabled=True`，分类是否可开始由题目数量和 provider 状态决定，不从学习者侧隐藏分类。

### 3.3 `speaking_prompts` 题目字段

保留现有字段：

- `scene_id`
- `sequence`
- `chinese_text`
- `communicative_intent`
- `reference_answers_json`
- `key_language_json`

新增字段：

- `status VARCHAR(24)`：`legacy|pending|published|rejected|disabled`。
- `source VARCHAR(24)`：`legacy|ai`。
- `source_job_id VARCHAR(32)`：AI 补题任务关联。
- `difficulty VARCHAR(24)`：`basic|intermediate|advanced`。
- `subscene_tags_json JSON`：1 至 3 个日常子场景标签。
- `register VARCHAR(24)`：`casual|neutral|polite|formal`。
- `normalized_chinese VARCHAR(320)`：重复题检查。
- `version INTEGER`：题目内容版本。
- `reviewed_at DATETIME`：审核时间。
- `published_at DATETIME`：首次发布或重新发布时间。
- `rejection_reason TEXT`：驳回原因。
- `created_at DATETIME`、`updated_at DATETIME`。

约束：

- `(scene_id, sequence)` 唯一约束保留。新题 sequence 为该分类当前最大值加一，仅用于稳定排序，不用于抽样。
- 新增唯一索引 `(scene_id, normalized_chinese)`，防止同一分类重复中文题。
- 旧酒店题通过迁移标记 `status=legacy`，不进入新题池。

### 3.4 题目生命周期

```text
AI job          -> pending --publish--> published
pending         --reject--> rejected
published       --edit--> pending
published/rejected --disable--> disabled
```

规则：

- 只有 `published` 且分类 `enabled=True` 的题目可被抽样。
- 新题正式入口只有 AI 生成，生成后只能进入 `pending`。
- 管理员逐题编辑和审核；编辑已发布题后回到 `pending`，新会话不得继续抽到旧内容。
- 已开始会话使用冻结快照，不受后续编辑、驳回或停用影响。
- 为避免破坏 attempt 外键，后台“删除”采用禁用；只有确认没有任何 session/attempt 引用时才允许物理清理。

### 3.5 `speaking_generation_jobs`

新增口语题库生成任务表：

- `id VARCHAR(32)` 主键。
- `category_id INTEGER`，指向分类。
- `focus TEXT`，可选补充方向。
- `requested_count INTEGER`，默认 20。
- `status VARCHAR(24)`：`running|done|failed`。
- `model VARCHAR(160)`。
- `started_at`、`finished_at`、`duration_ms`。
- `snapshot_json TEXT`，持久化完整任务、错误、候选数和结果摘要。

Job 快照是任务展示和重启恢复的事实来源。候选题目另存 `speaking_prompts`，不塞进 job JSON。

## 4. 分类、进度和抽样

### 4.1 开放条件

分类对学习者可见，但只有同时满足以下条件才可开始：

1. ElevenLabs STT/TTS 配置有效。
2. 文本 LLM provider 有效。
3. 分类存在且 `enabled=True`。
4. 当前已发布题目数不少于 20。

状态优先级：

- `available`
- `preparing`：已发布题少于 20。
- `service_unavailable`：provider 配置或服务不可用。

`GET /speaking/categories` 返回 200 和 10 个分类，并通过状态字段区分以上三种原因。开始会话接口才返回 409/503 等错误。

### 4.2 用户进度

对当前用户和当前已发布题目集合计算：

- `practiced_count`：存在任一 `ready` attempt 的不同题目数。
- `published_count`：当前 published 题目数。
- `new_count`：当前 published 且从未有 ready attempt 的题目数。

只统计当前仍 published 的题，已停用题不计入当前题库进度。口语历史只读 `SpeakingAttempt`/`SpeakingSession`，不读取或写入 `MemoryState`、`UserProgress`。

### 4.3 每题历史

按 `openid + prompt_id` 聚合：

- `first_practiced_at`：最早 ready attempt。
- `last_practiced_at`：最近 ready attempt。
- `latest_session_score`：最近包含该题的 session 中，该题最佳 ready attempt 的分数。

分层：

1. `new`：没有 ready attempt。
2. `low_score`：`latest_session_score < 75`。75 与现有评分 verdict 的 needs-improvement 边界一致。
3. `stale`：已练但不属于 low_score。

### 4.4 每轮 10 题抽样

输入：用户、分类、已发布题池、随机源。

步骤：

1. 查询并计算每题历史和分桶。
2. 先取 new，再取 low_score，最后取 stale。
3. 每个分层内部使用多样化选择，不直接按 ID 顺序取前 N。
4. `new` 足够 10 道时，10 道全部来自 new。
5. new 不足时，全部保留，再用 low_score 填充；仍不足再用 stale。
6. 每个分层内优先覆盖不同一级子场景标签，并让已选难度的分布更均衡。
7. 若 eligible 总数不足 10，拒绝开始，不生成短轮。
8. 选中题按 session 内 1..10 重新编号，并将题目的当前版本和完整内容冻结到 `scene_snapshot_json`。

随机源默认使用 `SystemRandom`，测试可注入固定 RNG。抽样结果不要求跨请求稳定，但一旦会话创建必须稳定。

## 5. API 契约

### 5.1 学习者 API

新增/调整：

- `GET /api/v1/speaking/categories`
- `POST /api/v1/speaking/sessions`
  - 新请求：`{"category_key":"travel"}`
  - 兼容旧请求：`{"scene_id": 123}`，仅在新分类满足开放条件时可用。
- `GET /api/v1/speaking/sessions/{session_id}`
- `POST /api/v1/speaking/sessions/{session_id}/attempts`
- `POST /api/v1/speaking/sessions/{session_id}/advance`
- `POST /api/v1/speaking/sessions/{session_id}/summary/retry`
- `POST /api/v1/speaking/attempts/{attempt_id}/playback`

旧客户端兼容：

- 保留 `GET /api/v1/speaking/scenes`，返回当前 available 的新分类，映射为旧 scene summary。
- 旧请求 `scene_id` 可启动一轮新分类会话。
- 旧前端只用于兼容回滚，不再作为正式入口文案。

会话响应：

- 新增 `category` 对象：key、title、description、version。
- 新会话保留 `scene` 兼容字段，内容由 category 映射，避免旧前端立即崩溃。
- 旧会话没有 `category` 时，前端继续按旧 snapshot 读取 `scene`。
- `prompt` 增加 difficulty、subscene_tags、register；旧字段保持。

错误：

- 分类不存在：`404 category_not_found`。
- 分类已发布题不足 20：`409 category_preparing`，包含 `published_count`、`required_count=20`。
- provider 未配置：`503 speaking_unavailable`。
- published 题不足 10 但分类仍异常开放：`409 insufficient_questions`，并记录告警，不生成短轮。

### 5.2 管理 API

新增独立 `admin_speaking` router，统一挂在 `/api/v1/admin`，使用现有 `verify_admin`：

- `GET /admin/speaking/categories`
- `GET /admin/speaking/questions?category=&status=&q=&page=&size=`
- `PUT /admin/speaking/questions/{id}`
- `POST /admin/speaking/questions/{id}/publish`
- `POST /admin/speaking/questions/{id}/reject`
- `POST /admin/speaking/questions/{id}/disable`
- `POST /admin/speaking/categories/{key}/generate`
- `GET /admin/speaking/generate/jobs/{job_id}`
- `POST /admin/speaking/generate/jobs/{job_id}/retry`

管理 API 不要求 ElevenLabs 可用，只要求文本 LLM provider 可用于补题/评测。题目查询和统计在 SQL 中分页，不能先取全表再前端过滤。

## 6. AI 补题

### 6.1 任务执行

- `POST generate` 立即创建 durable job 并返回 job id。
- 单分类同一时间只允许一个 running job；重复触发复用当前 job。
- 后台线程使用 `asyncio.run` 调用现有文本 provider，与 `gen_jobs.py` 模式一致。
- 首次启动把遗留 running job 标记为 interrupted/failed。
- 成功时在一个事务内校验并插入恰好 20 道 pending 题。
- 任一题结构校验失败时做一次 JSON 修复调用；仍失败则整批失败，不插入部分候选题。

### 6.2 生成输入

- 分类 key、label、description。
- 可选 focus/补充方向。
- 当前分类已有中文原句，用于排除重复。
- 固定要求 20 道、日常自然口语、简短、多子场景、难度混合、避免教材腔。

### 6.3 生成输出

每道候选题必须包含：

- 中文原句
- 沟通意图
- 1 至 3 条参考英文
- 1 至 4 个关键表达
- difficulty
- 1 至 3 个 subscene tags
- register

校验：

- 数组长度必须为 20。
- 中文/英文/意图/标签非空且有长度上限。
- difficulty/register 必须在允许集合。
- 中文 normalized 后不得重复，也不得与同分类当前题目重复。
- 参考英文不能是唯一答案声明；提示词要求写自然口语。

### 6.4 审核

- 管理后台按分类展示待审核数量、已发布数量、是否达到 20 道门槛。
- 候选逐题打开详情，显示全部字段和来源任务。
- 通过即 `published`；驳回必须填写原因。
- 编辑已发布题后回到 pending，需重新发布才能进入新会话。
- 不提供整批一键发布。

## 7. 评价与总结

### 7.1 Prompt 改造

保留现有五维评分和 JSON schema，重写上下文：

- 分类名称和说明。
- 当前题的子场景标签和语域。
- 中文原句和沟通意图。
- 参考英文和关键表达。
- 用户实际转写。

系统提示必须明确：

- 参考英文只是指导，不是唯一答案。
- 先判断用户表达是否语义正确、语境合适，再纠正确实存在的问题。
- 接受自然的口语替代；无需修改时明确说明。
- `would/could`、时态、搭配和语域混淆要解释区别并提供对比例句。
- 只评价文本，不评价发音、口音、重音、语调、语速、停顿或音素。
- 只返回合法 JSON。

### 7.2 总结

确定性分数继续由每句最佳 attempt 平均得出。LLM 只负责优势、重复问题和 2 至 3 个重练建议，不得改分。Summary payload 的 recap sequence 继续使用本轮 1..10。

旧会话使用原 scene snapshot，新会话使用 category snapshot。`deterministic_summary` 和 `generate_summary` 应兼容两种上下文，不能依赖酒店 title 或 scene 专属字段。

## 8. 前端设计

### 8.1 学习者分类页

`/practice/speaking`：

- 标题改为“口语翻译”。
- 展示 10 个分类，不隐藏 preparing 分类。
- 每项显示分类名、简介、`已练 X / 题库 Y`、`新题剩余 N`、状态和行动按钮。
- preparing 分类禁用，显示“题库准备中”，不显示可开始按钮。
- service unavailable 时显示服务状态，但保留分类结构。
- 不显示掌握率、记忆等级或“已掌握”。

### 8.2 练习页

- Navbar 和 sticky action 继续复用。
- 题干显示分类名、子场景标签和语域，不显示固定角色扮演字段。
- 录音、动态错误、重录、下一句和评价面板沿用现状。
- 本句评价继续展示转写、五维分数、最小修改、最自然表达、替代说法、问题对比和播放。
- 音频播放停止/清理逻辑保持不变。

### 8.3 总结页

- 文案从“场景完成/场景均分”改为“本轮完成/本轮均分”。
- 主按钮“继续练本类 10 句”，使用当前 `category_key` 创建新会话。
- 次按钮“返回主题列表”。
- 旧版 completed session 若没有 category，继续可看总结，但“再练本类”改为返回列表。

### 8.4 管理页

在现有内容管理下新增“口语题库”子视图：

- 左/上分类选择器：10 类、待审核数、已发布数、20 道门槛状态。
- 题目列表：状态、中文题干、子场景、难度、更新时间、审核动作。
- 详情弹窗：可编辑全部字段，显示来源 job、模型和时间。
- 补题表单：可选 focus，固定 20 道，提交后显示 job 进度，失败可重试。
- 列表和详情沿用 admin 现有图标按钮、分页、toast 和样式，不新建第二套视觉体系。

## 9. 迁移与删除旧内容

顺序：

1. 启动时创建/补齐新列和索引。
2. 幂等插入 10 个分类行。
3. 将 `slug=hotel-check-in` 的旧分类设为 `enabled=False`。
4. 将其 prompts 标为 `status=legacy`；不迁移到任何新分类。
5. 删除代码中的酒店 seed 内容；全新环境不再创建酒店场景。
6. 旧 session 保留 snapshot 和 prompt FK，能继续读取和完成。

物理删除说明：

- 用户侧和新题库视角视为已删除。
- 若旧 prompt 仍被 attempt 引用，硬删除会破坏历史数据；因此保留不可见 legacy 行，只做逻辑删除。
- 如果某部署从未产生旧引用，可单独清理场景和 prompt；不作为启动必备步骤。

## 10. 安全、并发与可观测性

- 所有 speaking 响应继续 `Cache-Control: no-store`。
- 所有 attempt 继续 owner scope 和 client attempt idempotency。
- 不保存原始音频，不向客户端暴露 provider key 或上游错误细节。
- 会话开始、attempt、summary、playback 继续现有限流。
- 抽样和题目 reveal 只返回当前会话的 10 道题，不在分类列表暴露完整题库。
- AI 补题任务记录类别、focus、模型、时间、错误和 candidate count；错误脱敏。
- 发布、编辑、驳回和停用记录时间；同一 Admin key 不提供个人身份时，至少保留审计时间线和 job 来源。

## 11. 测试策略

后端：

- 分类 seed 恰好 10 个，无酒店新 seed。
- 少于 20 道 unavailable；20 道可开始；15 道仍不可开始。
- 10 题快照唯一、会话内稳定，编辑/停用/驳回不影响进行中会话。
- new > low_score > stale 优先级。
- latest session best score 低于 75 进入 low_score。
- 同 tag/难度下不会简单按 ID 批量取题。
- 分类进度和 new count 与抽样口径一致。
- AI job 必须生成 20 道 pending，不可直接 public；部分失败不落库。
- edit published -> pending；publish 后才可抽样；reject 原因必填。
- 旧酒店 session 和 attempt 可读取，旧内容不进入 categories。
- ElevenLabs-only、owner scoping、幂等、playback、summary、no-store 回归。
- 口语路径不写 MemoryState/UserProgress。

前端：

- 10 个分类和 preparing 状态。
- available 分类可开始；preparing 分类不可开始。
- 分类进度和新题数展示。
- 录音反馈、重录、下一句、总结继续练习同一分类。
- 管理员补题、轮询、逐题审核、驳回原因和列表状态。
- 360/390/768/1024/1440/1920 无横向溢出或桌面动作遮挡。
- speaking build flag 开/关都正确 tree-shake。

## 12. 发布与回滚

发布分两步：

1. 部署 backend + web + admin，10 个分类全部显示但 preparing。
2. 管理员按分类补题并审核到至少 20 道，分类逐个开放。

部署前备份生产数据库。部署后先验证：

- `/speaking/categories` 有 10 类且均 preparing。
- 管理与任务创建正常。
- 发布一组 20 题后分类可开始。
- 旧 completed/in-progress session 无 404。

回滚：

- 新表/新列保留，不做破坏性 down migration。
- 旧前端可通过 `/scenes` 和 `scene_id` 兼容路径启动 available 分类。
- 若新前端异常，回切旧 Web；backend 保留旧 API 兼容。
- 若题库内容异常，优先停用具体题目或分类，不回滚用户历史表。
