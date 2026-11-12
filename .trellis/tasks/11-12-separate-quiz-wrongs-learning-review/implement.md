# 区分测验错题与正式学习复习 — 实施计划

## 当前门槛

需求和来源行为已确认。开始代码修改前需完成 PRD convergence、上下文清单、任务校验和用户最终
规划评审；`task.py start` 后才进入实现。保留工作区已有的回执修复与上一版本发布证据，不回退、
不混交。当前计划不包含生产部署、生产数据修改或归档，后续需单独授权。

## 1. 后端成员资格与来源规则

- [x] 为 public_memory 增加 UserProgress typed-item EXISTS 过滤和 distinct 统计；保留公开可见性。
- [x] 增加可复用的正式成员/课程进度查询，避免 Review、daily、learn 各自解释完成条件。
- [x] Review 所有 active-policy 写入验证已有正式成员，Quiz 生成范围保持不变。
- [x] 统一 Learn/Quiz 通过不晋级，Review 到期通过才晋级；所有明确失败仍归零。
- [x] 用 QuizRecord 最新 typed-item 结果重写 wrong_count/wrong_review，覆盖跨题型解决和公开过滤。
- [x] Quiz 页面计数不再使用 pending_items；清理无用引用，不删除历史状态或事件。

### 本段测试

- Quiz-only 正/错状态不出现在 Review、Profile、成就或管理员公开统计。
- Learn/Review 失败不进测验错题；Quiz 未学答错只进错题；已学 Quiz 答错归零。
- 不同 Quiz 题型的最新正答消除旧错题，但不晋级；到期 Review 才晋级。
- 同一数字 word/phrase ID 不合并，隐藏/未来内容不泄漏。

## 2. 整课、首次正式获取与有效期

- [x] 在 learn session/progress/report 和 memory checkpoint 加入统一上海日期有效期守卫。
- [x] v2 保持完整 issued set；无 envelope/disabled 兼容路径也验证完整课程类型集合，拒绝部分完成。
- [x] 首次新 progress claim 对非正式旧状态 rebase 为本次 Learn 的 step0/次日结果；保留 accepted 快照。
- [x] 旧 receipt 重放不重复 rebase、学习记录、成就或调度；既有投影修复保持独立任务。
- [x] report 仅在对应 progress 已保存后创建 LearnSession；已接受成果可精确补存/重试。
- [x] 保留当前 `learn.py` 未提交的 receipt-repair hunk，在其基础上修改并逐段审查 diff。

### 本段测试

- 10 项完成 6 项退出无 UserProgress/公开复习计划；整课完成后全部建立。
- 先 Quiz 后 Learn、先 Learn checkpoint 后整课、已有正式成员再练习三种获取路径。
- 过期新 session、旧草稿 checkpoint、首次 progress 全部拒绝；已接受 progress 的精确重放允许。
- 无 envelope 部分集合不能绕过整课规则；冻结/禁用和旧客户端兼容符合现有约定。

## 3. 今日打卡与 Web 文案

- [x] `/daily/today` 和 Learn report 共用全部必需类型、distinct 进度口径。
- [x] LearnReportResponse 增加 daily_completed；首次与重复 report 都返回。
- [x] SavedLearningResult 持久化 dailyCompleted，完成页仅在显式 true 时展示今日打卡和连续打卡。
- [x] Quiz hub/Play/Result 改为“测验错题”，删除 memory pending/legacy 辅助文案。
- [x] Review 页面不改回复杂计划；保持加载、错误、空状态、成就和完成音效契约。

### 本段测试

- 双类型只完成短语：复习计划已建立，但完成页/首页不显示今日打卡完成。
- 两类完成和单类型课程：双方一致完成；重复 report 不错误翻转状态。
- 旧服务端缺 daily_completed 时保守显示学习完成；保存重试、刷新恢复不丢字段。
- Quiz 新文案与 wrong_count 一致，移动端/桌面端无溢出。

## 4. 全量回归与质量检查

- [x] 先运行聚焦后端测试，再运行完整 backend unittest。
- [x] 运行相关 Playwright，再按变更影响运行 Web 全套测试、lint、build。
- [x] 检查既有 receipt repair、achievement、publication、offline replay 测试；失败需区分本任务回归与
      已有工作区状态，不能通过删除断言掩盖。
- [x] 用 `trellis-check` 对照 R1–R11/AC1–AC9 做最后全范围验证并记录 verification.md。
- [x] 按 `trellis-update-spec` 更新 memory、web-experience、learning-feedback 的新契约。
- [x] 单独审查本任务 diff；提交、部署、归档均等待用户明确授权。

## 计划验证命令

```bash
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p 'test_memory*.py' -v
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p 'test_review_quiz.py' -v
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p 'test_achievement_feedback.py' -v
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v
npm --prefix web run lint
npm --prefix web run build
npm --prefix web run test
```

Playwright 聚焦文件在实现后按实际变更选择，至少包含 memory-projection、memory-activity、
achievement-feedback、completion-audio、experience 和 learning-quality。截图输出到 /tmp，避免覆盖用户
已有设计截图。SQLite 结果不被描述为 PostgreSQL 锁验证，浏览器 mock 不被描述为生产验证。

## 回滚点

1. 成员资格/QuizRecord 读取修改独立可回退，不做数据库迁移或删除。
2. rebase 与有效期写入修改若需回退，保留已接受 receipts/history，不能用旧备份覆盖新答案。
3. Web daily_completed/文案可独立回退；服务端仍保留权威字段供兼容客户端使用。
4. 已有脏工作区文件出现不可分离冲突时停止提交并保留现场，不用 reset/checkout 覆盖。
