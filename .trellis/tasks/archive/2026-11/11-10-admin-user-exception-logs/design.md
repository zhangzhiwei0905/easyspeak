# 管理员用户异常日志技术设计

## 1. 目标与边界

本设计把“普通用户异常”做成一棵独立于业务数据的只读时间线：

- 记录已进入产品后的服务端请求失败、AI 实时对话失败，以及浏览器能稳定识别的客户端失败。
- 管理员通过独立“用户异常”页签筛选、分页并查看安全详情。
- 普通用户设置页只保留当前版本号；完整更新日志迁入管理员“系统设置”。
- 不采集管理员操作、任意控制台文本、原始 request/response body、音频、转写、提示词、token 或 ticket。
- 异常采集是旁路能力：写入失败只能让采集健康状态降级，不能让原业务失败或增加明显延迟。

## 2. 架构边界

```text
HTTP request
  -> FastAPI user-exception middleware
       -> in-memory bounded queue
            -> writer loop -> user_exception_logs

Qwen relay
  -> typed RelayProtocolError(code, phase)
       -> bounded queue -> user_exception_logs

Browser fixed failure
  -> fixed event catalog + local dedupe/frequency budget
       -> POST /api/v1/user-exceptions/client
            -> validate/rate-limit/enqueue -> user_exception_logs

Admin
  -> X-API-Key
       -> GET /api/v1/admin/user-exceptions
       -> GET /api/v1/admin/user-exceptions/health
       -> GET /api/v1/admin/user-exceptions/{event_id}
```

当前后端是单进程 uvicorn，部署在 `backend/Dockerfile`。采集队列和健康计数可以放在进程内存；持久化记录仍在数据库，容器重启不影响已经落库的异常。队列只承担“请求不阻塞”和短时重试，不承担长期存储。

不拆父子任务：事件模型、统一错误码、服务端采集、浏览器上报和管理员查询共享同一契约，拆开会产生多套不兼容的事件结构。

## 3. 数据模型

新增 `backend/app/models/user_exception.py`，并注册到 `app.models`。

表名：`user_exception_logs`。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | 自增主键 | 内部记录 ID |
| `event_id` | `VARCHAR(64)` unique | 幂等键；服务端生成 UUID，浏览器使用客户端 UUID |
| `occurred_at` | `DATETIME` | 服务端确认的发生时间，UTC；所有保留和默认排序依据 |
| `received_at` | `DATETIME` | 入队/接收时间，UTC |
| `user_id` | `VARCHAR(64)` nullable | 已登录时为 openid；删除用户后保留快照；不建外键 |
| `authenticated` | `BOOLEAN` | 是否已确认登录身份 |
| `account_type` | `VARCHAR(16)` | `sms | web | wechat | other | anonymous` |
| `account_label` | `VARCHAR(100)` | 管理员可读的账号标签 |
| `phone` | `VARCHAR(20)` nullable | 仅已登录 SMS 用户完整保存 |
| `source` | `VARCHAR(16)` | `server | browser` |
| `module` | `VARCHAR(32)` | `auth | conversation | learn | review | quiz | daily | favorites | dict | tts | quota | pwa | page | audio` 等 |
| `kind` | `VARCHAR(16)` | `system | business` |
| `severity` | `VARCHAR(16)` | `error | warning | info` |
| `error_code` | `VARCHAR(120)` | 稳定机器码，不使用异常原文 |
| `reason` | `VARCHAR(240)` | 由服务端事件目录生成的固定中文摘要 |
| `request_id` | `VARCHAR(36)` nullable | HTTP 请求关联 ID |
| `session_id` | `VARCHAR(36)` nullable | AI 对话 app session |
| `method` | `VARCHAR(8)` nullable | HTTP method |
| `route` | `VARCHAR(240)` nullable | 路由模板或清理后的页面 path，不含 query/hash |
| `status_code` | `INTEGER` nullable | HTTP 状态码 |
| `app_version` | `VARCHAR(32)` nullable | 后端/前端版本 |
| `client_build` | `VARCHAR(40)` nullable | Web 构建时间 |
| `metadata_json` | `TEXT` | 严格白名单的结构化上下文，最大 4 KiB |

