# 区分测验错题与正式学习复习 — 技术设计

## 1. 边界与权威数据

本任务不新增一套平行调度器，也不删除现有 MemoryState/MemoryEvent。拆分三个已有概念：

| 概念 | 权威来源 | 用户可见结果 |
| --- | --- | --- |
| 正式学习成员资格 | 同一用户、同一 typed item 的 `UserProgress` | 可进入 Review，计入巩固中/已掌握和复习节奏 |
| 记忆阶梯与到期日 | `MemoryState`，由统一 reducer 和到期 Review 结果维护 | 1/3/7/15/30 天节奏、失败归零、明天复习 |
| 测验错题 | `QuizRecord` 按 `(item_type, question_id)` 取最新一条结果 | 最新结果为错则待挑战，最新结果为对则已解决 |

`QuizRecord.quiz_type` 只通过现有 `_quiz_type_to_item_info` 解析 word/phrase，不能仅按数字 ID
合并单词和短语。`UserProgress` 允许存在历史重复行，因此成员资格使用 `EXISTS`，公开统计使用
去重计数，不能再 join 出重复项。

### 来源行为矩阵

| 来源/结果 | UserProgress | Review/已学统计 | 记忆阶梯 | 测验错题 |
| --- | --- | --- | --- | --- |
| Learn 中途失败检查点 | 不新建 | 不进入 | 可保留内部失败证据/状态，公开投影过滤 | 不进入 |
| Learn 单类型整课 progress 成功 | 建立该类型全部条目 | 建立复习计划 | 按本课首次结果从 step 0 开始 | 不进入 |
| Review 失败/通过 | 不新建成员资格 | 仅已有成员可发起 | 失败归零；到期通过晋级 | 不进入 |
| Quiz 未学内容答错 | 不新建 | 不进入 | 只允许内部状态，公开投影过滤 | 进入 |
| Quiz 已学内容答错 | 保持原成员资格 | 明天到期 | step 0、pending error | 进入 |
| 任意 Quiz 最新答对 | 不新建成员资格 | 不因此成为已学 | 不晋级、不推迟到期日 | 解决该 typed item |

Learn/Review 不写 QuizRecord，因此不会混入测验错题。早期 Quiz checkpoint 仍不是完成的
测验历史；只有正常 Quiz finalization 写 QuizRecord 后才影响错题列表。

## 2. 正式学习成员资格与公开投影

`public_memory()` 保持唯一公开读取入口，但 MemoryState 查询增加同用户、同类型
`UserProgress EXISTS` 条件。Review overview/queue/due、Profile、Quiz 的 memory 统计、成就掌握度和
管理员学习统计会自然使用同一范围。`unlearned = 公开课程条目 - 正式成员状态`，Quiz-only 状态不再
被当成已学。

Review 写入端也必须验证正式成员资格，防止旧客户端绕开发放队列，直接对任意公开条目调用
`/review/complete`。精确重放仍按原活动/回执校验；不新增 Review 成员资格。

不为本任务做生产数据删除或回填。既有 Quiz-only MemoryState/MemoryEvent 留作内部审计，公开读取
立即排除；既有正式 UserProgress + MemoryState 保持原阶梯和到期日。

## 3. 整课完成与旧 Quiz 状态归一

### 整课边界

- v2 `/learn/progress` 继续要求 issued activity 的全部 typed items 和完整首次证据；只有 progress
  activity claim 成功后才首次建立 UserProgress。
- active-policy 的无 envelope 兼容路径与 disabled 旧路径也必须验证 `content_id + learn_type` 对应
  当日公开课程的完整条目集合。部分集合、混合类型、未知 ID 不能建立正式学习结果。
- report 仍独立确认，但只能在对应类型的完整 progress 已保存后创建 LearnSession。两种学习类型各自
  完成各自 progress/report，不互相阻塞复习计划的建立。
- 中途负向 checkpoint 可以保存 immutable MemoryEvent，但不创建 UserProgress/LearnSession，也不能让
  公开 Review 看见部分课程。

### 首次正式完成时 rebase

Quiz 或中途 Learn 可能已留下非正式 MemoryState。首次正式 Learn progress 不能把这些旧状态当作
已经到期的正式学习，也不能被旧 Quiz 的正答提前晋级。

仅在新 progress activity claim 成功、且该 typed item 之前没有 UserProgress 时：

1. 以本次 Learn receipt 的接受日为 `acquired_on`，设置 step 0、次日到期。
2. 本课明确失败则 `pending_error=True` 并记录失败日；本课干净通过则清除非正式 pending/correction
   状态；旧客户端 unknown evidence 不伪造干净通过，保留必要的待验证/失败标记。
3. 清除旧 checked/passed/promotion 当日事实，递增已存在状态的 version；保留 MemoryEvent、迁移审计
   和原始历史，不改写 receipt 的 `accepted` 快照。
4. 将 rebase 后的最新 projection 写入 decision.current，再用它建立 UserProgress 兼容投影。

完全相同旧 progress receipt 的重放不得再次 rebase 或覆盖更新后的状态。已有正式成员的再次学习
不走首次获取逻辑。“缺失 UserProgress 修复”属于独立的 receipt-repair 任务，不纳入本次发布提交。

## 4. Quiz 错题生成与消除

