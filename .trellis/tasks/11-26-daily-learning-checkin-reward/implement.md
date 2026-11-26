# 每日学习签到奖励执行计划

- [x] 建立签到模型、奖励阶梯与只读状态接口。
- [x] 在最终学习报告事务内判断当日完成并幂等发放额度。
- [x] 完成页、首页和“我的”页接入奖励回执与 7 天阶梯。
- [x] 首页增加周一至周日周打卡条，展示本周完成数、本周已领时长与今日待领/已到账奖励。
- [x] 首页周打卡条改为 7 段横向进度条，完成/今天/漏打/未来状态直接可视化。
- [x] 补充签到单元测试、额度/记忆/成就回归与前端视觉断言。
- [x] 补充后端签到规范、前端体验规范与任务记录。
- [x] 按发布规范升级到 `0.21.1`、更新用户更新日志并部署首页进度条修复。

## Validation

```bash
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p 'test_checkin.py' -v
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p 'test_quota.py' -v
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p 'test_memory_activity.py' -v
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p 'test_achievement_feedback.py' -v
cd web && npm run lint && npm run build
cd web && npx playwright test tests/experience.spec.ts tests/checkin-visual.spec.ts
```
