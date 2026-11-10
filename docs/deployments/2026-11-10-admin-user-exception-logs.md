# 用户异常诊断与更新日志迁移发布 — 0.9.0 — 20261110-151909

Date: 2026-11-10 15:19:09 Asia/Shanghai

## 发布范围

- 用户已明确授权部署、提交并归档本任务。
- API 与 Web 版本 `0.9.0` 已上线。API 容器实际激活时刻为
  **2026-11-10 15:19:09 Asia/Shanghai**，`StartedAt` 为
  `2026-11-10T07:19:09.916237555Z`。
- 首次规范 Web 发布为 `20261110-151909`。发布后复核发现旧浏览器缺少
  `crypto.randomUUID()` 时的客户端回退值不是合法 UUID，会触发上报接口
  `422`；修复后使用同版本 Web 修正发布 `20261110-152218`。这是当前版本的
  静态修正，不新增后端版本。
- 管理后台新增只读“用户异常”，采集普通用户可识别的 HTTP、Qwen Relay、
  麦克风、音频、WebSocket、PWA 和页面异常。默认展示最近 7 天 `system`，
  支持 30 天、`business` 和全部异常，以及筛选、分页和安全详情。
- 异常日志保存 30 天；身份为无外键快照，删除测试用户不会删除日志。
  采集写入为 fail-open 的有界异步队列，队列满、数据库写入失败或健康降级
  不会改变原业务结果。
- 普通用户设置页只显示当前版本号；完整更新日志迁入管理员“系统设置”。

## 数据与接口

- 新增 `user_exception_logs` 表，含事件幂等键、发生/接收时间、用户身份快照、
  来源、模块、分类、级别、稳定错误码、请求/会话关联和安全 metadata。
- PostgreSQL 已确认存在表及以下索引：
  `ix_user_exception_code_time`、`ix_user_exception_kind_severity_time`、
  `ix_user_exception_logs_error_code`、`ix_user_exception_logs_event_id`、
  `ix_user_exception_logs_occurred_at`、`ix_user_exception_logs_user_id`、
  `ix_user_exception_source_module_time`、`ix_user_exception_user_time`。
- 新增 `POST /api/v1/user-exceptions/client`，只接受固定浏览器事件码和
  白名单 metadata；每批最多 20 条，每用户每分钟最多 30 条。
- 新增管理员接口：
  `GET /api/v1/admin/user-exceptions`、
  `GET /api/v1/admin/user-exceptions/health`、
  `GET /api/v1/admin/user-exceptions/{event_id}`。
  三者均使用现有 `X-API-Key` 鉴权，不提供删除、已读或处置状态。
- 本次只做纯增量建表，不修改已有业务表。旧版 API 可以忽略新表；应用回滚
  不需要 schema downgrade。

## 产物与回滚

- 当前 API 镜像：
  `sha256:cbdfc26742057b5821091519ae9aa96ffc49b0924969ab69e7833eaf197246a4`。
- 上一版 `0.8.0` API 镜像仍保留：
  `sha256:d34075a4533669f2a1669895d4bf711459dcdf03a82b96f3da1d8d8f411601f8`。
- 部署前环境备份：
  `/home/zhangzhiwei/apps/easyspeak/backups/env-20261110-151843`。
- 受保护发布快照：
  `/home/zhangzhiwei/apps/easyspeak/backups/admin-user-exception-0.9.0-20261110-152218`，
  包含 `backend.env` 和当前 PostgreSQL 逻辑备份 `easyspeak.sql.gz`，目录与文件
  权限已收紧；密钥和数据未进入仓库或发布包。
- 首次 Web 发布：
  `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-151909`。
  归档 SHA-256：
  `f7d8aa571ecbd5fa45f79c3d22843daa08e9afc8e8640664db0c20bd0a48ce8d`。
- 当前 Web 修正发布：
  `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-152218`。
  归档 SHA-256：
  `a920449b2933ea32f0fd0f9872c45e492230f3f6e8311dbfaf47b960448f7f39`；
  `index.html` SHA-256：
  `8de126d25b5b008e2800e1f96cebad43633bcd5646da255a2b5fc8d90078f297`。
- Web 修正回滚目录：
  `/home/zhangzhiwei/apps/easyspeak/releases/web-rollback-20261110-152218`。
- `deploy.sh --backend` 会原地覆盖当前 Web 符号链接目标，因此本次之后若要回到
  精确的 `0.8.0` Web，应从 `4f1d37c` + `f9128b7` 重新构建并通过
  `release_web.py` 原子发布，而不是依赖已经被覆盖的旧目录。

## 发布前检查

- 部署前 SSH 查询活动 AI 对话租约为 `0`，未强制终止真实用户会话。
- 远程 `.env` 仅将 `APP_VERSION` 从 `0.8.0` 更新为 `0.9.0`，其他配置保持不变；
  原文件已备份且权限为 `600`。
- 完整后端回归：`339 passed`。
- 完整 Playwright 回归：`386 passed`。
- Web lint 与生产构建通过；仅保留既有的大 chunk advisory。
- 发布前 `git diff --check` 通过。

## 上线验证

- 本地与服务器 `GET /api/v1/health` 均返回
  `{"status":"ok","version":"0.9.0"}`。
- PostgreSQL 中 `user_exception_logs` 已建表，初始记录数为 `0`，索引齐全。
- 管理员异常列表默认请求返回 `200`；健康接口返回
  `ok`、队列 `0`、失败批次 `0`、丢弃 `0`。
- 公共首页与发布目录 `index.html` 的 SHA-256 一致：
  `8de126d25b5b008e2800e1f96cebad43633bcd5646da255a2b5fc8d90078f297`。
- 版本修正后再次运行 changelog、普通设置与管理员完整日志测试：
  `11 passed`（7 个 changelog、4 个浏览器上报）。
- 最终修复后 Web lint 与 build 再次通过。

## 已知边界与后续

- 完整 Playwright 在最终 UUID 回退小修复之前执行；修复后执行了相关
  11 项浏览器测试及 lint/build。没有用该修复重跑全部 386 项。
- 浏览器上报只覆盖固定、可稳定识别的错误，不采集 console 原文、任意异常
  文本、完整堆栈、音频、转写、token、ticket 或上游响应。
- 日志保留窗口为事件发生时间起 30 天；清理任务启动时执行一次，之后每 6 小时
  执行。查询侧仍对同一 cutoff 过滤，避免清理延迟暴露过期记录。
