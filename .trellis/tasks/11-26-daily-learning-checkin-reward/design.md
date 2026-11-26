# 每日学习签到奖励设计

## 边界与数据流

奖励由 `POST /learn/report` 的最终报告触发，而不是客户端按钮或草稿：

1. 路由在用户行锁和现有 `AchievementEvent` 事务中保存报告。
2. 路由在事务开始时只取一次 `local_date = visible_before(now)`，并把它传给 `today_learning_completed(db, openid, local_date)`；该函数读取这一业务日的公开课程，基于 `course_learning_progress` 的真实 `UserProgress` 判断每个有内容的类型是否全部完成，避免跨 09:00 时重复取日产生竞态。
3. 只有为真时调用 `grant_learning_checkin`；它先 `ensure_quota(commit=False)`，再锁定额度行，按昨日签到记录推导本轮天数。
4. 新增 `LearningCheckIn`、额度余额/累计赠送和 `QuotaTransaction(kind="check_in")`，全部随报告事务一次性提交。

`GET /api/v1/checkin/me` 只读，供首页/我的页展示；完成页的回执来自报告响应的 `check_in`。

## 幂等与并发

- `LearningCheckIn` 的唯一约束 `(openid, local_date)` 是最终权威。
- 调用者先查同日记录，命中则返回既有余额且不再加钱。
- 并发插入使用 `begin_nested()`；唯一键失败时回滚保存点并返回，不污染外层报告事务。
- 奖励与额度更新在同一事务；任何后续失败由路由统一回滚。

## 时间与轮次

- 业务日期复用 `visible_before()`：上海 09:00 前仍是前一天，和课程开放逻辑一致；同一次报告只计算一次，完成判断、发放和回执共用该值。
- `streak_day` 按相邻日期计算：昨天有签到则 `previously.streak_day % 7 + 1`，否则 1。
- 展示层把 `streak_day` 归一到 1–7，`next_reward_seconds` 指向下一档；累计连续天数不单独存储，避免与现有“连续学习”混淆。

## 兼容与回滚

- 新表由启动时的 `Base.metadata.create_all` 幂等创建，不需要破坏性迁移。
- `LearnReportResponse.check_in` 为可空新增字段；旧客户端忽略即可。
- `ensure_quota(commit=False)` 只增加可选参数，既有调用保持原行为。
- 回滚代码即可停止发新奖励；已发放的签到、额度和流水保留，不自动扣回，避免破坏用户已消费的对话时长。

## 前端

- `Profile` 读取 `/checkin/me`，展示 7 格阶梯；今天描边、已完成薄荷色，漏签说明放在页脚。
- `Home` 在课程卡之前显示一条紧凑的「本周打卡」：周一至周日 7 段横向进度条，完成日薄荷色带对勾、今天紫色描边/圆点、漏打为中性短横、未来淡化，下方对齐星期标签；旁边保留本周已领分钟数、今日待领或已到账。日历周与 7 天奖励轮次分开标注。业务日以 `/checkin/me.today` 为准；09:00 前后的业务日与日历日不一致时，进度条仍按业务日保留，并用自己的「今天」段落标注，不能改按首页日期格。历史日期不显示。
- `LearnSession` 在 `saved && dailyCompleted && checkIn.checked_in` 时显示奖励回执；`Home` 今日完成态继续展示到账和下一档。
- 全部复用现有 token、图标族和完成动画，不引入新的卡片层级或手动签到入口。
