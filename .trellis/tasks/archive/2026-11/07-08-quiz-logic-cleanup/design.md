# Design

## R1 — 听发音题型：撤销，不改

最初计划把 `phrase_listening_choice` 加入 `DEFAULT_QUESTION_TYPES`（判断为接线遗漏）。改完后跑全量测试，发现 `tests/test_review_quiz.py::test_default_quiz_types_exclude_listening_and_keep_eight_core_types` 明确断言默认题型必须排除这个类型；同时 `review.py` 的 `PHRASE_REVIEW_QUESTION_TYPES` 也独立地把它排除在"核心题型"之外。两处一致的排除 + 一个专门命名的测试，说明这是有意为之的产品/工程决定，不是遗漏。已把 `DEFAULT_QUESTION_TYPES` 的改动撤销，恢复原状，测试重新全绿。此项从本任务范围移除，不再改动 `quiz-type.js`、`quiz.js` 或任何相关文件。

## R2 — 错题重练并入复习调度

- 现状：
  - `quiz.py` 的 `_latest_wrong_pairs(user, db)` 扫描该用户全部 `QuizRecord`，对每个 (question_id, quiz_type) 组合取最新一条记录，返回其中"最新一次是答错"的 (question_id, quiz_type) 列表。`mode == "wrong_review"` 分支直接把这个列表当候选池出题，不看 `UserProgress.next_review`。
  - `review.py` 的到期判断统一用 `_today_review_cutoff(now)`：当前上海时区自然日的日终时刻，`UserProgress.next_review <= cutoff` 即视为"到期"（`/review/overview` 里 `due_progress_rows` 的查询即此逻辑）。这个"当天到期即算数"的口径是复习页面故意做的（避免同一天内因为分钟级时间差导致到期状态抖动），错题重练也应该用同一个口径，否则会出现"复习页说到期、错题重练说没到期"的新错位。
- 改法：
  1. 在 `quiz.py` 里新增一个"当前到期的 (item_type, item_id) 集合"查询：按 `_quiz_type_to_item_info` 把 `_latest_wrong_pairs` 返回的 (question_id, quiz_type) 换算成 (item_type, item_id)，再查 `UserProgress`（`openid` + `phrase_id`/`word_id` + `next_review <= 当天日终`）取交集。
  2. `_today_review_cutoff` 目前是 `review.py` 的私有函数，语义上属于"间隔复习到期规则"而不是 review 路由专属逻辑；本次改动把它（连同 `_today_review_range`）挪到 `app/utils/spaced_repetition.py`，`review.py` 和 `quiz.py` 都从这个公共位置导入，避免两个路由各自维护一份"什么算到期"的定义再次分叉。
  3. `mode == "wrong_review"` 分支改为：先算"最新答错"集合，再用上面的到期集合做交集过滤，交集为空即返回空列表（前端已有"暂无待复习内容"的提示分支，不需要新增文案）。
- 验证点：单元测试覆盖——一道题答错后应立即出现在错题重练（因为 `_update_review_for_wrong_answer` 会把 `next_review` 设为当前时间，必然 `<= 当天日终`）；答错题被复习流程重新计算出更靠后的 `next_review`（超出当天）后，同一道题不应再出现在错题重练候选里。

## R3 — 移除"连续答对题目数"统计

- 现状：`quiz.py` 的 `get_quiz_stats` 里 `current_streak`/`max_streak` 通过遍历该用户全部 `QuizRecord` 计算；`schemas/quiz.py` 的 `QuizStats` 里有对应字段；前端 `quiz.js` 的 `_loadStats`/`buildDisplayStats` 透传这两个字段，`quiz.wxml` 的统计面板里有两处展示（`current_streak`、`max_streak`）。
- 改法：后端删掉这两个字段的计算逻辑和 schema 字段；前端删掉 `quiz.js` 里对应的 `setData` 字段和 `quiz.wxml` 里对应的展示行（含它们各自的 label，不留空行）。
- 确认无遗漏：项目内搜索 `current_streak`/`max_streak`/`currentStreak`/`maxStreak` 未见其他消费方（仅测验统计面板）。

## Compatibility / Rollout

- 三项改动都是纯服务端计算逻辑 + 对应前端展示的调整，不涉及数据库 schema 变更、不涉及历史数据迁移。
- `QuizStats` 响应体字段减少（去掉 `current_streak`/`max_streak`）是一个后端契约变更；由于前后端在同一个仓库内一起发布（无独立版本化的第三方消费者），不需要做兼容期过渡。
