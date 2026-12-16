# 代码与设计锚点（2026-12-16）

## 已确认的产品输入

- 默认沉浸畅聊；实时教练每轮最多纠正 1 个重要错误。
- 英文提示点击为主，点击后立即看到可说的下一句。
- AI 译文右上角开关；设置中控制是否显示。
- 不显示倒计时；10 分钟末段收尾；主动挂断也总结。
- 采用 01 品牌气泡卡，支持系统相册保存。
- 文本任务先用已配置的默认供应商，重视性能。

## 关键代码锚点

- 对话页和结束流程：`web/src/pages/Conversation.tsx`
- 供应商适配：`web/src/lib/conversation.ts`、`elevenLabsConversation.ts`、`qwenConversation.ts`、`fishAudioConversation.ts`
- iOS 音频会话与原生桥：`web/src/lib/audio.ts`、`web/src/lib/nativeAudio.ts`、`ios/App/App/SceneDelegate.swift`
- Android 原生桥：`android/app/src/main/java/xyz/amazingzz/easyspeak/NativeAudioPlugin.java`、`MainActivity.java`
- 后端会话创建/结束/历史：`backend/app/routers/conversation.py`
- 会话状态、结算和租约：`backend/app/utils/conversation_sessions.py`
- 转录归一和迟到同步：`backend/app/utils/conversation_transcripts.py`
- 场景/难度/提示词：`backend/app/utils/conversation_scenario.py`、`backend/app/utils/conversation_provider.py`
- 文本供应商解析：`backend/app/utils/provider.py` 的 `resolve_provider(db)`、`chat_completion(...)`
- 历史页：`web/src/pages/ConversationHistory.tsx`
- 用户设置：`web/src/pages/Settings.tsx`
- 数据库模型：`backend/app/models/quota.py`
- 增量迁移：`backend/app/utils/conversation_schema.py`

## 已观察到的音频线索

- `qwenConversation.ts` 的 `filterCaptureFrame()` 只在 `isIOSAudioEnv()` 时过滤；其他平台直接透传。
- iOS 过滤使用固定的 `650ms` 初始静音、`240ms` 尾音、`0.16` RMS 阈值，没有输出路由感知；外放时 AI 的原声可能超过阈值，连续 3 帧后被当作用户打断。
- `qwenConversation.ts` 在 AI 开始播放时调用 `refreshIOSCaptureAudioSession()`；`audio.ts` 的实现会停止 iOS TTS、关闭 ambient AudioContext、重设 `navigator.audioSession` 并调用原生 `setVoiceSession()`。这种在每次 AI 播放时重复重配音频会话的行为，是音量/路由异常的优先嫌疑。
- `SceneDelegate.swift` 使用 `.playAndRecord` + `.voiceChat` + `[.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP]`，还没有音频路由通知处理和幂等保证。
- Qwen 中继收到上游 `input_audio_buffer.speech_started` 会取消当前回复并向客户端发 `interrupted`；所以只做本地停止播放、不阻止回声帧进入上游，无法阻止 AI 自打断。
- Fish/ElevenLabs 使用各自 SDK/WebRTC；客户端没有共享的外放门控层，需要按供应商验证可用的门控与打断接口。
- Android 的 `NativeAudioPlugin.java` 只有静音/通知设置，没有通话音频路由或诊断接口。

## 选定卡片参考

- 设计画廊：`/Users/zhang/.codex/visualizations/2026/12/16/01a27ddf-3b4d-72a3-92cc-094880c67d97/card-demo/index.html`
- 可编辑稿：`/Users/zhang/.codex/visualizations/2026/12/16/01a27ddf-3b4d-72a3-92cc-094880c67d97/card-demo/cards.html`
- 选定稿：`/Users/zhang/.codex/visualizations/2026/12/16/01a27ddf-3b4d-72a3-92cc-094880c67d97/card-demo/01-bubble.png`
- 总览：`/Users/zhang/.codex/visualizations/2026/12/16/01a27ddf-3b4d-72a3-92cc-094880c67d97/card-demo/overview.png`

品牌气泡卡规格：

- 画布 `1080×1350`，暖白 `#fffdf5`、墨色 `#253044`、紫 `#6434df`、薄荷 `#9bf1cd`、琥珀 `#ffd05b`。
- 顶部 EasySpeak 标识、日期、模式胶囊；主题英文大标题 + 中文说明。
- 白色描边硬阴影大气泡，琥珀标签“今天最值得带走的一句”，英文主句局部紫/薄荷高亮，下面中文。
- 两个表达卡 + 薄荷“下次试试”条 + 页脚“开口，就是进步。”和日期。
- 字体资源已在 `web/public/fonts/playful/`：`host-grotesk.ttf`、`instrument-sans.ttf`，中文使用系统中文字体回退。

## 当前测试与风险

- 现有相关测试：`web/tests/conversation.spec.ts`、`conversation-topic.spec.ts`、`qwen-conversation.spec.ts`、`gemini-conversation.spec.ts`、`fish-audio-conversation.spec.ts`、`ios-conversation-audio.spec.ts`、`ios-audio-recovery.spec.ts`；后端 `test_conversation.py`、`test_conversation_scenario.py`、`test_quota.py`、`test_qwen_realtime.py`、`test_gemini_live.py`、`test_fish_audio.py`。
- 仓库存在大量无关脏文件；本任务只修改与对话体验升级相关的文件。
- iOS/Android 原生壳发布、线上部署、付费供应商测试都需要另行确认。
