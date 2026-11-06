# Research — 探索结论（2026-11-06）

## 根因定位

### P1 生词本默认选中
- `web/src/pages/Vocab.tsx:81`：`selected = selectedKey === null ? filtered[0] : filtered.find(...)` — 无 `?item=` 参数回退第一条。
- 选择态：行 `is-selected` 类（`experience.css:300`）；桌面 ≥768px 右侧 `vocab-detail-pane` 常驻渲染 selected（`experience.css:479`）；移动端 `detailVisible = selectedKey !== null && !!selected`。
- 小程序无此页面（pages/ 无 vocab，grep 生词/收藏 零命中）。

### P3 未登录可访问 /library
- `web/src/lib/auth.ts:20-23` `isLoggedIn()` 仅查 localStorage token 存在性；`ensureAuth()`（73-83）有 token 即放行，不校验有效性。JWT 有效期 30 天（`backend/app/config.py:38`）。
- `web/src/lib/api.ts:88-93`：401 → silentRelogin 失败 → `clearToken()` + throw AuthError，**不重开登录门**。
- daily 接口公开/可选登录（`daily.py` 多数端点无 user 依赖；`get_optional_user` 仅 today），token 失效后页面照常渲染。
- 登录门 `App.tsx:54 if (gate) return <AccessGate />` 盖住包括 `/admin` 在内的所有路由；`/admin` 路由 80 行仅受 `__MOBILE_BUILD__` 编译常量控制，页面内自有 admin key 门（`Admin.tsx:50,56-71`，localStorage `easyspeak_admin_key` + `X-API-Key` 调 `/admin/ai/config` 校验）。
- token 存储：`easyspeak_token` / `easyspeak_access_code` / `easyspeak_phone`（`api.ts:25-27`）。

### P4 卡片展开影响相邻框
- 展开机制：`VocabularyCard.tsx:53` `{expanded && <div className="vocabulary-card__example-list">}` 文档流内条件渲染；`PhraseCard.tsx:19,27-30` 与 `WordRow.tsx:18,23` 同模式。
- 双列网格：`experience.css:471`（≥768px `.card-grid, .detail-phrases` 2 列）、`experience.css:549`（≥1200px `.word-list-card.grid-words` 2 列）、`base.css:386-402`（≥860px `.card-grid` / `.word-list-card.grid-words` 2 列）、`experience.css:546`（≥768px `.preview-grid` 2 列，已有 `align-items:start`）。
- grid 行高 = 同行两卡最大高度 → 撑开拖动兄弟卡与后续行。
- 使用点：`Detail.tsx:90,99`（detail-phrases / word-list-card grid-words）、`Home.tsx:221,226`（preview-grid / preview-words）、`Vocab.tsx:156-158`（详情面板单列）。

## 生产环境事实（ssh aliyun，~/apps/easyspeak）

- 服务器 env（backend/.env）：DATABASE_URL/JWT/ADMIN_API_KEY/WEB_ACCESS_CODE/ALIYUN_PNS_*/FISH_*/ELEVENLABS_API_KEY+AGENT_ID+API_BASE。**无 ELEVENLABS_IMAGE_***（env 删除无生产影响）、**无 GLM_*/OSS_***。
- `app_settings`（PostgreSQL，docker compose db 服务）：
  - `ai.base_url = https://dashscope.aliyuncs.com/compatible-mode/v1`
  - `ai.model = deepseek-v4.1-flash-1017`
  - `ai.api_key`（35 字符，百炼 sk- key）
  - `ai.temperature = 0.8`、autofill.*、publication.legacy_migrated.v1
