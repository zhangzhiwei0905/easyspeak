# 管理后台用户、兑换码与封面增强发布 — 0.8.0 — 20261110-114450

## 发布范围

- 用户已明确授权本次部署、提交和任务归档。
- 功能提交：`4f1d37c501bcbef6713596aacb4700b313a64d70`（`feat(admin): enhance user redeem and cover management`）。
- 发布准备提交：`f9128b7965cd8ae5325e31c171f5623cd16ceb74`（`chore(release): prepare v0.8.0`）。
- 后端与 Web 版本 `0.8.0` 已上线。API 实际激活时刻为 **2026-11-10 11:44:50 Asia/Shanghai**，容器 `StartedAt` 为 `2026-11-10T03:44:50.596353183Z`。
- 公开 API 与站点健康检查均返回 `{"status":"ok","version":"0.8.0"}`。

## 已发布行为

- 管理后台用户列表展示 SMS 用户完整手机号、账号类型和 AI 语音剩余时长。
- 管理员可在二次确认后事务性删除测试用户及其关联学习数据；仍被进行中对话或启动尝试引用的用户会被拒绝删除。
- 用户删除会保留其使用过的兑换码，仅清空 `used_by`，并保留批次、分钟数、`used_at` 等核销审计信息。
- 管理员可删除未使用兑换码。列表只暴露不可逆 HMAC `delete_ref`；已使用兑换码返回 409，明文仍只在生成时展示。
- 封面总览先返回缓存快照和 `ready` / `missing` / `loading` 状态，再后台预热分类探测，不再等待全量 OSS 检查。
- 分类封面与每日封面可在当前管理页打开可访问的原图预览，支持关闭按钮、Escape、遮罩关闭和焦点回归，不改变路由或打开新标签页。

## 产物与回滚

- 发布批次：`20261110-114450`。
- 部署前备份：`/home/zhangzhiwei/apps/easyspeak/backups/admin-0.8.0-20261110-114406`。包含受保护的 `.env`、PostgreSQL dump、上一版镜像、Web 元数据和部署状态；密钥未进入仓库或发布包。
- 新 API 镜像：`sha256:d34075a4533669f2a1669895d4bf711459dcdf03a82b96f3da1d8d8f411601f8`。
- 回滚 API 镜像：`sha256:1004b8d966b9359860b870db9d47de0863a50ce73c97736710aafe890deece58`。
- 线上 Web：`/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-114450`。
- Web 上传包：`/home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-web-20261110-114450`；本地副本为 `/private/tmp/easyspeak-upload-web-20261110-114450`。
- Web 回滚目录：`/home/zhangzhiwei/apps/easyspeak/releases/web-rollback-20261110-114450`。
- 上一版 Web：`/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-105515`。
- Web 归档 SHA-256：`d2964efbb114c474e0f8c7650ffe0ab95d63ccfe008134e02d1b4af9b29fb48c`。
- 新 `index.html` SHA-256：`1e7d3ca6a593365117f3e3cb48d6dd1840275a8c6f3f8f072df6f81d9dd6cd92`。
- 旧 `index.html` SHA-256：`6e9db6466788f529cd69a1e651df887a2cceb71e1dad9dd15cb803ba20d3dd2d`。

部署前确认活动对话租约为 `0|0`，未强制终止真实用户会话。API 激活后再次执行健康检查；Web 通过 `prepare` 与原子 `activate` 切换，旧哈希资源和回滚目录均保留。

## 数据与外部调用

- 本次没有数据库结构迁移；备份仍用于故障恢复，不应在存在新用户写入时盲目恢复旧数据库。
- 发布和公开验收没有发送短信、连接语音供应商、发起付费调用或更改课程发布状态。
- 公开验收报告记录生产写操作 `0`、付费调用 `0`，使用真实部署 bundle 和隔离的模拟认证 API。

## 验证

- 合并后端定向测试：**101 passed**。
- 管理后台 Playwright：**24 passed**。
- 更新日志测试：**6 passed**。
- Web lint 与生产构建通过；构建仅保留既有 chunk-size advisory。
- 公网发布验收脚本通过：92 个清单资源、390px 与 1440px 两种宽度、健康与鉴权检查通过，页面错误 `0`。
- `design/` 在发布时没有未提交变化，本次未夹带设计文件。

## 回滚

若要回滚，恢复备份中的上一版 API 镜像和后端环境，排空活动对话后重建 API；再将 Web 符号链接原子切回 `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-105515`，或使用同批次 `web-rollback-20261110-114450`。数据库结构未变化，不需要为应用回滚执行 schema downgrade。
