# Design — 四项优化技术方案

## 总览

| # | 需求 | 改动面 |
|---|---|---|
| P1 | 生词本去默认选中 | `web/src/pages/Vocab.tsx` + `experience.css` 空态样式 |
| P2 | 生图模型维护 + 封面 + OSS | 后端 `provider.py`/`image_gen.py`/新 `oss.py`/`admin.py`/`daily.py`/`gen_jobs.py`/`config.py`/`schemas`；web `Admin.tsx`/`types/admin.ts`/`themeImage.ts`；部署脚本 |
| P3 | 登录拦截 | `web/src/lib/auth.ts`/`api.ts`/`App.tsx`；后端 `auth.py` 新增 `GET /auth/me` |
| P4 | 卡片展开零位移 | `web/src/components/VocabularyCard.tsx` + `experience.css` |

---

## P1 生词本默认选中

`Vocab.tsx:81` 改为：

```ts
const selected = selectedKey === null ? undefined : filtered.find((item) => rowKeyOf(item) === selectedKey)
```

- 桌面端详情面板（`experience.css:301/479`，≥768px 常驻显示）在 `!selected` 时渲染空态占位块（沿用 `EmptyState` 的视觉语言，文案如「从列表选择一条收藏」+ `YOUR COLLECTION` eyebrow 保留）。
- `detailVisible`（移动端详情态）逻辑不变：`selectedKey !== null && !!selected`。
- 空态出现在 `vocab-layout` 内，桌面端保持双栏骨架；`!filtered.length` 时的整页 EmptyState 分支不受影响。

## P3 登录拦截（先讲，改动小且独立）

### 根因

1. `auth.ts isLoggedIn()` 只查 token 存在性；token 失效（30 天过期/服务端重置/换密钥）后 `ensureAuth()` 直接放行。
2. `api.ts request()` 401 且静默重登失败后仅 `clearToken()`，不触发 `notify(true)`——运行中会话永久裸奔。
3. 登录门是全局覆盖层，也盖住了本应凭 admin key 进入的 `/admin`。

### 方案

**后端** `routers/auth.py` 新增：

```python
@router.get("/me")   # Depends(get_current_user)
→ 200 {"openid": "sms:181****8678"（打码）, "authenticated": true} / 401
```

打码复用 `admin.py _mask_openid` 的手机号打码逻辑（抽到公共处或本地实现，openid 前缀 `sms:`/`web_owner`）。

**前端 `api.ts`**：401 重登失败路径追加回调（沿用 `registerSilentRelogin` 的注入模式避免循环依赖）：

```ts
let onUnauthorized: (() => void) | null = null
export function registerUnauthorized(fn) { onUnauthorized = fn }
// request() 401 && retry && silentRelogin 失败后：
storage.clearToken(); onUnauthorized?.(); throw new AuthError()
```

**前端 `auth.ts`**：

```ts
registerUnauthorized(() => notify(true))   // 模块尾部，与 registerSilentRelogin 并列
```

`ensureAuth()` 在有 token 时做一次服务端校验（仅启动一次）：

```ts
if (isLoggedIn()) {
  try { await api.get('/auth/me'); return true }
  catch (e) {
    if (e instanceof ApiError && e.status === 0) return true   // 网络失败：PWA 容忍放行
    // 401（AuthError 或 ApiError 401）→ 走下方静默重登/开门逻辑
  }
}
// 现有 no-token 流程：silentRelogin 或 notify(true)
```

注意：`/auth/me` 401 会先被 `request()` 拦截做 silentRelogin（access code 场景）→ 失败则 `onUnauthorized`（notify(true)）+ throw AuthError。`ensureAuth` 捕获后直接返回 false 即可，门已开。ApiError status 0 = 网络失败 → 放行（离线容忍）。

**前端 `App.tsx`**：

```ts
const isAdminPath = location.pathname.startsWith('/admin')
if (gate && !isAdminPath) return <AccessGate />
```

`/admin` 路由本就在 Routes 内（web 构建），gate 开着也能渲染 Admin 页（Admin 自带 admin key 门）。从 `/admin` 前往其他路由 → 登录门出现。

**边界**：
- 启动时 `/auth/me` 网络失败 → 放行，与离线 PWA 行为一致；后续真实请求 401 仍会触发重开门。
- miniprogram / native 壳不经过这层（native 用 Capacitor 镜像存储，同样逻辑生效）。

## P4 卡片例句展开

### 方案：双列上下文中例句列表改为覆盖式浮层（纯 CSS + 一个 class）

`VocabularyCard.tsx` article 增加状态类：

