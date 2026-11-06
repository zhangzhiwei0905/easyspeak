# Implement — 执行计划

## Step 1 后端：压缩与缓存

- [ ] `backend/requirements.txt` 加 `Pillow`
- [ ] `image_gen.py`：`optimize_image`；`store_image` 统一压缩；category 旧后缀清理；`category_image_bytes`；`apply_category_cover`
- [ ] `daily.py`：OSS 代理字节 + 1 年 immutable 缓存（每日图与大类图）
- 验证：`pytest tests/test_image_gen.py`

## Step 2 后端：管理端封面 API

- [ ] `gen_jobs.start_category_image_job`
- [ ] `admin.py`：GET `/covers`、POST `/covers/apply-category-defaults`、POST `/covers/category/{category}/generate|upload`、POST `/content/day/{target}/image/category`
- [ ] `schemas/admin.py`：封面相关响应模型
- 验证：新增/扩展 pytest 用例

## Step 3 后端：重压缩 CLI

- [ ] `generate_theme_fallbacks.py` 增加 `--recompress`（categories + daily 内容转码）
- 验证：本地 sqlite + tempdir 冒烟；服务器执行

## Step 4 前端：封面素材页 + DayEditor

- [ ] `types/admin.ts`、`Admin.tsx`（新 tab + AdminCoversPanel）
- [ ] `DayEditor`：有效封面预览（可点击）、大类默认徽标、套用按钮
- [ ] `admin.css`：素材页样式
- 验证：`npm run build`、`npm run lint`、Playwright

## Step 5 质量检查

- [ ] 后端全量 pytest；前端 build/lint/Playwright 全量

## Step 6 部署与数据操作（v0.3.6）

- [ ] DB 备份；`./deploy.sh --backend` 只用于后端？——按上轮教训：静态发布走 `release_web.py pack/prepare/activate`；后端用 deploy.sh --backend 或手动同步后端（deploy.sh 会动 web，本轮改为：`push backend` 用 deploy.sh --backend 后再补一次正式 release_web；或先手工 rsync 后端）。执行时以 release_web 为准。
- [ ] 服务器 `POST /admin/covers/apply-category-defaults`（回填历史已发布内容）
- [ ] 服务器 `--recompress`（10 大类 + 当日封面）
- [ ] 验证：`/daily/image/…` 200 + immutable、单图体积、`/admin/covers` 数据、页面截图

## Step 7 收尾

- [ ] spec、changelog 0.3.6、部署文档、commit、归档、journal