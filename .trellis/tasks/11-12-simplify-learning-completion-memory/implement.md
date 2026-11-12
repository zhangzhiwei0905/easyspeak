# 精简完成页与记忆状态展示实施计划

- [x] 增加后端 review_schedule 聚合与 schema，并在 memory projection 测试覆盖五档和 disabled。
- [x] 精简 LearnSession 完成报告，给 AchievementCelebration 增加兼容展示开关，更新相关回归。
- [x] 精简 Review 总览、MemoryBadges 和 Quiz 入口，补充响应式节奏样式及 TypeScript 类型。
- [x] 重写 memory-projection 浏览器回归，保留 Profile/Quiz、due 复习、current-state 恢复和截图覆盖。
- [x] 运行后端相关测试、前端 lint/build、相关 Playwright 套件并检查截图与 diff。
- [x] 更新 frontend/backend spec 和任务验证记录；部署、提交、归档分别等待授权。

## Validation

```bash
cd backend && DATABASE_URL=sqlite:////tmp/easyspeak_completion_related.db \
  .venv/bin/python -m unittest tests.test_memory_projection tests.test_review_quiz -v
cd web && npm run lint && npm run build
cd web && npx playwright test tests/completion-polish.spec.ts \
  tests/achievement-feedback.spec.ts tests/memory-projection.spec.ts \
  tests/learning-quality.spec.ts tests/memory-activity.spec.ts tests/experience.spec.ts
```

截图使用临时 `EASYSPEAK_SCREENSHOT_DIR`，至少检查 360/390/768/1024/1440、明暗主题及
reduced motion。不得把 mock 浏览器结果描述为生产或真实设备验证，不调用付费服务。