不使用 `users.openid` 外键，因为管理员删除用户后日志必须保留到 30 天到期。身份字段保存事件发生时的快照。

索引：

- `(occurred_at)`：清理和默认排序。
- `(kind, severity, occurred_at)`：默认系统异常视图。
- `(user_id, occurred_at)`：按用户定位。
- `(source, module, occurred_at)`：来源筛选。
- `(error_code, occurred_at)`：按稳定错误码定位。
- `event_id` unique：浏览器批量重试幂等。

建表沿用项目现有方式：导入模型后由 `Base.metadata.create_all()` 创建。这是纯新增表，不修改已有表，不需要破坏性迁移；旧版本代码可以忽略新表。

## 4. 事件目录与分类

新增 `backend/app/utils/user_exception_events.py`，集中维护：

- `source`、`module`、`kind`、`severity` 的合法枚举。
- 服务端 `(route template, status) -> error_code/reason/kind/severity` 规则。
- Qwen Relay 固定错误码。
- 浏览器固定事件码白名单。
- `metadata_json` 的允许 key、值类型和长度限制。

### 4.1 服务端通用映射

默认视图只展示 `system`，因此分类比状态码本身更重要：

| 条件 | kind | severity | 默认错误码 |
| --- | --- | --- | --- |
| 400/422 | business | info | `server.request.invalid_input` |
| 401 | business | info | `server.request.unauthorized` |
| 403 | business | info | `server.request.forbidden` |
| 404 | business | info | `server.request.not_found` |
| 409 | business | info | `server.request.conflict` |
| 429 | business | warning | `server.request.rate_limited` |
| 402 + quota | business | info | `quota.exhausted` |
| 502/503/5xx | system | error | `server.request.upstream_unavailable` 或 route 专用码 |
| 未捕获异常 | system | error | `server.request.unhandled_exception` |

优先使用 route 专用规则，例如：

- `conversation.provider.not_configured`
- `conversation.upstream.setup_failed`
- `conversation.bootstrap.invalid_state`
- `auth.sms.invalid_code`
- `auth.access_code.invalid`
- `quota.redeem.invalid_code`
- `tts.upstream.failed`
- `dict.lookup.not_found`

没有专用规则的普通用户路由仍使用通用码，保证“可识别异常都有记录”，同时用 `route`、`module` 和 `status_code` 保留定位能力。

`HTTPException.detail`、Pydantic 输入值和异常字符串不作为 `reason` 落库，避免验证码、访问码、上游响应或用户数据进入长期表。

### 4.2 浏览器固定事件

浏览器只允许以下固定事件码：

- `browser.microphone.permission_denied`
- `browser.microphone.not_found`
- `browser.microphone.unavailable`
- `browser.audio.context_failed`
- `browser.audio.worklet_failed`
- `browser.audio.playback_blocked`
- `browser.audio.playback_failed`
- `browser.websocket.connect_failed`
- `browser.websocket.runtime_error`
- `browser.qwen.input_overload`
- `browser.qwen.output_overload`
- `browser.qwen.invalid_message`
- `browser.elevenlabs.sdk_error`
- `browser.page.unhandled_exception`
- `browser.page.unhandled_rejection`
- `browser.pwa.update_failed`

不接收任意字符串事件码。页面级异常只保存 `error_name`、同源 stack frame 的文件 basename/path、line 和 column，最多 8 帧；不保存 `error.message` 或完整 stack。其他 `details` 只允许短小的白名单 key。

## 5. 服务端采集

### 5.1 中间件

新增 `backend/app/middleware/user_exception.py`，在 `create_app()` 中注册普通 HTTP 中间件。

行为：

