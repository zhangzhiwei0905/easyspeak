# 区分测验错题与正式学习复习 — 验证记录

日期：2026-11-12

## 结论

R1–R11 与 AC1–AC9 已完成代码审查、自动化验证和线上发布。正式 Review 只包含具有 typed
`UserProgress` 的公开内容；测验错题只按最新 QuizRecord 判断；整课完成、学习有效期、
Review-only 晋级和双类型今日打卡均由服务端执行。线上版本为 `0.14.0`，发布编号
`20261112-161229`，未迁移或回填生产数据，也未调用外部 provider。

## 执行结果

| 检查 | 结果 |
| --- | --- |
| `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v` | 最终代码运行 450 项，`OK (skipped=34)`，59.476s |
| `test_memory_activity.py` | 25 passed |
| `test_memory_projection.py` | 11 passed |
| `test_review_quiz.py` | 16 passed |
| `test_achievement_feedback.py` | 30 passed |
| `test_publication_quality.py` | 30 passed |
| `test_cross_endpoint_regression_smoke.py` | 7 passed |
| 相关 Playwright 聚焦回归 | 136 passed |
| `EASYSPEAK_SCREENSHOT_DIR=/tmp/easyspeak-separate-review-screenshots npm --prefix web test` | **499 passed**，12.9m |
| `npm --prefix web run lint` | passed |
| `npm --prefix web run build` | passed |
| `git diff --check` | passed |

后端使用隔离的临时 SQLite 数据库。34 个跳过项均为未提供独立 PostgreSQL URL 的
PostgreSQL 专项测试，不是功能失败；本次没有新增 PostgreSQL 锁/并发或生产数据验证。
浏览器使用 mock API 和临时截图目录，未向线上 API 发写请求。lint/build 与聚焦测试先于
最终的 schema 类型收紧完成；该后端改动已由最终 450 项全量后端回归覆盖，Web 源码之后
未再变化。

## 需求追踪

| 要求 | 实现与证据 |
| --- | --- |
| R1 正式成员资格 | `public_memory` 增加同用户 typed UserProgress `EXISTS`；公开复习、Profile、成就和管理员投影共享过滤，重复行不放大数量。 |
| R2 整课正式完成 | v2 要完整 issued set；无 envelope/disabled 路径验证当前类型全集，首次部分/混合/未知提交 422 且零写入；完整 progress 才建立 UserProgress。 |
| R3 学习有效期 | session、checkpoint、progress、report 共用上海日期边界；未接受草稿跨日拒绝，已接受 v2 progress 可精确重放和补存 report。 |
| R4 完整公开题库 | Quiz 抽题范围未加正式成员限制；发布与公开范围全套回归通过。 |
| R5 独立测验错题 | 按 `(item_type, question_id)` 取最新 QuizRecord，跨题型解决；Learn/Review pending 不再进入错题计数或生成。 |
| R6 Review-only 晋级 | Learn/Quiz 正答转为 early/correction practice，不晋级或推迟；明确失败仍归零，到期 Review 正答才晋级。 |
| R7 精简页面与文案 | Quiz hub/Play/Result 统一“测验错题”，只显示错题数；Review 保持两状态与五档汇总，无逐条计划。 |
| R8 历史兼容 | 未删除/回填历史；既有 receipt、MemoryEvent、QuizRecord、UserProgress 和永久成就保留，Quiz-only 历史仅从公开投影排除。 |
| R9 写入边界 | 首次答案、精确重放、缺失投影修复、冻结/禁用、成就回滚和跨日测试通过。 |
| R10 今日打卡 | 共享 distinct 课程进度 helper；report 返回权威 `daily_completed`，Web 持久化且仅显式 true 展示打卡和连续天数。 |
| R11 旧客户端边界 | 无 envelope/disabled 同样拒绝部分/过期成果；Learn 类型仅允许 phrase/word；Review 写入验证正式成员。 |

## 验收标准

- [x] **AC1 部分退出不建计划**：`test_legacy_partial_lesson_and_dual_type_daily_completion`、
  部分/无效首批回滚测试和完整 issued-set 测试覆盖 6/10 类场景；完整课程后才建立全部结果。
