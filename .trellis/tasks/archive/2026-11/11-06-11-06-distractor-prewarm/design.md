# Design — 发布时预热干扰项

## 数据流

```
管理员点「发布」 POST /admin/content/revisions/{id}/publish
  → review_revision(publish) 成功（内容 approved，等待 09:00 开放）
  → gen_jobs.start_distractor_prewarm_job(content_id, target_date)   # 立即返回，线程执行
      → quiz.prewarm_content_distractors(db, content_id)
          枚举该课全部 choice 题型 × 条目（复用 _build_candidates/_question_from_item）
          → 对每个 (题, 条目)：get_challenging_distractors(scope="quiz", …)
            已有缓存 → 秒回；缺失 → AI 生成 3 个 → 写 distractor_cache
          分批并发（batch 6），无 8s 总超时（后台任务允许慢）
          返回 {questions, ready, newly, failed}
      → ready==questions → record_done；否则 record_fail("已就绪 x/N，可重试")
09:00 release_due_content 实际发生开放转换时
  → 兜底：coverage 不完整才再启动预热任务（发布时的任务失败过）
管理端「干扰项」tab → POST /admin/content/{content_id}/distractors/prewarm（手动补齐/重试）
生成异常 retry → 支持 kind=distractor（job 里带 content_id）
```

## 改动点

### `routers/quiz.py`：`prewarm_content_distractors(db, content_id, *, batch_size=6)`

- 复用 `DEFAULT_QUESTION_TYPES` 中 `*_choice` 类型 + `_build_candidates`（shuffle 无妨）+ `_build_questions_from_candidates`（limit=全量）构题。
- 过滤 `_question_target_language` 为空 / 无 accepted_answers 的题（这些不走 AI）。
- 目标键 = `cache_key("quiz", question_id, question_type)`；先查已有键集合（一次 IN 查询）。
- 每批 gather 调 `get_challenging_distractors`（与 `_enhance_with_ai` 相同参数，含 scoped/allowed pool 与 prompt context），批间 `db.commit()`。
- 统计以「处理后实际存在的键数」为准：`{questions, ready, newly=ready-before, failed=questions-ready}`。

### `utils/gen_jobs.py`：`start_distractor_prewarm_job(content_id, target_date)`

- `_prewarm_running: dict[int, dict]` 去重；`new_job("distractor", str(target_date or content_id), model)`，job 附带 `content_id` 字段（随 snapshot_json 持久化，供 retry）。
- 线程内 `asyncio.run(prewarm_content_distractors)`；全绿 record_done(summary=`干扰项已预热 N/N`)，部分失败 record_fail(`已就绪 x/N，失败 y，可重试`)。
- `reset()` 清 `_prewarm_running`。
- retry 端点（admin.py `retry_generation`）允许 kind ∈ (…, "distractor")：用 `previous.get("content_id")`（缺失则按 date 查内容）重启预热任务。

### 钩子

- `admin.publish_content_revision`：`review_revision` 成功后，取结果里的 content_id/target_date 启动任务（重复发布同一课 → 任务内部秒查缓存快速完成，不重复 AI）。
- `publication.release_due_content`：仅当本次确有 revision 被开放时，惰性 import gen_jobs，对每个 content 先做 coverage 预检（`distractor_coverage(db, content_id)` 返回 (ready, total)，构题但不调 AI）；不完整才启动任务。避免每次公共请求都建任务。
- 新端点 `POST /admin/content/{content_id}/distractors/prewarm`：404 未知内容；返回 `{job_id, status}`。

### 前端

- `DistractorSection`（单日管理→干扰项 tab）头部加「预热干扰项」按钮：POST → `waitForJob` → toast（`已预热 N/N` 或失败信息）→ 刷新缓存列表。任务进行中按钮禁用转圈。

## 兼容

- 学员端读取路径不变：缓存命中即用，未命中照旧回退词库（预热只是让命中率为 100%）。
- `distractor_cache` 键结构与写入函数复用，无 schema 变更。
- 并发：`write_cached_distractors` 为 upsert；预热与做题互不干扰。
- 成本：每课约 10×3 + 20×4 ≈ 上百次 flash 级调用，单课成本可忽略。

## 测试

- `tests/test_quiz_*` 新增：prewarm 用 mock `generate_hard_distractors`（返回 3 项）断言缓存键覆盖预期组合；已有缓存时不再调 AI（mock 计数）；统计口径。
- admin：publish 启动任务（mock start_distractor_prewarm_job）；prewarm 端点 200/404；retry 接受 distractor。
- 前端：DistractorSection 按钮触发 POST 并轮询（Playwright，mock 路由）。
