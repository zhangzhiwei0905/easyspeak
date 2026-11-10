# 管理后台用户、兑换码与封面素材增强

## Goal

让管理员能够完整查看并清理测试注册用户、删除不再需要的兑换码，并快速浏览封面素材后在本页查看大图，避免误跳转。

## Background

- 用户列表位于 `web/src/pages/Admin.tsx` 的 `UsersPanel`，接口为 `GET /admin/users`。
- 当前接口只返回打码后的 `openid`，SMS 用户无法看到完整手机号，也没有稳定、安全的删除标识。
- AI 语音余额存放在 `user_quota.balance_seconds`。
- 兑换码接口当前只有生成和列表，列表仅返回脱敏码，没有删除能力。
- 封面接口在 `GET /admin/covers` 返回前同步等待全部大类图片探测；图片点击使用 `target="_blank"` 链接。

## Child Tasks

1. `11-10-admin-user-management`：用户资料展示与安全删除。
2. `11-10-admin-redeem-delete`：兑换码安全删除。
3. `11-10-admin-cover-preview`：封面快速加载与大图预览。

## Requirements

- 用户管理必须展示 SMS 用户的完整注册手机号，不得把打码 `openid` 当成手机号。
- 用户管理必须展示 AI 语音剩余时长。
- 管理员必须能在二次确认后删除测试用户及其拥有的测试数据。
- 兑换码管理员必须能删除兑换码，同时保持码明文只在生成时展示的现有安全边界。
- 兑换码删除只允许未使用码；已使用码必须保留核销审计。
- 封面素材页必须先渲染可用内容，不得因全量大类 OSS 探测而长时间空白。
- 点击封面缩略图必须在本页打开可关闭的大图预览，不得跳转到学习页。

## Acceptance Criteria

- [x] 三个子任务的验收标准全部满足。
- [x] 用户、兑换码删除均有明确的不可逆确认和错误反馈。
- [x] 已登录用户的接口和现有兑换流程没有行为回归。
- [x] 后端与前端定向测试通过，生产构建通过。
- [x] 父任务完成跨子任务回归检查后归档。

## Constraints

- 不修改或归档无关的 `11-09-qwen-realtime-provider-switch` 任务。
- 用户已于 2026-11-10 另行授权部署和上线；发布记录见 `docs/deployments/2026-11-10-admin-content-management.md`。