1. 为每个请求生成 `request_id` UUID，并写入 `X-Request-ID` 响应头。
2. 正常请求不记录。
3. `status >= 400` 时，根据路由模板、status 前缀和事件目录生成事件并入队。
4. 未捕获异常先入队，再原样抛出，由 Starlette 生成 500；不返回内部异常文本。
5. 排除 `/api/v1/admin`、`/api/v1/health`、`/api/v1/user-exceptions/client`，避免管理员审计、探针和上报失败递归进入日志。
6. 队列满、序列化失败或入队失败只更新进程内健康计数并写一条本地 warning，不改变原响应。

`get_current_user()` 接受 `Request`，验证成功后写 `request.state.user`。中间件优先使用该身份；没有依赖注入身份时只尝试解码 JWT 的 `sub`，不访问数据库。登录前事件允许 `authenticated=false` 和空 `user_id`。

短信发送/登录端点在解析 body 后把有效手机号写入 `request.state.preauth_phone`。中间件只保存 `181****8678` 形式，不保存登录前完整手机号，也不伪造 `sms:` user_id。

### 5.2 异步队列与健康状态

新增 `backend/app/utils/user_exceptions.py`：

- 线程安全、有界的内存队列，最多 1,000 条。
- writer loop 每 0.5 秒批量写入最多 100 条。
- 单批写入失败时回队重试，指数退避上限 30 秒；超过队列容量才丢弃。
- 请求路径只做 O(1) 入队，不做数据库写入。
- 进程退出前尽力 flush；未落库队列不承诺跨进程恢复。
- 健康状态维护 `status`、`queued`、`dropped_count`、`failed_batches`、`last_success_at`、`last_error_at`。
- 采集自身失败不得再递归入队。

管理员健康接口展示“正常/降级”、队列积压和丢弃计数。即使表不可写，健康接口仍可返回进程内状态；如果写库完全不可用，管理员页面通过接口错误和健康状态双重暴露。

### 5.3 30 天清理

启动时执行一次，随后每 6 小时执行：

```sql
DELETE FROM user_exception_logs WHERE occurred_at < now_utc - 30 days
```

查询接口始终额外应用同一 cutoff，避免清理任务延迟时泄露过期记录。计数、详情和列表使用同一窗口，不生成长期聚合表。

## 6. Qwen Relay 错误码

保留 `RelayProtocolError`，把内部字符串映射为稳定 code，并记录 `phase`：

- `admission`
- `initializing`
- `ready`
- `active`
- `finalizing`

至少覆盖：

- `qwen.relay.invalid_upstream_frame`
- `qwen.relay.invalid_upstream_event`
- `qwen.relay.invalid_admission`
- `qwen.relay.input_overload`
- `qwen.relay.output_overload`
- `qwen.relay.control_overload`
- `qwen.relay.invalid_control`
- `qwen.relay.invalid_playback_position`
- `qwen.relay.unsupported_control`
- `qwen.relay.upstream_initialization_rejected`
- `qwen.relay.session_stopped_during_initialization`
- `qwen.relay.invalid_response_identity`
- `qwen.relay.too_many_responses`
- `qwen.relay.usage_overload`
- `qwen.relay.invalid_output_pcm`
- `qwen.relay.invalid_transcript_identity`
- `qwen.relay.transcript_overload`
- `qwen.relay.upstream_rejected_session`
- `qwen.relay.readiness_timeout`
- `qwen.relay.upstream_transport_error`
- `qwen.relay.unclassified_protocol_error`

`run_relay()` 在开始前从 `ConversationSession` 取得并缓存 `openid/provider/provider_model/provider_region/session_id`。捕获异常时直接入队，不再只写 `logger.warning(type(exc).__name__)`。metadata 可包含 phase、provider/model/region、responses/usage completeness 等有限字段，不包含上游 frame、event、URL、Authorization 或异常 message。

