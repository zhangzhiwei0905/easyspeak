# Implement: 封面预览 404 与封面页事件循环阻塞修复

## 前置

- 读 `.trellis/spec/backend/index.md` 与相关 guideline（写代码前按 trellis-before-dev 流程）。
- 测试命令：`cd backend && .venv/bin/python -m pytest tests/ -x -q`
- web 验证：`cd web && npm run build`（无代码改动，仅契约守护）

## 步骤（按序）

1. `backend/app/utils/oss.py`
   - [ ] 新增 `oss_stat(key) -> Optional[tuple[int, int]]`：HEAD 请求，200 时解析
         `Content-Length` 与 `Last-Modified`（email.utils.parsedate_to_datetime → epoch 秒），
         失败/非 200 返回 None。
   - 验证：`pytest tests/test_image_gen.py -q`（既有仍绿）

2. `backend/app/utils/image_gen.py`
   - [ ] 新增模块级 `category_cover_info(category)`：返回
         `Optional[tuple[str, str, str]]`（source, location, version）；
         带 60s TTL 进程内缓存 + `threading.Lock`；本地 stat / OSS `oss_stat` 取版本。
   - [ ] `find_category_image` 改为 `category_cover_info` 的薄包装（保持原二元组契约）。
   - [ ] `store_image(kind="category")` 成功后、`_remove_stale_category_variants` 后：
         失效该 category 缓存（导出 `invalidate_category_cache(category)`）。
   - [ ] 新增 `category_cover_url(category) -> Optional[str]`：
         `/api/v1/daily/category-image/{key}?v={version}`（无图返回 None）。
   - 验证：`pytest tests/test_image_gen.py -q`

3. `backend/app/routers/daily.py`
   - [ ] `get_content_image`：`_visible_content_filter(...)` → `db.get(DailyContent, content_id)`，
         其余校验不变。
   - [ ] `get_category_image`：`find_category_image` 调用包 `await run_in_threadpool(...)`。
   - 验证：`pytest tests/ -q`（关注 daily 相关 spec）

4. `backend/app/routers/admin.py`
   - [ ] 端点改 `def`：`list_covers`、`apply_category_defaults`、`apply_day_category_image`、
         `generate_day_image`、`generate_category_cover`、`get_day_content`。
   - [ ] `upload_day_image` / `upload_category_cover`：`store_image` 包
         `await run_in_threadpool(...)`（注意 OssError/ImageGenerationError 透传不变）。
   - [ ] `_cover_categories` 的 `url` 与 `list_covers` 的 `effective_url`、
         `get_day_content` 的 `effective_image_url`：改用 `image_gen.category_cover_url(key)`。
   - 验证：`pytest tests/ -q`

5. 回归测试
   - [ ] `tests/test_image_gen.py`：`category_cover_info` 版本稳定/覆盖后变化；
         `store_image` 后缓存失效（不再读到旧 location/version）。
   - [ ] 新增/扩展 spec：隐藏课 `GET /daily/image/{id}/{path}` 200 + 错 filename 404；
         `/admin/covers` categories url 含 `?v=`；关键端点
         `asyncio.iscoroutinefunction(endpoint) is False` 守护。
   - 验证：全量 `pytest tests/ -q`；`cd web && npm run build`

6. 质量与收尾
   - [ ] trellis-check（lint/全量测试/diff 审查）
   - [ ] 规格更新（若有可沉淀条目）+ journal + commit（单提交，含任务文档）

## 回滚点

- 每步独立可 revert；无 DB/配置/存储变更。
- 步骤 3 放宽可见性若被否决，可单独撤回该 hunk，其余修复不受影响。

## 审查门

- D1（可见性放宽）是唯一安全权衡点，PR 描述里显式说明泄露面。
- 确认没有端点在 async 体内遗留同步 OSS/PIL 调用（grep `oss_\|optimize_image\|store_image`）。
