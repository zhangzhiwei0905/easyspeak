# 精简完成页与记忆状态展示设计

## 完成页数据流

保留 `LearnSession` 当前 `pendingSave` 和双确认保存流程。报告页使用现有完成图标和单一标题：
未保存时为“学习完成！”，`saved=true` 后为“今日打卡完成”。用时来自持久化 report；
streak 只读取保存后合并的 `achievementFeedback.active_streak_days`。

`AchievementCelebration` 保持现有 ceremony 视觉、动画和类名，增加两个向后兼容的展示开关：
`showCheckin=true` 与 `awardsOnly=false`。LearnSession 传入 `showCheckin={false}` 和
`awardsOnly={true}`，使成就组件只负责真实奖项，不再重复打卡卡段或在无新奖项时增加通用文案。
Review/QuizResult 的默认行为不变。删除圆环、CountUp 和对应 animation state，不删除 report
统计中的 first_pass 数据，避免改变后端学习历史。

## 复习总览与间隔汇总

后端增加只读响应模型 `ReviewScheduleCount(interval_days, count)`，并在
`ReviewOverviewResponse.review_schedule` 返回列表。active/frozen 时直接对同一个 `public_memory`
projection 的 `item.data["interval_days"]` 按 canonical `INTERVALS` 聚合；disabled 返回空列表。
该字段只描述当前阶梯间隔，不重新计算 due_on、阶段或公开范围，也不改变 `/review/queue`。

前端 `ReviewOverview.review_schedule` 为可选字段，兼容旧 API。Review 总览只渲染两个 mem-row：
active 使用 `memory.consolidating/mastered`；disabled 将旧 forgetting+consolidating 合并为巩固中，
保留 mastered。间隔区域仅在字段存在且非空时出现，五项使用响应式等宽网格，不渲染逐条内容。

删除总览中的 MemoryQueue 实例，`startReview` 固定请求 due，不再接受筛选或 item_keys。
`MemoryBadges` 缩成单个 phase 标签；组件和后台队列 API 暂时保留，避免无关兼容性删除。

## 错误与兼容边界

- 保存失败：保持“学习完成！”及重试错误，无打卡/streak/成就。
- 无新成就但打卡成功：显示完成标题和 streak，不渲染通用成就卡。
- 旧 API 无 review_schedule：只显示两个状态，不显示空壳节奏区。
- disabled：沿用旧汇总但合并为两类；active/frozen 不读取 legacy memory_summary。
- 队列移除只影响总览展示，服务端选择、首次答案、回执和刷新后的 current state 规则不变。

## 回滚

改动集中在一个后端响应字段及少量 React/CSS。回滚可恢复原有报告与 MemoryQueue 渲染；
新增响应字段向后兼容，无数据库迁移、生产数据写入或运维步骤。
