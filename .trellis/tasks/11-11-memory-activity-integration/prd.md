# 三类活动的统一证据与错题闭环

## Goal and gate

让学习、测验、复习提供一致的“首次独立通过/未通过”证据，调用同一记忆服务，跨活动完成同一个到期检查并关闭待巩固状态。完整规划已获本地实施与验证批准；本子任务仍待核心独立检查通过后才启动，未获 Git 提交、生产访问/迁移或发布授权。

## Ownership and dependency

- 依赖 `.trellis/tasks/11-11-memory-state-migration/` 完成并通过独立检查；先冻结状态/回执/评测上下文合同。
- 父需求 R1、R3、R6、R8、R11、R12，验收 AC3、AC4、AC5、AC8、AC9。
- 可修改三类活动提交、API/schema/types、草稿保存和必要的二选一自评；公共统计与完整复习页面改造交由 experience 子任务。
- 与父 design 一致，不新增调度公式，不改变题目正确答案或把 Quiz 当成正式课程完成。

## Evidence

- `web/src/pages/LearnSession.tsx:220`、`web/src/pages/LearnSession.tsx:479`：已追踪阶段首次错/重试，保存时却只取最终掌握。
- `web/src/lib/learningPersistence.ts:7`、`web/src/lib/learningPersistence.ts:145`：已有 attempt 与 progress/report 分别确认机制，必须版本化而非丢弃。
- `backend/app/routers/quiz.py:956`、`backend/app/routers/quiz.py:1267`：旧活跃错题按题型独立且只写 QuizRecord。
- `web/src/pages/Review.tsx:38`、`backend/app/routers/review.py:669`：旧百分比掌握写入需替换。
- `backend/tests/test_publication_quality.py:471`：旧“Quiz 永不改排期”合同要明确升级，保留权限/可见性保护。

## Acceptance

| ID | Requirement and observable assertion |
| --- | --- |
| A1 | 学习某前阶段先错后订正，即使最终拼写/自评成功，仍是本词未通过；首次必要检查全对才通过，自评只“记住了/还没记住” |
| A2 | 多道 Quiz 题指向同一 typed item 时只汇总一个记忆结果；任一首错/跳过/揭答案提示即未通过，逐题得分与原答案展示保留 |
| A3 | Review 不再用准确率算 mastery；全部必要题独立通过才通过，1..3 道题不产生多次升级 |
| A4 | 测验错→学习同日订正仍有 pending→下一到期日全新活动独立通过清除；旧活动拖到次日提交不算独立检查 |
| A5 | 一词多题型只占一个活跃待巩固条目，题型/错误上下文历史不丢；任一来源到期检查都算当天该词已检查 |
| A6 | 稳定 ID、上下文、不可变载荷和分别的保存确认在重试/刷新后仍存在；网络/数据库错误不显示成功、不重复记历史或播放完成声 |
| A7 | 首个决定性错误可先保存；未完成正结果不升级，后续完成引用已接受失败回执，退出/离线 pending 不伪装已同步 |
| A8 | 旧草稿/缓存可保存原历史，缺首次证据不升级/不顺延；所有启用后的写入口用同一调度器，已知失败可回退 |
| A9 | 服务器校验所有者、typed item、公开范围和实际必要题集合；不能删掉一题换通过，不在 Quiz 接触时伪造 LearnSession/学习日 |
| A10 | 保持释义、Enter、SFX→TTS→Continue、保存后完成声和永久成就；每次保存附带历史/状态/回执/成就同事务 |

## Out of scope

题型全面重做、同文本词条合并、替换音频服务、原生同步、生产数据迁移/付费服务/提交部署。不宣称客户端自评能够防作弊。
