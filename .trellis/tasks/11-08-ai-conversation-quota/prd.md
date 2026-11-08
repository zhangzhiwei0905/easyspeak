# AI 对话额度系统（内测赠送+兑换码）

## Goal

口语对话（ElevenLabs Conversational AI）每次通话真实消耗约 410 积分/分钟（≈$0.082 ≈ ¥0.6/分钟，实测 12 次会话拟合：cost ≈ 6.83 积分/秒，无按次固定费）。需要给登录用户建立按**实际通话秒数**扣减的对话额度体系：内测期每人赠送 15 分钟真实时长（可多次开启对话），额度用完通过**兑换码**补充；为后续接入真实支付预留交易流水结构。

## Background（实测数据）

- ElevenLabs 账户历史：12 次会话 / 31.7 分钟 / 13,003 积分 / $2.60。
- 计费为纯时长线性：1s 会话扣 8 积分，600s 会话扣 4078 积分；每次开启对话**无额外固定费**。
- 现有链路：前端 WebRTC 直连 ElevenLabs Agent，后端仅代理 `GET /conversation/token`（无用量落库）；前端单次会话 10 分钟上限，Agent 云端也有 600s 上限。
- 现状完全没有额度/计费基础设施；users 表无余额字段。

## Requirements

### R1 额度账户
- 每个用户一个秒级额度账户（balance_seconds），懒初始化：首次触达额度系统（取 token / 查额度）时自动创建并赠送 `conversation_gift_minutes`（AppSetting，默认 15 分钟）。存量用户同样懒发放，无需迁移脚本。
- 赠送只发生一次（幂等），发放动作记录流水。

### R2 扣费闭环
- 签发 token 前校验余额 ≥ 最低开话门槛（60 秒）；不足返回 402（业务码 `quota_exhausted`，带 balance_seconds）。
- 签发 token 时创建会话记录（openid、ElevenLabs conversation_id、签发时间、状态 pending）。
- 会话结束后按**服务端核实的真实通话秒数**扣减：前端挂断后上报 conversation_id 触发结算；后端调 ElevenLabs `GET /v1/convai/conversations/{id}` 取权威 call_duration_secs。
- ElevenLabs 数据未就绪/查询失败时，按前端上报时长暂扣（标记 unverified），后续对账以服务端数据修正（多退少补，幂等）。
- 兜底：用户直接关页不上报时，pending 会话可被对账脚本按 conversation_id 结算（ElevenLabs conversations 列表接口）。
- 本次通话上限 = min(600s, 当前余额)，前端到时自动挂断；余额最多扣到 0，超出部分记入流水备注。

### R3 额度查询与流水
- `GET /api/v1/quota/me`：余额、累计赠送、累计消耗、最近流水。
- 所有额度变动（grant/consume/redeem/adjust）写 `quota_transactions` 流水，含变动秒数与变动后余额。

### R4 兑换码（第一期购买通道）
- 管理后台批量生成兑换码（数量 + 每码分钟数 + 批次备注），仅生成时可看明文码。
- 用户 `POST /api/v1/quota/redeem` 兑换：有效码加余额并记流水、标记 used_by/used_at；无效/已用码报错。
- 兑换接口按用户限频防暴力枚举（复用现有 ratelimit 工具）。
- 管理后台可查看码列表与使用状态。

### R5 前端体验
- 对话页显示剩余额度卡片（入口进 /recharge）；余额不足时开始按钮替换为"去充值"引导。
- 通话中显示本次上限倒计时（余额 < 10 分钟时上限为余额）；挂断后显示"本次消耗 X 分钟"。
- 新增 /recharge 页：当前余额、兑换码输入、套餐介绍（第一期文案引导联系客服，不做真实支付）、最近流水。
- Profile 口语对话入口显示剩余额度。
- UI 风格遵循现有 Playful Geometric 设计令牌（tokens.css），支持深浅色主题。

### R6 管理端
- Admin 页新增兑换码管理区块：生成表单 + 结果展示（可复制）+ 已生成码使用状态列表。

## Non-Goals

- 不接真实支付（微信/Stripe），只预留流水结构。
- 不做额度过期、月度刷新、会员订阅。
- 不改动每日内容生成、TTS（Fish Audio）等其他 AI 能力的配额。
- 不做管理员手工调额 UI（可用 SQL/脚本处理个案）。

## Acceptance Criteria

- [ ] 新用户首次进入对话页自动获得 15 分钟（900 秒）额度，流水中有 grant 记录；重复触达不重复发放。
- [ ] 余额 < 60 秒时取 token 返回 402 + quota_exhausted，前端展示引导充值而非裸报错。
- [ ] 完整通话一次后，余额按 ElevenLabs 返回的真实 call_duration_secs 扣减，流水含 consume 记录与 conversation_id。
- [ ] 模拟 ElevenLabs 详情不可用时按客户端上报时长暂扣（unverified），对账后修正。
- [ ] 余额 5 分钟时开启对话，本次上限为 5:00，到时自动挂断并提示。
- [ ] 管理端生成 10 个 30 分钟码，用户兑换成功后余额 +1800 秒；同码二次兑换被拒；无效码被拒且有防枚举限频。
- [ ] /recharge 页显示余额、兑换、流水；360–1920px 无溢出；深浅主题正常。
- [ ] backend pytest 全绿；web lint/build/test 全绿；新增测试覆盖上述行为（mock ElevenLabs，不产生真实扣费）。

## Constraints

- 遵循 realtime-conversation spec：token 响应保持 no-store；不记录上游密钥/敏感体；浏览器计时器不作为计费依据（服务端数据为准）。
- 项目无 Alembic：新表靠 `Base.metadata.create_all()`，字段设计需一次到位。
- 数据库为生产 PostgreSQL（docker compose），改动需可平滑上线（只增表/列，不破坏现有数据）。
