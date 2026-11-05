# ElevenLabs 实时语音对话 MVP

## Goal

在 EasySpeak 中加入一个接近 ChatGPT App / ElevenLabs Conversational AI 的实时英语语音对话入口，让用户可以通过麦克风与英语学习 Agent 进行连续对话，而不是录音后一次性上传或点击播放完整 TTS 音频。

第一版目标是验证“能否自然开始一段英语口语练习”：用户授权麦克风后开始会话，ElevenLabs Agent 实时识别用户语音并播放回答，用户可以打断、静音和结束会话。

## Confirmed facts

- 项目已有 React/Vite PWA 和 Capacitor 移动端构建；前端路由集中在 `web/src/App.tsx:1-90`。
- 项目已有 Bearer JWT 鉴权和 Web/PWA、短信登录；HTTP 请求会在 `web/src/lib/api.ts:66-106` 注入 token，后端 JWT 用户依赖位于 `backend/app/routers/auth.py:18-35`。
- 后端是 FastAPI，路由在 `backend/app/main.py:74-87` 注册。
- 当前 TTS 接口返回完整 `audio/mpeg` 响应并缓存，见 `backend/app/routers/tts.py:125-160`；这不是实时语音流链路。
- 项目已有 OpenAI-compatible `chat/completions` 非流式和 SSE 流式能力，见 `backend/app/utils/provider.py:139-191`、`194-227`、`230-268`，但目前主要用于内容生成和管理功能。
- 当前 Nginx 仅配置 `/api/` HTTP 反代，见 `deploy/nginx-easyspeak.conf:16-24`；第一版若采用 ElevenLabs React SDK 的 WebRTC 连接，媒体链路不一定需要自建 WebSocket，但必须有安全的后端 token 接口。
- ElevenLabs 官方 React SDK 支持 `startSession`、WebRTC、连接状态、聆听/说话状态、静音、结束会话和会话 token；API Key 不应暴露给前端。
- ElevenAgents 当前按通话分钟等 Agent 用量计费，LLM 费用可能另计；用户现有的 30,000 普通 Credits 不能直接视为 30,000 分钟 Agent 用量。第一版需要控制会话时长并在控制台确认实际额度。
- 用户尚未创建 ElevenLabs Conversational AI Agent；设计阶段需要提供 Agent 创建步骤、推荐配置和初始英语陪练 Prompt。
- 当前工作区已有大量未提交变更；实现必须保持现有修改不被覆盖。

## Product requirements

### R1. 实时语音会话

用户登录后可以进入独立的实时对话页面，点击开始后授权麦克风并建立 ElevenLabs Agent 会话。

### R2. 会话状态反馈

页面必须清晰展示至少以下状态：准备开始、连接中、正在聆听、AI 正在说话、已静音、连接失败、已结束。

### R3. 自然打断

用户在 AI 播放语音时再次说话，AI 的当前回答应能被打断，页面不能继续播放已经被打断的旧回答。

### R4. 基础控制

用户可以：

- 开始会话
- 结束会话
- 静音/取消静音
- 在权限拒绝或网络失败后重试

### R5. 转写反馈

页面显示本轮用户语音和 Agent 回复的文本转写，至少支持当前会话内查看，不要求第一版永久保存。

### R6. EasySpeak 场景提示

Agent 初始提示词保持简单：定位为英语口语陪练，默认用英语进行自然、简短的交流；用户听不懂或主动要求时再用中文解释。纠错不打断对话，先完成交流，再给出简短修正。具体交互优先采用 ElevenLabs Agent 已提供的能力，EasySpeak 只做必要适配，不在 MVP 中过度定制。第一版不要求接入学习记录、词典和复习数据。

### R7. 凭证安全

ElevenLabs API Key 只能存放在后端环境变量或服务端安全配置中。前端只能通过已登录的后端接口获得短期会话 token 或等价授权信息。

### R8. 额度保护

第一版必须具备至少一种额度保护措施：单次会话时长上限、开始前提示、或服务端按用户/日期限制会话次数。默认建议单次 10 分钟以内，具体数值在设计阶段确认。

### R9. 入口兼容

实时对话入口不得破坏现有学习、复习、测验、TTS 和登录流程；页面退出或路由切换时必须结束会话并释放麦克风。

## Acceptance criteria

- [ ] 已登录用户可以从应用内进入实时对话页面。
- [ ] 未登录用户无法调用 ElevenLabs token 接口，且不会暴露 ElevenLabs API Key。
- [ ] 用户允许麦克风后可以成功建立会话，并能听到 Agent 语音回答。
- [ ] 页面能显示连接、聆听、AI 说话、静音和结束等状态。
- [ ] AI 说话过程中用户再次说话时，当前回答可以被打断，不发生音频重叠。
- [ ] 用户可以主动结束会话，结束后麦克风和音频资源被释放。
- [ ] 麦克风拒绝、token 获取失败、上游连接失败时，页面显示可理解的错误并支持重试。
- [ ] 当前会话的用户转写和 Agent 回复转写可以在页面查看。
- [ ] 至少完成一次额度保护验证，并记录 ElevenLabs 控制台实际计量方式。
- [ ] `web` 的 lint、build 和现有测试通过；后端相关测试通过。
- [ ] MVP 先交付 Web PWA；Capacitor iOS/Android 适配作为后续阶段，不阻塞本任务。Web PWA 完成后必须做真实浏览器麦克风/音频验证。

## Out of scope for MVP

- 永久保存完整对话记录和音频
- 学习进度、错题、单词收藏的自动写入
- 发音评分和逐词音素分析
- 多人会话、电话接入、后台客服场景
- 自建 STT → LLM → TTS 音频管线
- 同时支持多个 ElevenLabs Agent 的管理后台
- 完整的用量账单页面

## Scope decisions

- 已确认：MVP 先交付 Web PWA；Capacitor iOS/Android 适配留到后续阶段，不纳入本任务验收。
- 已确认：第一版优先验证 ElevenLabs Agent 的原生实时对话能力，再由 EasySpeak 做轻量适配；不预先设计复杂的教学流程或自建音频能力。

## Closure decision — 2026-11-05

- 用户确认已接入 iOS，并明确要求提交代码、归档；随后确认仅提交
  ElevenLabs 与必要 iOS 接线，不包含其他旧任务改动。
- 实现、受控发布、自动化测试及 iOS 权限配置已交付；代码提交为
  `7c20993`（语音功能）和 `8d2e8e3`（iOS 接线）。
- 归档是用户确认的收尾决定，不将“已接入 iOS”扩大为逐项人工语音验收。
  实体麦克风语音识别、自然打断及设备音质未由本次自动化独立验证，
  保留为后续设备试用事项；以上未勾选的验收项不追补为虚假的通过记录。
- 选择性提交快照的前端全量 52 项、后端全量 87 项通过。
  工作区未提交的干扰项排名失败属于排除在本次提交之外的旧任务。
