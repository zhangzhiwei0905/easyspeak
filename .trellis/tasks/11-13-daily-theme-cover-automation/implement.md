# 每日主题封面自动生成实施清单

## 1. 草稿与任务基础

- [x] 为 `ContentRevision` 增加可空 `image_path` 和启动幂等迁移，补模型/迁移测试。
- [x] 在 `image_gen` 实现草稿主题封面生成、主题指纹校验、存储与迟到结果守卫。
- [x] 在 `gen_jobs` 增加 `revision_image` 任务、按草稿去重、失败记录和手动重试关联。
- [x] 每日补货、手动预览、重新生成三个入口在课程草稿提交后触发封面任务；图像未配置时保持课程流程无副作用。

## 2. 审核与发布契约

- [x] 分离课程任务和封面任务的批量投影，增加封面状态、独立时间、模型、错误、预览 URL 与大类缺省 URL。
- [x] 发布时转移草稿封面，处理发布后才完成的任务，不覆盖主题或人工封面变化。
- [x] 增加草稿图片字节端点和认证的手动重试端点，复用现有本地/OSS 读取与安全校验。

## 3. 管理端

- [x] 更新 `ContentRevision` 与 `GenJob` 类型。
- [x] 审核列表和详情分别展示课程/封面生成信息、封面预览和状态。
- [x] 增加失败重试、生成中轮询和终端状态停止轮询，保持课程审核操作独立。
- [x] 使用现有管理端样式与 `ThemeCover`，检查 390px/1440px 的排版和对话框溢出。

## 4. 验证

- [x] 后端覆盖三个自动入口、禁用配置、成功、失败、手动重试去重、课程元数据不被覆盖、图片预览鉴权匹配、发布转移与迟到结果。
- [x] 前端覆盖封面状态和时间、缺省图、失败重试、轮询结束、历史无记录及移动端布局。
- [x] 运行 `backend/.venv/bin/python -m unittest backend.tests.test_image_gen backend.tests.test_publication_quality`。
- [x] 运行 `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend`。
- [x] 运行 `npm run build`、`npm run lint` 和 `npm test -- --grep "publishing-ui|admin-workspace|admin-covers"`（工作目录 `web/`）。
- [x] 检查最终 diff，确认未触碰其他任务的未提交学习逻辑改动，未发生真实付费生图请求。

## Risk And Rollback

- 高风险点：异步任务与发布/人工封面竞争、旧数据库补列、审核接口按任务类型分组。
- 回滚点：封面失败始终不阻断课程审核；可独立关闭 `image.enabled` 停止新付费任务。代码回滚需后端和审核前端成对处理。
- 部署后只选择一条新草稿进行真实生成验收，不批量回补历史内容。
