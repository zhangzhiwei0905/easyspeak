# Implement — 执行计划

按依赖顺序执行；每个 Step 结束跑对应验证。P1/P3/P4 相互独立可先行，P2 后端 → 前端 → CLI。

## Step 1 — P3 登录拦截（web + 后端）

- [ ] `backend/app/routers/auth.py`：新增 `GET /auth/me`（`get_current_user`，openid 打码）
- [ ] `web/src/lib/api.ts`：`registerUnauthorized` 注入点；401 重登失败后调用
- [ ] `web/src/lib/auth.ts`：注册 `notify(true)` 回调；`ensureAuth()` 有 token 时先 `/auth/me` 校验（status 0 网络错误放行，401 走既有 silentRelogin/开门流）
- [ ] `web/src/App.tsx`：`gate && !location.pathname.startsWith('/admin')` 才渲染 AccessGate
- 验证：`cd backend && python -m pytest tests/test_auth_me.py -q`；`cd web && npm run build`；Playwright 注入失效 token 访问 `/library` 出现登录门、`/admin` 不被遮挡

## Step 2 — P1 生词本默认选中

- [ ] `web/src/pages/Vocab.tsx`：`selected` 去掉 `filtered[0]` 回退；详情面板 `!selected` 空态占位
- [ ] `web/src/styles/experience.css`：空态占位样式（复用 EmptyState 视觉）
- 验证：`npm run build`；Playwright `/vocab`（有收藏 fixture）默认无 `is-selected` 行、详情面板空态；`?item=` 选中正常

## Step 3 — P4 卡片浮层展开

- [ ] `web/src/components/VocabularyCard.tsx`：article 追加 `is-expanded` 类
- [ ] `web/src/styles/experience.css`：768px（detail-phrases/preview-grid/card-grid）与 860px（word-list-card.grid-words）浮层规则 + dark 主题适配
- 验证：`npm run build` + `npm run lint`；Playwright 1440px 视口：展开第一张卡断言兄弟卡片 `getBoundingClientRect` 不变、浮层类存在；375px 视口保持文档流展开

## Step 4 — P2 后端：配置与生成

- [ ] `backend/app/config.py`：+IMAGE_* 5 项、+OSS_* 4 项；删 `ELEVENLABS_IMAGE_*`；保留 `DAILY_IMAGE_DIR`
- [ ] `backend/app/utils/provider.py`：image.* 键、`ImageProviderConfig`、`resolve_image_provider`（继承 ai.*，enabled 解析）
- [ ] `backend/app/utils/oss.py`：V1 签名 + put/get_url/exists/delete + `oss_configured`
- [ ] `backend/app/utils/image_gen.py`：`generate_image(prompt, cfg)`（images/generations，url/b64 双路）、`store_image(kind, name)`（OSS/本地双模式）、`generate_category_image`、`image_generation_enabled(db)`；删 ElevenLabs 任务流
- [ ] `backend/app/utils/gen_jobs.py`：`start_image_job` 用新配置/文案
- [ ] `backend/app/routers/daily.py`：image 端点本地优先 + OSS 302；新增 `/daily/category-image/{category}`
- [ ] `backend/app/routers/admin.py` + `schemas/admin.py`：ai/config 图像字段、`/admin/ai/image-test`、`/admin/content/day/{target}/image/upload`（multipart）
- [ ] `backend/.env.example`：env 文档同步
- 验证：`cd backend && python -m pytest tests/ -q`（更新 test_image_gen.py、新增 test_oss.py/test_auth_me.py、扩展 test_admin_content_ai.py）

## Step 5 — P2 前端：管理页与兜底链

- [ ] `web/src/types/admin.ts` + `src/lib/adminApi.ts`：图像配置类型、multipart 上传
- [ ] `web/src/pages/Admin.tsx`：AISettingsPanel 图像卡片（含启用开关/测试生图）；DayEditor 封面缩略图 + 上传按钮
- [ ] `web/src/lib/themeImage.ts`：兜底链插入 `/daily/category-image/{category}`
- 验证：`npm run build` + `npm run lint` + Playwright admin spec（现有 admin.spec.ts / admin-workspace.spec.ts 不回归）

## Step 6 — 大类图 CLI

- [ ] `deploy/content/generate_theme_fallbacks.py` 重写：`--check` / `--generate [--only …]`，走 provider+新存储
- 验证：本地 sqlite + 临时目录跑 `--check`（无网络生成为零）；`--generate` 在 Step 8 服务器上真跑

## Step 7 — 质量检查（全量）

- [ ] `cd backend && python -m pytest tests/ -q` 全绿
- [ ] `cd web && npm run build && npm run lint && npx playwright test` 全绿
- [ ] 手动过一遍关键页面（Playwright trace/截图）

## Step 8 — 部署与实际生成（服务器 aliyun）

- [ ] 服务器 `backend/.env` 追加 OSS_* 4 项（值取自 forjing `.env.local`）
- [ ] 按仓库既有发布脚本部署后端 + web（先看 journal 里上个任务的发布方式）
- [ ] 管理端 `PUT /admin/ai/config` 打开 `image_enabled`（DB 覆盖，不动 env）
- [ ] `POST /admin/ai/image-test` 验证 wan2.7-image-pro 连通；失败则按错误调整 size 默认值
- [ ] 服务器跑 `generate_theme_fallbacks.py --generate`（10 张大类图）
- [ ] `POST /admin/content/day/{当日}/image` 生成当日封面
- [ ] 验证：curl 大类/每日图端点（302 到 OSS 签名 URL、缓存头）；web 首页/内容库/详情页截图目视
- 回滚点：关 `image_enabled` 即停生成；OSS 对象独立无副作用；web 端发布脚本可回滚

## Step 9 — 收尾

- [ ] 更新 `.trellis/spec/backend/theme-images.md`（ElevenLabs → OpenAI 兼容 provider + OSS + opt-in 开关）
- [ ] 前端 spec 如有卡片/登录相关指南需补充（`web-experience.md`）
- [ ] git commit（按仓库惯例分逻辑提交）
