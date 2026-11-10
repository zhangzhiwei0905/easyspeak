# 管理后台增强技术设计

## Architecture

这次改动保持在现有管理后台边界内，不新增用户级权限或独立服务。

- Backend: `backend/app/routers/admin.py` 继续作为管理 API 入口。
- Schemas: 用户响应结构在 `backend/app/schemas/admin.py` 扩展。
- Frontend: `web/src/pages/Admin.tsx` 的三个现有面板就地增强。
- Types: `web/src/types/admin.ts` 与后端响应保持一致。
- Image cache: `backend/app/utils/image_gen.py` 提供非阻塞缓存预热接口。

## Cross-Cutting Decisions

### Stable admin-only user identity

- `GET /admin/users` 新增 `user_id`，值为内部 `openid`，仅由管理员密钥保护的管理 API 返回。
- 页面不直接把 `user_id` 作为普通展示内容；SMS 用户展示完整手机号，其他用户展示脱敏账号。
- 管理员已经获准查看完整手机号，因此 `sms:{phone}` 不再构成额外的数据泄露面。
- 删除接口使用 URL-encoded `user_id`，避免用展示文本反查用户。

### Irreversible deletion UX

- 两个删除操作都复用现有 `Confirm` 组件。
- 确认按钮使用明确动作文案，不用含糊的“确定”。
- 请求在途时禁用重复操作；失败保留列表和当前上下文。

### No blocking image probes on page load

- 保留现有的并发探测和有界缓存，只改变调用时机。
- API 请求触发表情后台预热，但立即返回当前缓存快照。
- 浏览器仍通过现有公开图片端点加载图片；探测和字节代理继续在有界线程池中执行。

## Compatibility

- 不新增数据库列或迁移。
- 现有管理员鉴权、兑换码生成/兑换、封面上传/生成接口保持兼容。
- 用户响应新增字段，不移除当前 `openid` 打码字段。
- 封面分类新增状态字段，同时保留 URL 和 `ready` 的使用能力。
- 删除成功返回 JSON，前端 `adminApi` 现有 DELETE 支持不需要扩展传输格式。

## Security and Data Integrity

- 删除用户时锁定目标用户行并重新检查活动会话，防止仅依据过期列表快照删除。
- 所有依赖行在同一数据库事务中删除；任一失败整体回滚。
- 兑换码删除引用使用服务端密钥 HMAC，不包含可解码的完整兑换码。
- 已使用兑换码只返回 409，不允许通过任何管理删除分支移除。
- 用户删除保留兑换码核销事实，仅清空 `used_by`。

## Rollout and Rollback

- 先发布后端兼容响应，再发布前端使用新字段。
- 回滚前端不会影响新增后端字段。
- 回滚后端需要同时停止使用删除按钮；已执行删除不可恢复，因此上线前必须有备份。
- 本任务只完成本地实现与验证，不执行部署、数据库备份或生产发布。

## Cross-Task Verification

- 用户和兑换码删除接口都通过现有 `X-API-Key` 验证。
- 管理员页面在 390px 与桌面宽度下无横向内容重叠；宽表继续在容器内横向滚动。
- 删除、预览和加载状态不引入路由跳转。
- 最终运行前端 lint/build、定向 Playwright 和后端定向 unittest。