- **关键结论**：文本 provider 已是阿里云百炼 compatible-mode，同一 api_key 可直接调 `POST {base_url}/images/generations`（model `wan2.7-image-pro`，官方支持 OpenAI SDK `client.images.generate`，参考 https://help.aliyun.com/zh/model-studio/wan2-7-image-pro 与 https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope）→ 图像配置默认继承 ai.* 即开箱可用。
- wan2.7-image-pro：文生图默认 2K、支持自定义 768*768~4096*4096、宽高比 1:8~8:1；返回图片 URL（24h 有效）；`prompt_extend`/`negative_prompt` 不支持；`thinking_mode` 默认开。兼容模式 size 形如 "2048x2048"（x 分隔）。

## 图像/内容后端现状

- 文本 provider 维护链（要镜像的模式）：`provider.py`（`ai.*` 键、`resolve_provider` DB>env>默认、`get_setting/set_setting` 写 `app_settings` 表 `AppSetting`）→ `admin.py:270-347`（GET/PUT `/admin/ai/config`、POST `/admin/ai/test`）→ web `Admin.tsx:897-1019` AISettingsPanel。配置缓存 30s（`ai_client.py`，`reset_config_cache`）。
- 现有配图（ElevenLabs Flows，生产未启用）：`image_gen.py`（`CATEGORY_SCENES` 10 大类场景、`_STYLE` 风格、`build_prompt`、`_image_type` 魔数、10MiB 上限、`generate_content_image` 主题竞态守卫+条件 UPDATE）；`gen_jobs.py:213-246` `start_image_job`（按 content_id 去重、线程）；`admin.py:372-380` 触发端点（503 文案 ElevenLabs 化）；`daily.py:317-329` 图片服务（可见性检查+文件名正则+1 年缓存）。`main.py:42-55` 幂等加列 `image_path`。
- 大类：无 DB 表。`rotation.py:5-48` 硬编码 10 类（life/travel/work/social/shopping/health/communication/education/entertainment/emergency）+30 天轮换；`daily.py:24-35` `CATEGORY_LABELS`。
- `DailyContent`：`image_path String(255) nullable`、`image_url` property → `/api/v1/daily/image/{id}/{image_path}`。
- 分类兜底 CLI：`deploy/content/generate_theme_fallbacks.py`（ElevenLabs 版，plan-only）；前端 `themeImage.ts`（manifest `themeFallbacks.json` 目前 `{}` → legacy 两张静态图）；`ThemeCover.tsx` sources 数组 + onError 逐级回退。
- 存储纯本地：`DAILY_IMAGE_DIR`（prod `/app/data/daily-images`，docker 卷）。requirements.txt 无 OSS SDK。
- DayEditor：`Admin.tsx:147+`，`generateImage` 按钮（生成/检查配图）；`PUT /content/day/{target}` 主题变更时清 image_path 并排队 image job（admin.py:629-651）。

## forjing OSS 方案（要移植的）

- 零依赖，手写 V1 签名（`src/lib/storage.ts:34-130`）：string-to-sign = `{verb}\n\n{content_type}\n{expires}\n/{bucket}/{key}`，HMAC-SHA1→base64→urlencode；URL `https://{bucket}.{endpoint}/{key}?OSSAccessKeyId=…&Expires=…&Signature=…`。
- env：`OSS_BUCKET=forjing`、`OSS_ENDPOINT=oss-cn-shenzhen.aliyuncs.com`、`OSS_ACCESS_KEY_ID/SECRET`（RAM 子账号仅该桶 Put/Get/Delete）。私有桶，读走签名 URL（默认 1h）。四项齐全才启用 OSS，否则本地。凭据在 forjing `.env.local`（本地可读）。
- easyspeak 复用同桶 + 前缀 `easyspeak/`（后端直传，无浏览器 PUT，无需动桶 CORS）。

## 测试基建

- 后端：unittest/IsolatedAsyncioTestCase + sqlite StaticPool + FastAPI TestClient + mock httpx（`test_image_gen.py` 模式：SimpleNamespace settings + patch get_settings）。pytest 运行。
- web：vite + React19 + react-router 7；`npm run build`（tsc -b）、`oxlint`、Playwright（`tests/*.spec.ts` + fixtures.ts，mock 路由模式）。
