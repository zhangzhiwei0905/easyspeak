# 管理员用户异常日志实施计划

## 0. 开始前门禁

- 用户已评审 `prd.md`、`design.md`、`implement.md`。
- 运行 `python3 ./.trellis/scripts/task.py start 11-10-admin-user-exception-logs`。
- 进入实现前加载 `trellis-before-dev`，读取 backend/frontend 相关规范。

## 1. 数据与事件目录

- [ ] 新增 `backend/app/models/user_exception.py`，定义无外键身份快照、索引和 30 天所需时间字段。
- [ ] 在 `backend/app/models/__init__.py` 注册模型。
- [ ] 新增 `backend/app/utils/user_exception_events.py`：枚举、服务端 route/status 规则、Qwen 错误码、浏览器白名单、metadata 清洗。
- [ ] 抽取共享 `identity_from_openid()`，让管理员用户页和异常快照使用同一账号分类/手机号规则。
- [ ] 新增 `backend/app/schemas/user_exceptions.py`：客户端 batch、管理员列表/详情/健康响应。

验证：

```bash
backend/.venv/bin/python -m pytest backend/tests/test_user_exceptions.py -q
```

## 2. 异步写入、健康与清理

- [ ] 新增 `backend/app/utils/user_exceptions.py`：有界队列、writer loop、批量重试、健康计数、安全入队和 30 天清理。
- [ ] 在 `backend/app/main.py` lifespan 中启动 writer/cleanup task，在退出时 flush/cancel。
- [ ] 保持异常采集 fail-open；写入异常只更新采集健康，不影响原业务返回值。
- [ ] 为 SQLite 和 PostgreSQL 保持同一 SQLAlchemy 查询语义。

验证：

- 用手工测试表覆盖队列满、DB 写失败、恢复后重试。
- 断言 cleanup 前后列表、详情、统计均应用 30 天 cutoff。

## 3. 服务端请求采集

- [ ] 新增 `backend/app/middleware/user_exception.py`。
- [ ] 在 `backend/app/main.py` 注册中间件，增加 `X-Request-ID`，排除 admin/health/client-report 路由。
- [ ] 修改 `get_current_user()` 写入 request identity；保留无身份登录前事件路径。
- [ ] 短信发送/登录端点写入 `request.state.preauth_phone`，仅允许有效 11 位手机号进入脱敏快照。
- [ ] 对常见业务状态和关键路由建立专用错误码；未知普通用户失败使用稳定通用码。
- [ ] 未捕获异常记录 `server.request.unhandled_exception`，响应不暴露异常原文。

验证：

- 422/401/404/409/429 归为 `business`。
- 5xx/未捕获异常归为 `system`。
- 管理员接口、health 和上报接口不进入用户异常表。
- 响应耗时不会因数据库不可用而出现同步写日志延迟。

## 4. 浏览器上报与前端接入

- [ ] 新增 `backend/app/routers/user_exceptions.py`，实现 JWT 校验、批次上限、用户频控、白名单校验和幂等入队。
- [ ] 在 `main.py` 注册 `/api/v1/user-exceptions/client`。
- [ ] 新增 `web/src/lib/userExceptionReporter.ts`：固定 code 类型、60 秒去重、页面异常频控、5 秒批量、keepalive、递归 guard。
- [ ] `main.tsx` 安装页面异常监听器。
- [ ] `qwenConversation.ts` 将麦克风/AudioContext/worklet/WebSocket/overload 异常映射为固定 code；服务端已上报的 relay error 不重复上报。
- [ ] `Conversation.tsx` 映射 ElevenLabs SDK 和用户可见音频失败。
- [ ] `audio.ts` 映射播放失败/自动播放拦截/资源错误。
- [ ] `AppStatus.tsx` 映射 PWA 更新失败。

验证：

- 批量请求中不含 message、token、ticket、手机号或 query string。
- 同页同码 60 秒只上报一次；页面异常 10 次/分钟后停止。
- 无 token、offline、401、网络失败不会产生新的上报。
- 服务端 batch 重试不会产生重复行。

## 5. Qwen Relay 分支错误码

- [ ] 在 `qwen_relay.py` 为 `RelayProtocolError` 增加稳定 code 映射和 phase。
- [ ] 在 `run_relay()` 缓存 user/session/provider 快照。
- [ ] 捕获时安全入队；保留现有用户提示和额度结算流程。
- [ ] 覆盖连接、初始化拒绝、就绪超时、输入/输出/控制/usage/transcript overload、非法帧、非法控制、session rejected 和未分类异常。
- [ ] 上游 event/frame、URL、Authorization 和异常 message 不进入表。

验证：

```bash
backend/.venv/bin/python -m pytest backend/tests/test_qwen_realtime.py -q
```

必须断言至少一个初始化拒绝用例和一个 output overload 用例能通过 admin 数据层读到不同 `error_code`、`session_id` 和用户。

## 6. 管理员 API

- [ ] 在 `backend/app/routers/admin.py` 引入 user-exception schema，新增列表、详情、健康三个接口。
- [ ] health 路由必须定义在 `{event_id}` 动态路由之前。
- [ ] 列表默认 `days=7&kind=system`，最大 30 天，时间倒序。
- [ ] 支持 severity/source/module/q/page/size，返回 system/business 计数。
- [ ] 详情只返回白名单 metadata；损坏 JSON 返回空对象，不抛 500。
- [ ] 复用 `verify_admin`，错误密钥不泄露日志内容。