浏览器端收到服务端 `{type:"error"}` 时标记为 `server_reported`，只展示错误状态，不重复上报；浏览器自身 `WebSocket.onerror`、本地 overload 和音频失败仍按浏览器事件记录。

## 7. 浏览器上报

新增 `web/src/lib/userExceptionReporter.ts`：

- 固定 `BrowserExceptionCode` 联合类型，并与后端白名单逐项对齐。
- `reportBrowserException(code, details?)` 做 map 去重、频率预算和内存队列。
- 相同 `code + page` 60 秒内最多一次；页面级异常另有 10 次/分钟硬上限。
- 队列最多 50 条，每 5 秒批量 flush，`visibilitychange -> hidden` 时立即 flush。
- 请求使用现有 JWT 和 `POST /api/v1/user-exceptions/client`，`keepalive: true`。
- 无 token、离线、401、网络失败时只丢弃当前批次；上报函数内部使用递归 guard，绝不上报“上报失败”。
- 不引入 localStorage 持久队列，避免把浏览器堆栈长期留在客户端。

接入点：

- `main.tsx` 安装 `window.error` 和 `unhandledrejection` 监听器。
- `QwenConversation` 把麦克风、AudioContext、worklet、WebSocket 和本地 overload 分支映射成固定码。
- `Conversation` 把 ElevenLabs SDK 和用户可见的音频错误映射成固定码；`sessionError()` 继续负责用户文案。
- `audio.ts` 把无法播放、自动播放拦截和资源错误映射成固定码。
- `AppStatus` 的更新失败映射为 `browser.pwa.update_failed`。

客户端 API 错误不重复上报，因为服务端中间件已经记录对应的 HTTP 失败。

## 8. 管理员 API 与页面

### 8.1 上报接口

`POST /api/v1/user-exceptions/client`，JWT 必需。

```json
{
  "events": [
    {
      "event_id": "uuid",
      "code": "browser.microphone.permission_denied",
      "page": "/conversation",
      "error_name": "NotAllowedError",
      "frames": [{"file": "/assets/index.js", "line": 120, "column": 8}],
      "details": {"stage": "microphone"}
    }
  ]
}
```

- 每批最多 20 条，单条 details 最多 8 个 key。
- 服务端以 JWT 身份生成用户快照，不信任客户端提交手机号/openid。
- 事件码、page 和 details 均在服务端白名单校验。
- 返回 `202 {"accepted": n}`；重复 `event_id` 忽略并保持幂等。
- 每用户每分钟最多 30 条，超限返回 429，但该 429 自身不再采集。

### 8.2 管理查询

`GET /api/v1/admin/user-exceptions`

- Query：`days=7|30`、`kind=system|business|all`、`severity`、`source`、`module`、`q`、`page`、`size`。
- 默认：`days=7`、`kind=system`、`size=20`、时间倒序。
- `q` 只搜索完整管理端手机号、`account_label`、`user_id`、`error_code`。
- 响应包含 `items/total/page/pages/size` 和同一筛选条件下的 `system_count/business_count`。

`GET /api/v1/admin/user-exceptions/{event_id}`：返回安全详情和解析后的 metadata。

`GET /api/v1/admin/user-exceptions/health`：返回采集健康状态和当前表内窗口计数。

所有接口沿用 `verify_admin` 的 `X-API-Key`，并有缺少/错误密钥测试。

### 8.3 页面

- `Admin.tsx` 的 tab 联合类型新增 `exceptions`。
- “用户异常”按钮放在“用户记录”与“兑换码”之间。
- 新组件建议 `web/src/components/AdminUserExceptions.tsx`，避免继续扩大 `Admin.tsx`。
- 视图包含健康提示、系统/业务切换、7/30 天切换、来源/级别/模块筛选、搜索、分页、空态和详情 dialog。
- 列表显示时间、用户身份、模块、错误码、摘要、级别和来源；详情显示 request/session、route/status、版本和 metadata。
- 不提供删除、已读或处置状态。
- 用户列沿用“用户记录”规则：SMS 显示完整手机号，其他账号显示 account label；未登录显示“未登录”。

