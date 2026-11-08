# PRD: 封面预览 404 与封面页事件循环阻塞修复

## 背景

用户报告三个问题，调查结论：

1. **生成封面图后无法预览 / 图片展示错误**
   - 主因：公开图片端点 `GET /api/v1/daily/image/{content_id}/{filename}`（`daily.py`）套用
     `_visible_content_filter`，只放行 `published/scheduled` 且已到释放时间的课程。封面通常为
     未来课程生成（live 行还是 `hidden`），生成成功但预览 URL 直接 404，前端破图。
   - 次因：大类默认图 URL 固定 `/api/v1/daily/category-image/{key}` 且响应带
     `Cache-Control: max-age=600`。重新生成后 URL 不变，浏览器 10 分钟内仍展示旧图。
2. **干扰项生成是否会导致服务器宕机** —— 结论：不会（独立线程 + 独立事件循环、串行 +
   0.4s 间隔、30s 超时、单题失败不重试、同课去重）。本轮只解答，不改代码。
3. **点击封面素材导致服务器卡住** —— 不是图片大小（生产已全部压缩至 239–289KB WebP）。
   根因是单进程 uvicorn 的事件循环被同步阻塞调用冻结：
   - `find_category_image` 内 `oss_exists`（同步 httpx HEAD，30s 超时）在 `async def` 端点
     体内直接调用：`/admin/covers` 对 10 个大类各最多 3 次 HEAD，每张大类图请求再来一轮；
   - 上传/套用/批量套用端点在 async 体内做同步 OSS 下载 + PIL WebP 重编码（每行 1–2s 纯 CPU）；
   - 封面页一次并发 ~70 张图请求，全部经上述路径排队。

生产环境（v0.3.7，单容器 uvicorn + PostgreSQL + OSS 已配置，见
`docs/deployments/2026-11-06-cover-management-perf.md`）。

## 需求

R1. 管理端为任意课程（含未发布/未来课程）生成或上传封面后，封面素材页与日编辑器能立即
    正确预览该封面，不再 404、不再显示旧图。
R2. 重新生成/上传大类默认图后，管理端预览立即更新（不受 `max-age=600` 浏览器缓存影响）。
R3. 打开封面素材页、点击封面图、批量套用默认图期间，服务器其他请求（含学员端）不再被
    冻结：封面相关端点不得在事件循环上执行同步网络 I/O（OSS HEAD/GET）或 CPU 密集的
    PIL 编码。
R4. 公开端点行为保持：已发布内容的图片 URL、缓存策略不变；未发布课程的**内容**（短语/
    单词/列表）依旧不可见——仅封面图字节本身可按内容寻址文件名获取（64 位 sha256，不可枚举）。

## 验收标准

A1. 后端测试：对 `hidden`/未到释放时间的 `DailyContent`，`GET /daily/image/{id}/{filename}`
    （filename 与 `image_path` 一致）返回 200；filename 不匹配或非法仍 404。
A2. 后端测试：`/admin/covers` 返回的大类 `url` 带版本参数（`?v=...`），且同一存储对象
    版本稳定、对象被覆盖后版本变化。
A3. 后端测试：`/admin/covers`、`/admin/content/day/{target}` 等封面相关端点不再在
    事件循环线程上执行 `oss_exists`/PIL 编码（实现上：同步主体端点改为 `def` 或
    `run_in_threadpool` 包裹）。
A4. 既有测试套件（backend pytest、web build/lint）全绿；不改公共内容 API 的对外契约。
A5. 学员端路径不回归：`/daily/today`、`/daily/image/...`（已发布）行为与缓存头不变。

## 非目标

- 不改干扰项预热（问题 2 无宕机风险，纯解答）。
- 不做多进程/横向扩容、不改 uvicorn 启动参数。
- 不迁移 OSS/本地存储策略，不改图片压缩参数。
- 不解决 `prepare_public_content` 每请求发布检查的优化（FastAPI 已将其放线程池，非阻塞源）。