```tsx
<article className={`vocabulary-card ${kind === 'phrase' ? 'phrase-card' : 'word-row'}${expanded ? ' is-expanded' : ''}`}>
```

`experience.css`（移动优先层，引用顺序在 base.css 之后，同特异性时胜出）：

```css
/* 例句区成为浮层锚点；展开的卡片提层，浮层盖住后续 grid 行 */
@media (min-width: 768px) {
  .detail-phrases .vocabulary-card.is-expanded,
  .preview-grid .vocabulary-card.is-expanded,
  .card-grid .vocabulary-card.is-expanded {
    position: relative;
    z-index: 30;
  }
  .detail-phrases .vocabulary-card__examples,
  .preview-grid .vocabulary-card__examples,
  .card-grid .vocabulary-card__examples { position: relative; }

  .detail-phrases .vocabulary-card__example-list,
  .preview-grid .vocabulary-card__example-list,
  .card-grid .vocabulary-card__example-list {
    position: absolute;
    top: 100%; left: 0; right: 0;
    margin-top: 8px;
    background: var(--color-bg-card, #fff);
    border: 1px solid var(--color-border);
    border-radius: 14px;
    box-shadow: 0 18px 40px rgba(15, 23, 42, .14);
    padding: 14px 16px;
    max-height: min(360px, 48vh);
    overflow-y: auto;
  }
}
/* 单词区双列从 860px 起（base.css @860 / experience.css @1200 同为双列区间） */
@media (min-width: 860px) {
  .word-list-card.grid-words .vocabulary-card.is-expanded { position: relative; z-index: 30; }
  .word-list-card.grid-words .vocabulary-card__examples { position: relative; }
  .word-list-card.grid-words .vocabulary-card__example-list {
    position: absolute; top: 100%; left: 0; right: 0;
    /* 同上视觉 */
  }
}
```

要点：
- 浮层锚在 `.vocabulary-card__examples`（例句标题行保留在卡内文档流，`min-height:48px` 不变），列表绝对定位挂到卡片下缘外——卡片自身高度完全不变 → grid 行高不变 → 相邻框与后续行零位移。
- `.vocabulary-card` 需有背景色/圆角承接浮层视觉（卡片本身已有卡片底样式；浮层底色用页面卡片 token，暗色主题用现有变量，补 `html[data-theme='dark']` 阴影/边框适配）。
- 展开卡片 `z-index:30` + `position:relative`：浮层绘制在后续兄弟卡片之上（后续卡片默认无 z-index）。
- 超长例句列表 `max-height + overflow-y:auto` 防溢出视口。
- 单列上下文（`.vocab-detail-pane`、<768px 全部、单词区 <860px）不命中这些选择器，维持文档流内展开。
- 无 JS 布局计算、无 portal；展开/收起按钮（aria-expanded）行为与 focus 不变。

## P2 生图模型 + 封面 + OSS（核心）

### 2.1 图像 provider 配置（镜像文本 provider 模式）

`provider.py` 扩展（同文件，复用 `get_setting/set_setting/_stored_settings/pick`）：

```
键：image.base_url / image.api_key / image.model / image.size / image.enabled
env：IMAGE_API_BASE / IMAGE_API_KEY / IMAGE_MODEL / IMAGE_SIZE / IMAGE_ENABLED
默认：base_url、api_key 继承 resolve_provider(db) 的对应值（source 标 "inherit"）
      model 默认 "wan2.7-image-pro"（source "default"）
      size 默认 ""（不传参，用模型默认分辨率；可填 "1792x1024" 等）
      enabled 默认 False（opt-in 计费，DB "true"/"false" 覆盖）
```

`ImageProviderConfig(base_url, api_key, model, size, enabled, sources)`；`resolve_image_provider(db)`。`app_settings` 查询键集合并入 `_PROVIDER_KEYS`（改名为配置键集合，供 `_stored_settings`）。

**启用判定** `image_generation_enabled(db)` = `enabled and api_key 非空`。

`config.py` 新增上述 5 个 env（`IMAGE_ENABLED: bool = False`），删除 `ELEVENLABS_IMAGE_*` 5 项与 `DAILY_IMAGE_DIR` 保留（本地存储仍用）。`.env.example` 同步：删 ElevenLabs image 段，加 image 段说明。**兼容性**：生产 env 里没有 ELEVENLABS_IMAGE_*（已确认服务器 .env 只有 key/agent/base），删除无影响。

### 2.2 图像生成（替换 ElevenLabs Flows 为 OpenAI 兼容 images API）

`image_gen.py` 重写生成路径，保留安全护栏与风格资产：

