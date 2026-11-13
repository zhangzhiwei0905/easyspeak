# 每日主题封面自动生成技术设计

## Architecture

复用现有 `image_gen` 的主题提示词、提供方适配、下载校验、WebP 优化和本地/OSS 存储，不引入新的图片服务。课程草稿与封面任务通过 `ContentRevision.id` 关联，发布时再转移到 `DailyContent`。

新增 `revision_image` 类型的 `GenerationJob`，与课程任务 `preview|regenerate|autofill` 和已发布内容的 `image` 任务区分。自动触发只放在每日补货、手动预览、重新生成三个入口，不放进通用 `stage_content()`，避免导入、手动整理和历史迁移意外产生付费请求。

## Data And Storage

- `ContentRevision` 增加 nullable `image_path VARCHAR(255)`，保存内容寻址的裸文件名；启动时幂等补列，不做历史回填。
- `GenerationJob.revision_id` 继续作为封面任务关联键，`snapshot_json` 保存主题指纹、重试来源及结果，不新增任务表。
- 图片字节仍写入现有 daily 本地/OSS 存储。新增审核图片 URL `/api/v1/daily/revision-image/{revision_id}/{filename}`，仅在文件名与当前草稿 `image_path` 精确匹配时返回，沿用不可猜测文件名和 immutable 缓存策略。
- 大类缺省图使用稳定的 `/api/v1/daily/category-image/{category}` URL，不复制到草稿或每日内容。

## Generation Flow

1. 三个指定入口在课程草稿提交、课程任务记录完成后调用 `start_revision_image_job(revision.id)`。
2. 图像功能未启用或缺少 Key 时不创建 worker，也不影响课程任务；审核状态显示“未生成”。
3. 任务按 revision ID 去重，读取草稿 payload 中的 `(theme_zh, theme_en, category)` 作为主题指纹，调用一次提供方，不自动重试。
4. 付费请求期间释放数据库事务。图片优化和存储完成后重新加载并锁定草稿，只有主题指纹和先前封面引用仍一致时才关联结果。
5. pending/approved 草稿写入 `revision.image_path`。若草稿已发布，同时保留草稿引用，并且仅在正式内容主题仍匹配、当前没有封面时补挂到 `DailyContent`，避免覆盖发布后的人工修改。
6. 已驳回草稿或主题不匹配的结果不关联。孤立的内容寻址字节可以保留，不对其他内容可见。

## Publication

`apply_revision()` 在主题与草稿一致时优先采用 `revision.image_path`。草稿尚无封面时，同主题替换继续保留现有每日封面，主题变化则清空旧封面，保持现有防串图语义。

审核和发布不等待封面。发布前已完成的结果直接转移；发布后才完成的结果按上述空封面守卫补挂。缺省图始终由读取端动态计算，不参与发布数据。

## Review Contract

`revision_outputs()` 一次批量读取任务后分成两组：

- 最新课程任务只从 `preview|regenerate|autofill` 选取，继续提供现有 `generation_*` 字段。
- 最新 `revision_image` 任务提供 `cover_status`、`cover_started_at`、`cover_finished_at`、`cover_duration_ms`、`cover_model`、`cover_error`。

草稿输出另含 `cover_image_url`、`effective_cover_url` 和 `category`。无封面任务的历史数据返回 `cover_status=not_generated` 与空时间，不从草稿创建时间推断。

新增认证端点 `POST /admin/content/revisions/{revision_id}/image/retry`。只有该草稿最新封面任务为 failed 时才允许重试；图像未配置返回 503，运行中或已成功返回 409，新任务记录 `retry_of`。

## Admin UI

- 审核列表将现有模糊“生成完成”改为“课程生成”，另列封面状态和封面完成时间。
- 审核详情使用现有 `ThemeCover` 回退组件展示主题图或大类图，增加独立的封面状态和时间区块。
- 失败状态显示带 `RefreshCw` 图标的“重试生成封面”按钮；重试后刷新详情，生成中轮询，完成或失败后停止。
- 保留原有课程审核操作，封面状态不禁用审核通过按钮；390px 与桌面布局均不得横向溢出。

## Compatibility And Rollout

- 新列可空，旧草稿不迁移、不补任务。后端与前端需一起部署，以展示新增字段和重试入口。
- 回滚前端只会失去新展示；回滚后端需同时回滚前端，新增列和图片字节可保留，不影响旧表结构。
- 测试全部 mock `generate_image`。真实生成只在部署后的单条人工验收中触发，并核对提供方费用与 OSS/本地文件。

## Main Trade-offs

- 草稿增加一个封面列，换来审核预览、发布转移和迟到结果守卫的明确所有权，避免从任务历史中推断当前有效图片。
- 发布后迟到结果只补空封面，不覆盖已有封面；这避免与人工上传竞争，意味着同主题替换若过早发布会继续保留旧图。
- 缺省图完全动态回退，不再把大类图复制成主题图；已有手动套用大类图能力保留给旧流程，但新自动流程不调用它。
