# Design — 封面素材管理与图片性能

## 1. 图片压缩与缓存

### 1.1 压缩（后端 `image_gen.py`）

新增依赖 Pillow（requirements.txt）。

```python
def optimize_image(data: bytes, media_type: str) -> tuple[bytes, str]:
    """解码 → 最长边 1600 缩略（LANCZOS）→ WebP q82；解析失败原样返回（保留魔数校验）。"""
```

- `store_image()` 入口统一调用：生成、管理端上传、大类图、回填副本全部走压缩。
- 输出扩展名 `.webp`；WebP 编码失败（罕见）回退原字节与类型。
- 大类图由 `{category}.png` 变为 `{category}.webp`；`store_image(kind="category")` 在写入后清理同名的其他后缀旧对象（本地目录与 OSS），避免旧的 6MB PNG 继续被 `find_category_image` 优先命中。
- `find_category_image`/`category_image_filenames` 已按 png/jpg/webp 依序探测，无需改动。

### 1.2 服务缓存（`daily.py`）

OSS 模式不再 302，改为**后端代理字节**（本地文件路径保持 FileResponse 不变；本地存储优先）：

```python
async def _proxy_oss_image(key: str) -> Response:
    url = oss.oss_get_url(key, expires_sec=300)
    async with httpx.AsyncClient(timeout=30, follow_redirects=False) as client:
        async with client.stream("GET", url) as resp: 读流式字节（≤MAX_IMAGE_BYTES）
    sniff 类型 → Response(content=data, media_type=..., headers={
        "Cache-Control": "public, max-age=31536000, immutable"})
```

- `/daily/image/{id}/{filename}` 与 `/daily/category-image/{category}` 均改用该函数；URL 稳定 + 内容寻址 → 浏览器一年缓存。
- 404 语义不变；可见性校验不变。

## 2. 大类默认图套用（回填）

`image_gen.py`：

```python
def category_image_bytes(category) -> Optional[tuple[bytes, str]]   # 本地文件或 OSS 签名 URL 读取
def apply_category_cover(db, content, *, overwrite=False) -> bool    # 读大类图 → store_image(daily) → 条件更新 image_path
```

- 条件更新 `image_path == 旧值`（默认只在为空时写，`overwrite=False` 保证幂等且不覆盖个性化封面）。
- 纯复制 + 压缩，无生图调用。

`admin.py`：

- `GET /admin/covers`：`categories: [{key, label, ready, source, url}]` + `days: [{date, theme_zh, category, category_zh, publication_state, image_url, effective_url, has_cover}]`（内容按日期倒序取最近 30 天 + 未来全部，上限 60）。
- `POST /admin/covers/apply-category-defaults`：对 `image_path IS NULL` 且 `status IN (published, scheduled)` 的内容逐个 `apply_category_cover`，返回 `{applied, skipped, failed}`。
- `POST /admin/content/day/{target}/image/category`：单日套用（DayEditor 按钮）。
- `POST /admin/covers/category/{category}/generate`：`gen_jobs.start_category_image_job(category)`（付费、force 重生成），返回 `{job_id}`；复用 `/generate/job/{id}` 轮询。
- `POST /admin/covers/category/{category}/upload`：multipart，校验同单日上传，`store_image(kind="category", name=category)`。
- `effective_url` 计算：`image_path` 非空 → `/api/v1/daily/image/{id}/{filename}`；否则 `/api/v1/daily/category-image/{category}`（前端拼 API 基地址，可点击看原图）。

`gen_jobs.start_category_image_job`：`new_job("category", category, model)`，线程内 `asyncio.run(generate_category_image(db, category, force=True))`，成功/失败落记录；`_image_running` 用负 id 区分（`-hash(category)`）或独立字典 `_category_running`。

## 3. 管理端「封面素材」页

`Admin.tsx`：

- tabs 新增 `covers`（「封面素材」），渲染 `AdminCoversPanel`。
- `AdminCoversPanel`：
  - 大类区：10 张卡片（缩略图 `<a target="_blank">`、label、ready/missing 徽标、重新生成（job 轮询，复用 waitForJob）、上传替换（隐藏 file input））。
  - 每日区：日期倒序列表（缩略图可点击、日期/主题/状态、重新生成、上传、套用大类默认）。
  - 顶部批量按钮「为无封面的已发布内容套用大类默认图」→ POST → toast + 刷新。
- `DayEditor`：封面展示改为「有效封面」= `image_url` 或大类图端点；缩略图套 `<a target="_blank">`；无专属图时显示「大类默认」徽标；按钮区新增「套用大类默认封面」。
- `types/admin.ts`：`CoverCategory`、`CoverDay`、`CoversResponse`。
- `adminApi` 已有 `upload`；新增普通 POST 调用即可。

## 4. 存量重压缩 CLI

`deploy/content/generate_theme_fallbacks.py` 增加 `--recompress`：

- 遍历 10 个大类：读取当前生效图（本地/OSS 签名 URL）→ `optimize_image` → `store_image(kind="category")`（覆盖为 webp 并清理旧后缀）。
- 遍历有 `image_path` 的内容：读取字节 → optimize → `store_image(daily)` → 条件更新 `image_path`（内容寻址，去重）。
- 只做转码，不调用 provider；`--check` 仍只读。

## 5. 兼容与回滚

- `image_path` 语义不变（裸文件名）；URL 形状不变，仅响应从 302 变 200 字节流（浏览器行为一致）。
- 旧客户端（小程序/原生）对 200 图片流无差异。
- 重压缩后旧 PNG 对象可保留（孤儿）或由 category 清理逻辑删除；不删除每日图旧对象（幂等重压缩会生成同名 webp；旧 png 成为孤儿，可后续手动清理）。
- 回滚：关 `image.enabled` 停止付费生成；封面素材页操作均为幂等复制/转码。

## 6. 测试

- `test_image_gen.py`：optimize_image 尺寸/格式、store_image 返回 webp、category 旧后缀清理、apply_category_cover 幂等与不覆盖个性化封面。
- `test_admin_content_ai.py`（或新 `test_admin_covers.py`）：/admin/covers 结构、apply-category-defaults 计数、单日套用、category 上传、generate 503/任务、上传类型校验。
- `tests/test_oss.py` 不变。
- web：`tests/ux-fixes.spec.ts` 或新 spec：Admin 封面页渲染大类与每日缩略图（mock 路由）、缩略图为 link（target=_blank）、DayEditor 无图时显示大类默认徽标；build/lint。