- 保留：`CATEGORY_SCENES`、`_STYLE`、`build_prompt`、`theme_fingerprint`、`_image_type`（魔数嗅探）、`MAX_IMAGE_BYTES`、`generate_content_image` 的主题竞态守卫与条件 UPDATE。
- 新 `generate_image(prompt, cfg: ImageProviderConfig) -> (bytes, media_type)`：
  - `POST {cfg.base_url}/images/generations`，body `{model, prompt, n:1}` + `size`（非空才传）；Bearer 鉴权；timeout 180s（含内置推理的 wan2.7 可能较慢）。
  - 响应解析：`data[0].url` → 下载（https、无 userinfo、follow_redirects=False、流式 10MiB 上限、魔数校验）；或 `data[0].b64_json` → 解码 + 魔数校验。URL 24h 有效，立即下载转存。
  - 错误统一 `ImageGenerationError`（信息可直接给管理页：HTTP 状态 + body 前 200 字符）。
- 删除：ElevenLabs 任务提交/轮询、模型白名单 `image_request`、下载域白名单（换为 https+无凭证约束）。

### 2.3 OSS 存储（新 `utils/oss.py`，零依赖 V1 签名，移植 forjing `storage.ts`）

`config.py` 新增 `OSS_BUCKET/OSS_ENDPOINT/OSS_ACCESS_KEY_ID/OSS_ACCESS_KEY_SECRET`（默认空；`oss_configured()` = 四项齐全）。

```python
oss_put(key, data, content_type)                 # PUT 签名 URL，失败抛 OssError
oss_get_url(key, expires_sec=3600) -> str        # 签名 GET URL
oss_exists(key) -> bool                          # HEAD（签名），网络错误返回 False
oss_delete(key)                                  # 尽力删除，异常仅记日志
PREFIX = "easyspeak/"                            # daily/ 与 categories/ 两个子目录
签名：V1 query string —— string-to-sign = f"{verb}\n\n{content_type}\n{expires}\n/{bucket}/{key}"
      HMAC-SHA1(secret) → base64 → urlencode；URL = https://{bucket}.{endpoint}/{key}?OSSAccessKeyId=…&Expires=…&Signature=…
```

本地开发（未配 OSS）：全部走本地目录，行为与现状一致。

### 2.4 存储与服务路径

`store_image(data, media_type, *, kind="daily", name=None) -> str`（返回裸文件名，两种模式统一）：

- daily：文件名 sha256 内容寻址 `{sha256}{ext}`；OSS → `easyspeak/daily/{filename}`，本地 → `DAILY_IMAGE_DIR/{filename}`（现状不变）。
- category：确定性文件名 `{category}.png`；OSS → `easyspeak/categories/{category}.png`，本地 → `DAILY_IMAGE_DIR/categories/{category}.png`。

`generate_category_image(db, category) -> bool`：`build_prompt(..., fallback=True)` → 生成 → `store_image(kind="category")`；幂等（已存在即跳过，`oss_exists` / 本地 isfile）。

**服务端点**（`routers/daily.py`）：

- `GET /daily/image/{content_id}/{filename}`（现有）：本地文件优先 FileResponse（1 年缓存，不变）；否则 `oss_configured()` → `oss_exists` 确认后 `RedirectResponse(oss_get_url, 302)` + `Cache-Control: public, max-age=600`（签名 1h，重定向缓存 10min）；否则 404。
- `GET /daily/category-image/{category}`（新，公开）：category ∈ 10 个合法键；本地 `categories/{category}.png` 优先（1 年缓存）；否则 OSS 302；否则 404。无可见性判定（通用素材）。

**前端兜底链**（`themeImage.ts`）：

```ts
themeImage(theme, category)  // 无 imageUrl 分支：
  → fallbacks[category]（本地 manifest，保留）
  → `${API_BASE}/daily/category-image/${category}`（新增）
legacyThemeImage 不变；ThemeCover sources 数组天然支持 onError 逐级回退，把端点插到 manifest 之后、legacy 之前。
```

### 2.5 管理端（admin API + UI）

**`routers/admin.py`**：

- `GET/PUT /admin/ai/config` 扩展返回/接受 `image_base_url/image_api_key/image_model/image_size/image_enabled`（PUT 空串=清除覆盖回退继承/env；`image_enabled` 传 bool 存 "true"/"false"，空串清除）。
- `POST /admin/ai/image-test`（新）：用已保存或临时配置真实生成一张 128px 级小图（prompt 固定极短），返回 `{ok, model, latency_ms, error}`；错误信息透传 `ImageGenerationError`。
- `POST /admin/content/day/{target}/image`（现有）：`start_image_job` 返回 None 时 503 文案改为「主题配图未启用，请在后台 AI 设置打开图像生成开关」。
- `POST /admin/content/day/{target}/image/upload`（新，multipart `file`）：校验 content-type ∈ png/jpeg/webp、≤10MiB、魔数嗅探；`store_image(kind="daily")` → 条件 UPDATE `image_path`（不校验主题指纹——人工上传是明确意图）；返回新 `image_url`。

