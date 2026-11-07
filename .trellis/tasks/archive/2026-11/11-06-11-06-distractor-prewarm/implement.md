# Implement — 执行计划

## Step 1 后端预热核心

- [ ] `quiz.py`：`prewarm_content_distractors` + `distractor_coverage`
- [ ] `gen_jobs.py`：`start_distractor_prewarm_job`（kind=distractor，job.content_id，_prewarm_running 去重）
- 验证：`pytest tests/test_quiz_distractor_prewarm.py`

## Step 2 钩子与端点

- [ ] `admin.publish_content_revision` 发布成功后启动任务（确认 review_revision 返回字段）
- [ ] `release_due_content` 开放转换后 coverage 预检 + 兜底预热（惰性 import 防环）
- [ ] `POST /admin/content/{content_id}/distractors/prewarm`
- [ ] `retry_generation` 支持 kind=distractor
- 验证：扩展 pytest（publish 钩子、端点、retry）

## Step 3 前端按钮

- [ ] `DistractorSection` 加「预热干扰项」（waitForJob 轮询 + toast + 刷新）
- 验证：build/lint + Playwright

## Step 4 质量检查

- [ ] 后端全量 pytest；前端 build/lint/Playwright 全量

## Step 5 部署与执行（v0.3.7）

- [ ] DB 备份；后端同步 + 容器重建（沿用上轮安全流程）；`release_web.py` 正式发布
- [ ] 线上对 11-06（餐厅用餐）执行手动预热，验证 distractor_cache 覆盖与任务记录
- [ ] 验证：发布一门 pending 课（或提示用户下次发布自动触发）

## Step 6 收尾

- [ ] spec（learning-feedback.md 或 quiz 相关条目）、changelog 0.3.7、部署文档、commit、归档、journal