验证：

```bash
backend/.venv/bin/python -m pytest backend/tests/test_user_exceptions.py backend/tests/test_admin_users.py -q
```

## 7. 管理后台页面

- [ ] `web/src/types/admin.ts` 增加异常事件列表/详情/健康类型。
- [ ] 新增 `web/src/components/AdminUserExceptions.tsx`。
- [ ] `Admin.tsx` tab 联合类型增加 `exceptions`，按钮放在“用户记录”之后。
- [ ] 默认显示最近 7 天 system；支持 30 天及 business/all 切换。
- [ ] 增加健康降级提示、筛选、分页、详情 dialog、空态和刷新。
- [ ] 用户列复用完整 SMS 手机号/其他账号脱敏标签规则；未登录明确显示。
- [ ] 不渲染删除、已读、处理中、已解决按钮。
- [ ] 在 `admin.css` 增加页面样式；小于 780px 改为信息卡布局且无横向溢出。

验证：

- Playwright 在 390px 和 1440px 检查筛选、详情、分页和 no-horizontal-overflow。
- Health 降级时页面有可见但不阻塞查询的提示。

## 8. 更新日志迁移

- [ ] 新增 `web/src/components/ChangelogList.tsx`，以 `APP_CHANGELOG` 为唯一数据源。
- [ ] `Settings.tsx` 删除历史列表，只显示 `LATEST_CHANGELOG.version`。
- [ ] `Admin.tsx` 将“AI 设置”改名“系统设置”，保留现有 AI/Conversation 面板并追加完整日志。
- [ ] 更新 `changelog.spec.ts`：普通用户无 `.changelog-item`；管理员系统设置有完整历史。

验证：

```bash
cd web
npm run lint
npm run build
npm test -- tests/changelog.spec.ts
```

## 9. 前端回归

- [ ] 新增 `web/tests/admin-user-exceptions.spec.ts`。
- [ ] 新增 `web/tests/user-exception-reporter.spec.ts`。
- [ ] 更新 Qwen/Conversation 测试，确认用户文案、重试、停止与结算没有回归。
- [ ] 无 `Unhandled fixture` 路由，测试网络调用可被明确断言。

验证：

```bash
cd web
npm test -- tests/admin-user-exceptions.spec.ts tests/user-exception-reporter.spec.ts
npm test -- tests/qwen-conversation.spec.ts tests/conversation.spec.ts
npm run lint
npm run build
```

最后再跑完整 `npm test`。

## 10. 后端完整回归

```bash
backend/.venv/bin/python -m pytest backend/tests -q
```

重点额外覆盖：

- `test_admin_users.py` 删除用户后异常日志仍存在。
- `test_qwen_realtime.py` 错误码与秘密不落库。
- `test_admin_content_ai.py` 与 `test_publication_quality.py` 证明管理员鉴权和现有后台无回归。

## 11. 发布与文档

- [ ] 查询 live `/api/v1/health`，按“新用户能力”将 `APP_VERSION` 升 MINOR 并重置 PATCH。
- [ ] 在 `web/src/lib/changelog.ts` 顶部添加匹配版本、真实激活时间（部署后校正）与变更摘要。
- [ ] 新建 `docs/deployments/YYYY-MM-DD-admin-user-exception-logs.md`。
- [ ] 执行完整后端发布，确保新表和 API 生效。
- [ ] 验证 live health 新版本。
- [ ] 用管理员密钥打开“用户异常”，确认默认 7 天 system、详情、健康接口。
- [ ] 用普通设置页确认只显示版本号；管理员“系统设置”确认完整日志。
- [ ] 在 PostgreSQL 线上环境确认建表与索引，不使用仅 SQLite 验证替代。

## 12. 质量门禁与提交

- [ ] 运行 `python3 ./.trellis/scripts/get_context.py --mode packages` 并加载最终全量相关 spec。
- [ ] 运行 `python3 ./.trellis/scripts/task.py validate 11-10-admin-user-exception-logs`。
- [ ] 运行前后端 lint、typecheck、build、目标 Playwright 和完整后端测试。
- [ ] 检查 `git diff`，确认没有采集原始音频、转写、JWT、ticket、访问码或上游原文。
- [ ] 运行 `trellis-update-spec`，把统一异常事件、无外键快照、fail-open 队列和 30 天保留契约写回项目 spec。
- [ ] 按工作提交 → 部署记录/归档 → journal 的顺序完成 commit，不 amend、不 push。

## 风险与回滚点

| 风险 | 控制 | 回滚 |
| --- | --- | --- |
| 中间件异常影响业务 | 入队 fail-open，捕获所有日志错误 | 移除中间件注册，保留新表无害 |
| 日志表快速增长 | 30 天 cutoff、批量清理、默认 7 天查询 | 临时收紧查询窗口并检查 writer |
| 浏览器刷量 | 客户端去重/频控 + 服务端 30 条/分钟 | 禁用客户端上报路由，服务端采集继续 |
| 敏感上游数据落库 | 固定 reason/code、metadata 白名单、无原始 body | 停止 writer，保留本地安全摘要 |
| Qwen 采集拖慢 relay | O(1) 入队，独立 writer | 关闭 relay 异常入队，保留 logger warning |
| 用户误以为删除用户会删日志 | 管理页不提供删除；PRD 明确 30 天保留 | 仅由保留任务删除 |