**`gen_jobs.start_image_job`**：`resolve_image_provider(db)` 取 model 记入 job snapshot；enabled 检查用新函数；文案去 ElevenLabs 化。

**web `Admin.tsx`**：

- `AISettingsPanel` 新增卡片「图像生成（OpenAI 兼容 /images/generations）」：Base URL / 模型名（placeholder `wan2.7-image-pro`）/ API Key（placeholder「留空跟随文本模型」）/ 尺寸 / 启用开关 + 「测试生图（生成一张，产生少量费用）」按钮 + source 标签（含 inherit）。
- `DayEditor` 头部按钮区：现有「生成/检查配图」旁加「上传配图」（隐藏 file input → multipart 上传 → refresh）；头部展示当前封面缩略图（`day.image_url`，无则显示「兜底：大类默认图」提示）。
- `types/admin.ts`、`adminApi.ts` 补类型与 multipart helper。

### 2.6 大类默认图生成 CLI

`deploy/content/generate_theme_fallbacks.py` 重写为走新 provider + 新存储：

- `--check`：列出 10 大类与图片就绪状态（本地/OSS/缺失），只读。
- `--generate [--only life,travel]`：显式授权付费生成；逐类 `generate_category_image`；需要 DB 会话（读 `app_settings` 里 image.* 配置）与 OSS env。可 `python -m` 直连本地 DB 跑，也可在服务器容器内跑。

### 2.7 数据流（生成 → 存储 → 展示）

```
管理页/CLI/主题变更
  → resolve_image_provider(db)（DB image.* > env IMAGE_* > 继承 ai.* + 默认 wan2.7-image-pro）
  → POST {base_url}/images/generations {model, prompt, n:1, size?}
  → 下载/解码 bytes（魔数嗅探 + 10MiB 上限）
  → store_image：OSS 模式 → easyspeak/{daily|categories}/…；本地模式 → DAILY_IMAGE_DIR[/categories]
  → DailyContent.image_path = 裸文件名（daily）
  → 展示：/daily/image/…（本地优先，否则 302 签名 URL）；无每日图 → /daily/category-image/{cat} → manifest → legacy
```

### 2.8 部署与环境

- 服务器 `backend/.env` 追加 4 个 OSS_*（值取自 forjing `.env.local`，同 RAM 子账号仅授 forjing 桶权限，`easyspeak/` 前缀在该桶内）；`IMAGE_ENABLED` 不写 env，走后台开关（DB）。
- 桶 CORS 无需变更（后端直传，不经浏览器 PUT；<img> 加载签名 URL 不受 CORS 约束）。
- 回滚：后台关 `image.enabled` 即停所有生成；OSS 对象独立于应用卷，删库不影响对象；前端兜底链保证无图时不空白。

### 2.9 兼容性

- `image_path` 语义不变（裸文件名）；旧数据（本地卷）继续被本地优先规则命中。
- `ELEVENLABS_IMAGE_*` env 从 Settings 删除；生产/本地 .env 均未设置这些键（已确认），.env.example 同步清理。
- `/daily/image/…` 响应从「仅 FileResponse」变为「FileResponse 或 302」，消费方（web `<img>`、小程序 image 组件、原生壳）均跟随重定向。
- spec `theme-images.md` 记载的 ElevenLabs 流程作废，Phase 3 更新 spec。

---

## 测试策略

- 后端 pytest（sqlite）：`test_image_gen.py` 重写（mock images endpoint url/b64 两路、enabled 继承、竞态守卫回归）；新增 `test_oss.py`（签名向量已知期望值、oss_configured、key 布局）；`test_admin_content_ai.py` 扩展 image 配置读写/继承/image-test 503 分支；`test_auth_me.py`（/auth/me 打码）；daily 图 302/本地优先分支。
- 前端：`npm run build`（tsc 严格）+ `oxlint` + Playwright（沿用现有 spec 模式与 fixtures）：vocab 默认无选中、卡片浮层类/样式断言、登录门（注入失效 token 访问 /library 应见 gate；/admin 不被 gate 遮挡）。
- 部署后线上验证：`--check`、生成 10 大类图 + 当日封面、curl 端点 302/缓存头、web 端目视截图。