- [x] **AC2 过期与重试**：`test_expired_unfinished_learn_activity_cannot_write_or_checkpoint`、
  `test_expired_accepted_learn_activity_replays_without_rebase_or_duplicate_report` 覆盖跨日拒绝、
  已接受回放不 rebase、不重复报告或覆盖状态。
- [x] **AC3 未学 Quiz 独立**：
  `test_quiz_only_wrong_is_not_review_and_correct_does_not_promote` 验证未学可测验、错题可见、
  Review/UserProgress 不可见且直接 Review 为 422。
- [x] **AC4 来源错误隔离**：wrongbook 测试验证 MemoryState pending 不再混入；跨来源测试验证
  已学 Quiz 失败归零/次日并进入错题，Learn/Review 不写 QuizRecord。
- [x] **AC5 错题解决不等于晋级**：跨题型最新正答消除错题，状态阶梯和原到期日不变；
  `test_actual_three_adapters_failure_correction_due_pass_and_midnight_receipt_replay` 验证到期 Review 晋级。
- [x] **AC6 旧数据与重放兼容**：保留历史表与永久成就，Quiz-only 公开过滤、重复 UserProgress
  去重、同数字 word/phrase ID 隔离及精确重放测试通过。
- [x] **AC7 全量质量门**：后端 450 项 OK、Web 499 项通过、lint/build/diff-check 通过；限制见上。
- [x] **AC8 单类型与双类型打卡**：后端验证只完成短语时 `daily_completed=false` 且仅短语入 Review，
  两类完成后为 true；浏览器验证显式 true/false/缺字段及刷新恢复。
- [x] **AC9 兼容路径与调度来源**：无 envelope 部分/无效输入 422 零写入，过期新成果拒绝；
  Quiz/Learn 不晋级、Quiz 失败归零、到期 Review 晋级由后端来源矩阵覆盖。

## 最终质量审查

- 数据流：UserProgress 正式成员 → public_memory → Review/Profile/成就；QuizRecord 最新结果 →
  Quiz wrong_count/wrong_review；course_learning_progress → report/daily → SavedLearningResult → UI。
- 写流：Web 固定活动与首次答案 → 服务端有效期/完整集/公开性/成员校验 → 统一 Memory reducer →
  receipt/兼容投影/历史/成就同事务提交。
- 无数据库 migration、生产回填、调试日志、测试跳过或类型安全绕过新增。
- 工作区另有 receipt-repair 和上一版发布证据改动，均保留且不在本验证中声称归属本任务。
- 提交已按文件/hunk 隔离上述既有改动；功能、发布准备和发布审计修复分别为
  `515315f`、`bfc9faf`、`0e6785c`。

## 线上发布验证

- 发布时间：2026-11-12 16:20:34（Asia/Shanghai）；最终 release phase 为 `live`。
- 公网与服务器 `/api/v1/health` 均返回 `0.14.0`，OpenAPI 同步包含
  `LearnReportResponse.daily_completed`，API 启动日志正常。
- 发布包严格包含 10 个声明的后端文件，从已提交 Git staging source 构建，未混入
  receipt-repair 工作区改动；发布工具回归 **80 passed**。
- 隔离生产冒烟通过正式成员、最新测验错题、Review-only 晋级和每日完成 schema 检查，
  使用 network-disabled SQLite，未访问生产数据库。
- 数据库备份 288837 bytes、权限 0600，SHA256
  `e90f718597a09ca337a19089b6e711af420b4d5dda79762b3439c6f3b869a55a`，
  `pg_restore --list` 通过；无 migration 或 restore。
- **95/95** 公网静态资源哈希匹配发布清单，**37/37** 旧哈希/workbox 资源保留。
- 已发布前端 **51 项适用浏览器检查通过**；4 项开发专用 `/src/*.ts` 动态导入检查不适用于
  生产 bundle，已由本地 499 项套件覆盖。业务 API 全部 mock，未提交生产写请求。
- 完整发布路径、哈希、时间戳与回滚命令见
  `docs/deployments/2026-11-12-learning-review-separation.md`。