移动端不再增加固定宽度表格：780px 以下每行转为块状信息卡，避免横向溢出。

## 9. 更新日志迁移

新增共享展示组件 `web/src/components/ChangelogList.tsx`，只读取 `web/src/lib/changelog.ts`。

- `Settings.tsx` 移除 `History` 和 `APP_CHANGELOG` 历史列表，只显示一行当前版本 `v{LATEST_CHANGELOG.version}`，页脚仍保留构建和后端版本。
- `Admin.tsx` 将“AI 设置”文案改为“系统设置”，保留 `ConversationSettingsPanel`、`AISettingsPanel`，下方挂载 `ChangelogList`。
- 不新增独立更新日志页签。
- `web/tests/changelog.spec.ts` 改为同时断言普通用户看不到历史日志、管理员系统设置能看到完整日志。

## 10. 安全与隐私

- 禁止落库：密码、访问码、验证码、JWT、管理密钥、Relay ticket、供应商 Key、原始音频、转写、完整 prompt、完整 request/response body、任意自由文本。
- 服务端不保存 `HTTPException.detail`；原因来自固定目录。
- 浏览器不发送 `Error.message`、console 文本和完整 stack；stack 只保留同源文件位置。
- 删除用户不清除异常日志；日志使用无外键身份快照，30 天后删除。
- 管理员接口是唯一能读取完整 SMS 手机号的异常接口；普通用户接口不回显用户身份。
- metadata 的 key/type/length 在入队前统一裁剪；JSON 序列化失败则丢弃 metadata，保留主事件。

## 11. 兼容与发布

- 新表纯增量；旧数据不迁移，过去 Docker 日志不导入。
- 新 API 不影响现有业务路径；中间件和队列全部 fail-open。
- Qwen 客户端协议只增加可选错误码/错误状态语义，不改变音频和控制帧契约。
- 发布为完整后端发布：新增表、后台接口和 Qwen 后台采集都需要重建 API 容器。
- 版本按新用户能力升级 MINOR，并在上线前对照 live `/api/v1/health`；更新 `APP_VERSION`、`changelog.ts` 和 `docs/deployments/`。
- 回滚旧镜像后新表保留但不被读取；不会破坏旧版本启动。

## 12. 测试策略

后端：

- `test_user_exceptions.py`：表结构、事件码、快照、脱敏、分页筛选、默认 7 天系统视图、30 天 cutoff、幂等 batch、管理员鉴权、队列失败 fail-open、健康降级。
- `test_admin_users.py`：删除用户后异常日志保留。
- `test_qwen_realtime.py`：协议错误码、session/user/provider metadata、秘密/上游原文不落库。

前端：

- `admin-user-exceptions.spec.ts`：默认查询、系统/业务切换、7/30 天、筛选、分页、详情、健康降级、无删除入口、移动端不溢出。
- `user-exception-reporter.spec.ts`：固定码、去重、批量、sanitized stack、401/网络失败不递归。
- `changelog.spec.ts`：普通页仅版本号、管理员系统设置完整日志。
- `qwen-conversation.spec.ts` / `conversation.spec.ts`：现有语音失败文案与状态不回归，并产生对应固定事件。

命令见 `implement.md`。真实供应商、麦克风和 PostgreSQL 仍作为部署前人工或现有 smoke 门禁，不由 mock 测试替代。

## 13. 放弃的方案

- 直接爬 Docker stdout：重启/轮转后不可查，且含未结构化敏感信息。
- 在请求路径同步写日志表：数据库故障会拖慢甚至改变用户业务。
- 前端上报所有 `ApiError`：会与服务端记录重复，并形成上报失败递归。
- 保存完整异常 message/response：难以稳定脱敏，违反语音与凭证安全约束。
- 给异常增加已读/处理状态：用户已明确本期不做处置状态。
