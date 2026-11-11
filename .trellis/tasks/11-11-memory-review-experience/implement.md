# Experience/integration checklist

## Gate

完整规划已获本地实施与验证批准；2026-11-11 核心与适配器前置独立复审均 PASS，现启动本子任务（in_progress）。严格遵守已冻结服务/回执/恢复合同。父任务最终评审、Git 提交、归档、生产迁移、策略激活和发布仍分别有门限，当前仅授权本地开发与隔离验证。

## Ordered work

- [x] 读取父合同、已实现服务/适配器接口及前端规范，审查当前页面后再设计局部改动。
- [x] 实现公共有效公开 typed-item projection，提供穷尽 phase 与独立任务/错误标签、全量计数和去重日检查结果。
- [x] 将 Profile/Review/错题入口、成就掌握资格和相关 admin 查询接到同一投影；显式记录不同权限范围。
- [x] 保持正式学习完成、累计学习日、活跃日和永久成就原义；核对 Quiz-only 不计学完课程。
- [x] 替换遗忘窗口文案、展示期满仍掌握、可选同日订正、历史待核验和真实保存状态。
- [x] 覆盖队列全量计数/分页、筛选、loading/empty/error/retry、零值和大数，不让前端二次排期。
- [x] 回归释义、Enter、二选一明确自评、音频串行/取消、一次完成声、成就并排/详情/焦点和 reduced-motion。
- [x] 在桌面与移动宽度、明暗主题运行状态/保存/跨页 Playwright，并保存证据到任务外或专用产物目录。
- [x] 汇总父 AC1–AC9、迁移报告、隔离 PostgreSQL 并发、后端/浏览器/发布工具回归；失败不宣布完成。
- [x] 更新有意改变的 scoped specs、交付/验证记录和父 AC1–AC9 证据映射；不自动提交、迁移或上线。
- [x] 修复独立评审 F1/P1：已掌握使用第4阶中性文案，新增 legacy-inclusive 实际 Review UI 回归。
- [x] 修复 F2/P2：后端58（50+8）与浏览器63分开记录；新资格 metrics 测试不冒充持久奖章断言，引用已运行的既有永久奖章测试。15项定向浏览器、lint/build 通过。
- [x] 本子任务独立初审及修复复审通过：`/tmp/easyspeak-memory-experience-final-review.md`（2026-11-11 PASS，无新问题；只读源码/证据审查，不宣称评审者重跑测试）。
- [x] 父最终全量本地回归与 AC1–AC9 自动化验收完成：444后端收集/410通过34可选PG跳过，492浏览器通过，45离线发布工具测试通过，lint/build通过；见父 `verification.md`。
- [ ] 用户验收及另行批准的提交/归档/生产发布；本地实现授权不包含这些操作。

## Candidate checkpoint

2026-11-11：E1–E8 本地候选已实现，实际范围、命令、失败历史、截图与继承 PG/迁移证据见 `handoff.md` / `verification.md`。本清单勾选代表候选工作/证据收集完成，不代表独立验收、任务完成或允许启用；task.json 保持 in_progress。

## Validation commands

```bash
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v
npm --prefix web run lint
npm --prefix web run build
npm --prefix web run test
python3 -m unittest discover -s deploy -p 'test_release_*.py' -v
```

新增用例随实现加入现有 suites。发布工具回归只做离线测试，不等于部署。Mock 业务/provider，冻结正确日期/公开助手，不用生产帐号进行测试；保留已有截图，隔离新产物。

## Final report contract

逐项列 AC、代码/spec 位置、实际命令/结果、截图与日志、PostgreSQL 实测环境以及未验证限制。四个规划任务的完成不代表生产已切换；最终版本、备份、迁移 dry-run 审批、部署和归档必须另行授权。

独立初审 BLOCK 历史保留；上述两项已于2026-11-11 获独立复审 PASS (`/tmp/easyspeak-memory-experience-final-review.md`)，无新问题。父最终全量本地验收已通过（见父 `verification.md`）；用户验收及提交/归档/发布仍待单独授权。修复当时未为文档勘误重复154项；之后父全量执行包含所有后端与浏览器测试。详见 verification.md 的发现修复记录。
