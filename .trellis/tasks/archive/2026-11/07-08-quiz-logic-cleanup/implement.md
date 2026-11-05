# Implementation Checklist

## R3 — done
1. [x] `backend/app/schemas/quiz.py`：`QuizStats` 删除 `current_streak`、`max_streak` 字段。
2. [x] `backend/app/routers/quiz.py` `get_quiz_stats`：删除 `current_streak`/`max_streak` 的计算代码块，`QuizStats(...)` 构造里去掉这两个入参。
3. [x] `miniprogram/pages/quiz/quiz.js`：`data.stats` 初始值、`_loadStats` 里的 `setData` 去掉 `current_streak`/`max_streak`。
4. [x] `miniprogram/pages/quiz/quiz.wxml`：删除统计面板里展示这两项的行（含各自 label）。
5. [x] `quiz.wxss`：`.quiz-stats-panel__item` 从 4 项等分（25%）改为 2 项等分（50%），避免面板留白。

## R1 — 撤销，不实施
6. ~~`DEFAULT_QUESTION_TYPES` 加入 `phrase_listening_choice`~~ — 已改后又撤销。测试 `test_default_quiz_types_exclude_listening_and_keep_eight_core_types` 证明这是既有设计决定，用户确认保留现状。不再改动 `quiz-type.js`/`quiz.js`。

## R2 — done
9. [x] `backend/app/utils/spaced_repetition.py`：新增 `today_review_range(now)`/`today_review_cutoff(now)`（从 `review.py` 迁移的公共版本，上海时区自然日日终）。
10. [x] `backend/app/routers/review.py`：改为从 `spaced_repetition` 导入，删除本地私有实现 `_today_review_range`/`_today_review_cutoff`，两处调用点同步替换。
11. [x] `backend/app/routers/quiz.py`：
    - 新增 `_due_item_keys(openid, db, now)`：查询该用户 `UserProgress` 中 `next_review <= today_review_cutoff(now)` 的 `(item_type, item_id)` 集合。
    - 新增 `_due_wrong_pairs(user, db, now)`：`_latest_wrong_pairs` 结果与上面的到期集合取交集。
    - `mode == "wrong_review"` 分支改用 `_due_wrong_pairs` 出题。
    - `get_quiz_stats` 的 `wrong_count` 同步改用 `_due_wrong_pairs`，与错题重练候选口径一致；顺手删掉了因此变成死代码的 `latest_by_pair` 局部变量。

## 收尾
12. [x] 跑 `python -m pytest backend/tests/` 全量 57 个用例，全部通过（含发现并撤销 R1 的那次红灯）。
13. [ ] 手动验证（待用户在 WeChat DevTools 里过一遍）：答错一题后错题重练能立刻抽到；在复习页面把该题复习掉、`next_review` 推后之后，错题重练不再抽到同一题；测验统计面板不再显示"当前连胜/最高连胜"，布局无留白。

## Rollback
- R2、R3 相互独立，出问题可以分别回退对应的改动；R1 未做任何改动，无需回滚。
