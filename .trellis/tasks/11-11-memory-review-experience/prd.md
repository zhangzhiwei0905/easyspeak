# 统一复习体验、掌握统计与集成验收

## Goal and gate

用一套状态和任务口径展示记忆与复习，让 Profile/Review/错题入口不再互相矛盾。完整规划已获本地实施与验证批准；2026-11-11 核心与活动适配器均通过独立复审，本子任务已启动（in_progress）。未授权 Git 提交、归档、生产操作、激活或部署。

## Ownership and dependencies

- 依赖 state/migration 与 activity-integration 两子任务完成并通过检查，按序实施，同工作树无并行 writer。
- 负责父 R7、R10，以及 AC1–AC9 的集成验证；父任务保有整体需求和最终验收，不因本子任务完成就自动发布。
- 公共后端 projection、Profile/Review/错题筛选、所有掌握统计消费者及跨页体验是本任务边界；不再写一套 reducer。

## Evidence

- `backend/app/routers/review.py:350`：旧按 1/3 天窗口分分类，有 mastery=3、+5 天漏项。
- `backend/app/routers/review.py:735`：Profile 直接计 mastery>=4 旧进度行；`backend/app/utils/achievements.py:51` 则计 distinct。需统一有效公开 typed item。
- `backend/app/routers/review.py:630`：当前队列分页上限不是总量；概览不能拿返回页长度代替剩余数。
- `.trellis/spec/frontend/learning-feedback.md`、`.trellis/spec/frontend/web-experience.md`：保留现有键盘、释义、音频、草稿、响应式和成就规则。

## Acceptance

| ID | Requirement and assertion |
| --- | --- |
| E1 | 每个公开有效且已有记忆状态的条目恰属巩固/掌握之一；未学习指可见课程范围内未纳入记忆计划，不代表词典全量或正式课程完成 |
| E2 | Profile、复习记忆面板、掌握类成就资格、相关 admin/summary 共用 projection；同范围同一数字，无 legacy mastery/日期窗口旁路 |
| E3 | 到期/逾期/最近答错是独立标签；掌握过期仍显示掌握+待复习，只有实际新错误降级 |
| E4 | 错题入口按词条去重，保留题型历史和 legacy 待核验标签；同日可选订正与到期正式检查文案不同 |
| E5 | 任一来源有效到期检查计为今天该词已检查；已检查/通过/待巩固分别展示，失败不伪装通过，题数不膨胀词条数 |
| E6 | 队列概览为全量 unique 总数而非当前页；loading/empty/error/retry/zero、大数、滚动筛选与选中态正确 |
| E7 | 桌面/共享移动端、明暗主题、reduced-motion 均保留释义、Enter 保护、答案 SFX→TTS→Continue、完成声和保存后成就详情 |
| E8 | 父 AC1–AC9 矩阵、迁移核对与真实隔离 PostgreSQL 并发日志齐全，已获永久成就不撤销，不伪造课程完成 |

## Out of scope

新增游戏化体系、音效生成、原生同步、词典产品重做、生产迁移/部署。最终批准实施不自动等于发布或归档授权。