将 `_latest_wrong_pairs` 统一为 QuizRecord 的 typed-item 最新结果投影，active/frozen/disabled 都使用
同一错题定义：

1. 按 `answered_at DESC, id DESC` 扫描当前用户记录，解析出公开 word/phrase。
2. 每个 `(item_type, question_id)` 只取第一条，即最新结果；错则保留一个可用原题型，对则跳过。
3. `/quiz/stats.wrong_count` 和 `mode=wrong_review` 都调用该 helper，数量与生成集合一致。
4. wrong_review 仍受请求题型、公开可见性和 20 道上限约束；某题型不再可构建时可尝试该 typed item
   的其他已请求题型，但不能改从 MemoryState pending 队列抽题。

任意 Quiz 模式写入的更新 correct 记录会消除同 typed item 的旧错题，即使之前错题属于另一种题型。
QuizRecord 永久保留，解决是最新结果投影，不是删除历史。

## 5. 只有 Review 晋级

统一 reducer 继续拥有状态计算，但应用层在写 MemoryEvent 前区分来源：

- `source=review` 且满足已有 due/version/day 规则的干净通过，才允许 promotion/maintained 和
  checked/passed 事实。
- Learn/Quiz 的通过只记 acquisition（首次内部状态）或 early/corrective practice；不得推进阶梯、
  推迟 due_on，也不得把到期 Review 标记为已检查。
- 所有来源的明确新失败仍统一 step 0、次日到期、pending error。已正式学习内容的 Quiz 失败因此会
  同时影响 Review 和 Quiz 错题；未学内容的失败被公开成员资格过滤。

这不改变首次作答、不可变 receipt、精确重放和同日失败优先规则。

## 6. 学习有效期

使用 Asia/Shanghai 业务日期与 `DailyContent.date` 比较。新 Learn session 只允许当天课程；公开库的
09:00 release gate 保持不变。

- 新 session：过期课程拒绝签发，即使客户端仍持有旧草稿。
- 已有 Learn activity 的 checkpoint/progress：只有该 activity 的 `progress` receipt 已存在，才允许
  过期后的精确重放/缺失投影修复；未完成活动跨日后不能产生新成果。
- report：v2 可在对应 progress 已接受后独立补存；无 envelope 的历史课程没有可证明的接受回执，
  过期后不能新建成效。
- `/memory/checkpoint` 与 session/progress/report 共用同一服务端守卫，避免只堵一个入口。
- 已接受成果的 Review 不受课程学习有效期影响；Quiz 仍从完整公开题库抽题。

守卫必须在任何新 outcome/claim/history 写入前执行，异常由现有事务装饰器回滚。

## 7. 今日打卡契约

增加一个小型共享学习进度 helper，供 `/daily/today` 和 `/learn/report` 使用：

- 对当前 content 分别取得 phrase/word IDs；非空类型都是必需类型。
- 每类用 distinct UserProgress 计数，`已完成数 >= 该类型总数` 才算该类完成。
- 至少有一个可学类型，且所有必需类型完成，`daily_completed=True`。

`LearnReportResponse` 增加顶层 `daily_completed: bool`，首次保存和精确重放都返回当前权威值。
`achievement_feedback.daily_completed` 继续表示“本次活动是否首次增加活跃日”，不拿它替代课程完成
口径，避免破坏既有成就逻辑。

Web 的 SavedLearningResult 持久化可选 `dailyCompleted`，由 report 响应显式布尔值写入。完成页：

- 两次保存未完成：保持“学习完成！”、不显示连续打卡/成就。
- 两次保存完成且 `dailyCompleted !== true`：显示“学习完成！”，可显示真实成就，但不显示
  “今日打卡完成”和连续打卡。
- 仅显式 `true` 才显示“今日打卡完成”和连续打卡。旧服务端缺字段时采取保守的未完成展示。

首页继续用相同全部类型口径；单类型课程在该类完成后正常完成。

## 8. 前端文案与兼容性

- Quiz hub、QuizPlay 标题和结果区统一为“测验错题”，卡片只展示 `wrong_count`，不再拼接
  MemoryState 的 pending/legacy 分类。
- Review 保持现有精简两状态与五档汇总，不新增逐条记忆计划。
- 保留活动草稿、result ack、精确重放、完成音效门槛和成就展示；新增字段缺失时不把保存成功升级为
  今日打卡完成。
- 不修改题库范围、题型计分、课程发布、语音 provider 或生产数据。

## 9. 验证与回滚

后端以 disposable SQLite 覆盖成员资格、来源矩阵、整课/过期、rebase、跨题型错题解决、Review-only
晋级和 daily_completed；现有 PostgreSQL 锁/回滚契约不变，本任务不声称新增 PG 并发验证。

前端用 mocked API 验证单类型/双类型完成页、旧响应、Quiz 文案与 Review 不回归，再跑 lint/build 和
相关 Playwright。现有 `learn.py` 回执修复和其他脏工作区改动必须保留，提交时按文件/hunk 隔离。

实现回滚只回退本任务代码，不删除新历史或恢复旧独立调度。若上线后出现读取偏差，可先保留服务端
新写入并回滚 Web 文案；涉及状态写入的问题应冻结新写入并按既有 memory 兼容流程处理，不恢复
生产备份覆盖新答题。
