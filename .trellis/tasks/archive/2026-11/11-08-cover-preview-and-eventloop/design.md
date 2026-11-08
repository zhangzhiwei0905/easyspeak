# Design: 封面预览 404 与封面页事件循环阻塞修复

## 边界与契约

涉及文件：
- `backend/app/utils/oss.py` — 新增 `oss_stat(key) -> Optional[tuple[int, int]]`（size, mtime_epoch），
  复用与 `oss_exists` 相同的 HEAD 签名请求；`oss_exists` 保留（其他调用方不变）。
- `backend/app/utils/image_gen.py` — `find_category_image` 增加带 TTL 的进程内缓存并附带
  版本号；新增 `category_cover_url(category)` 生成带 `?v=` 的公共 URL；`store_image(kind="category")`
  时失效对应缓存。导出缓存失效函数供测试与写入路径使用。
- `backend/app/routers/daily.py` — `get_content_image` 放宽可见性（见决策 D1）；
  `get_category_image` 的同步探测移出事件循环（见 D2）。
- `backend/app/routers/admin.py` — 封面相关端点去阻塞（见 D2）；`_cover_categories` 与
  `effective_image_url`/`effective_url` 的大类 URL 统一改为带 `?v=` 的生成函数。

前端（`web/src/pages/Admin.tsx`）无需改动：所有 URL 由后端下发，`<img>` 直接可用
（管理端鉴权走请求头，无法用于 `<img src>`，因此预览 URL 必须保持公开可达）。

## 关键决策

D1. **`get_content_image` 放宽可见性而非新增管理端图片路由。**
   `<img>` 标签无法携带管理端鉴权头，管理端预览 URL 必须是公开 GET。图片文件名是
   sha256 内容寻址（64 位十六进制 + 白名单后缀，`IMAGE_NAME` 正则），不可枚举；端点仍要求
   `content.image_path == filename` 精确匹配。未发布课程的**文字内容**仍由
   `_visible_content_filter` 在列表/详情端点保护。泄露面 = 未来课封面插画（不含任何词条文本），
   对本产品（个人站 + 小程序）可接受。替换：`_visible_content_filter(...)` → `db.get(DailyContent, content_id)`，
   其余校验（image_path 匹配、正则、路径逃逸防护、OSS 回源）原样保留。

D2. **同步阻塞工作的去处：端点整体改 `def`（FastAPI 自动放线程池），含 await 的端点用
   `run_in_threadpool` 包裹同步段。** 不引入新的后台队列/缓存服务。
   - `admin.py`：`list_covers`、`apply_category_defaults`、`apply_day_category_image`、
     `generate_day_image`、`generate_category_cover`、`get_day_content` —— 主体全同步 → 改 `def`。
   - `admin.py`：`upload_day_image`、`upload_category_cover` —— 需 `await file.read()`，保持
     `async def`，`store_image`（PIL 编码）用 `run_in_threadpool` 包裹。
   - `daily.py`：`get_category_image` —— 需 await OSS 回源，保持 `async def`，
     `find_category_image` 用 `run_in_threadpool` 包裹。
   - `daily.py`：`get_content_image` —— DB 查询 + 本地 stat 在 async 体内（毫秒级），OSS
     回源已是 async；`_visible_content_filter` 换 `db.get` 后更轻。保持现状不包裹（避免噪声），
     依据：查询为单行主键取，实测 <1ms。
   - 注意：`def` 端点 + `Depends(get_db)` 同步依赖本就跑线程池；改动只影响端点函数本身。

D3. **大类图缓存穿透用 `?v={size}-{mtime}` 查询参数，而非改 Cache-Control。**
   - 版本来源：本地文件 `stat().st_size/st_mtime_ns`；OSS 对象 HEAD 的
     `Content-Length`/`Last-Modified`（经 `oss_stat`）。对象被覆盖 → Last-Modified 变 → v 变。
   - `/admin/covers` 的 `categories[].url`、`effective_url`，`/admin/content/day` 的
     `effective_image_url` 都拼 `?v=`。公开学员端自拼的大类兜底 URL（若有）不带 v，行为
     不变（10 分钟缓存，可接受）。
   - `get_category_image` 端点忽略未知查询参数，路由无需变更。

D4. **`find_category_image` 加 60s TTL 进程内缓存，写入路径主动失效。**
   - 缓存键 category，值 `(source, location, version, fetched_at)`；命中期内不再发 OSS HEAD。
   - `store_image(kind="category")` 与 `_remove_stale_category_variants` 成功写入后主动失效
     同 category 缓存（生成任务线程与 Web 进程同体，Dockerfile 单 uvicorn 进程，成立）。
   - `oss_configured()` 为假（纯本地）时缓存仅省 stat，开销可忽略，但统一走缓存简化路径。
   - 线程安全：模块级 `threading.Lock`（def 端点的线程池 + 生成任务线程并发访问）。
   - 不缓存 OSS 回源字节（`_oss_image_bytes` 已有浏览器层 immutable/600 缓存 + FastAPI
     响应即可；再加进程内字节缓存收益小、内存不可控，不做）。

## 数据流（改后）

管理端打开封面素材页：
`GET /admin/covers`（def→线程池）→ `_cover_categories()` ×10 → `find_category_image`
（TTL 缓存命中：0 次网络调用；未命中：≤3 次 HEAD，在线程池里执行，不冻结事件循环）→
返回带 `?v=` 的 URL → 浏览器并发拉 ~70 张图（`get_content_image` 主键取 + 本地卷/OSS
async 回源；`get_category_image` threadpool 探测 + async 回源）→ 事件循环全程只做
async I/O。

重新生成大类图：POST（def）→ job 线程生成 → `store_image` 覆盖 OSS 对象 → 主动失效
缓存 → 前端轮询 done → refresh → `_cover_categories` 重新 HEAD → 新 `?v=` → 浏览器
拉新 URL（绕过 max-age=600）。

## 兼容与回滚

- 对外契约不变（URL 追加可选查询参数、原本 404 的隐藏课封面变为 200 属修复目标）。
- 回滚 = revert 提交；无 DB 迁移、无配置项、无存储格式变化。
- 风险点：`find_category_image` 返回形状被多处使用（`apply_category_cover`、
  `category_image_bytes`、测试）——保持二元组返回形状不变，版本信息走新函数
  `category_cover_info(category)`，`find_category_image` 变为其薄包装（代码复用）。

## 测试策略

- `tests/test_image_gen.py` 扩展：`category_cover_info` 版本稳定性/覆盖变化；TTL 失效
  （store_image 后缓存不旧读）；本地模式行为。
- `tests/test_admin_content_ai.py`（或新 spec）：隐藏课 `GET /daily/image/...` 200；
  filename 不匹配 404；`/admin/covers` URL 带 `?v=`；`get_category_image`/`list_covers`
  端点为 `def`（`asyncio.iscoroutinefunction` 为 False）的守护断言（防回归到事件循环阻塞）。
- 全量 backend pytest + web build（web 无代码改动，跑 build 确认契约未破坏）。
