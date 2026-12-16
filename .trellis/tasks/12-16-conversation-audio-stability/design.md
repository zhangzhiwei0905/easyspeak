# 音频稳定性技术设计

## 1. Observed code and failure hypotheses

### H1 — 外放回声被上游 VAD 当成用户说话

- Qwen 中继在收到 `input_audio_buffer.speech_started` 时会立即取消当前回复、推进 epoch 并向客户端发 `interrupted`。
- `web/src/lib/qwenConversation.ts` 的 `filterCaptureFrame()` 只在 `isIOSAudioEnv()` 且 `playback.size > 0` 时生效，阈值固定为 `650ms / 240ms / RMS 0.16 / 连续 3 帧`；AI 外放原声可能满足阈值并被放行，其他平台则完全透传。
- 一旦回声帧到达上游，本地停止播放无法阻止服务端已经取消当前回复；必须从“发给上游的采集帧”层面拦截。

### H2 — 每次 AI 播放都重配 iOS 音频会话，导致音量/路由抖动

- `qwenConversation.ts` 在 `playAudio()` 开始播放、刷新/恢复时调用 `refreshIOSCaptureAudioSession()`。
- `web/src/lib/audio.ts` 的 `refreshIOSCaptureAudioSession()` 会停止 iOS TTS、关闭共享 ambient AudioContext、重设 `navigator.audioSession` 并调用 `NativeAudio.setVoiceSession()`。
- `SceneDelegate.swift` 的 `setVoiceSession()` 没有幂等检查，每次都执行 `setCategory(.playAndRecord, mode: .voiceChat, options: [...])` 与 `setActive(true)`。
- `.voiceChat` 触发系统语音处理与路由策略；同时选项包含 `.allowBluetoothA2DP`（只支持输出），在双工场景可能与输入路由选择冲突。重复 session 重配是“音量突然变小”的优先嫌疑，但必须用真机 A/B 对照确认。

### H3 — 路由/供应商能力不均

- Android 的 `NativeAudioPlugin.java` 只有静音与通知设置，未暴露通话路由/模式信息。
- Fish 和 ElevenLabs 使用各自 WebRTC SDK，当前没有共享的外放门控。
- ElevenLabs `@elevenlabs/react@1.20.3` 当前暴露 `setMuted`、`sendContextualUpdate` 等，没有公开的立即 `interrupt()`；Fish SDK 暴露 `setMicMuted()` 和 `interrupt()`。不能为 ElevenLabs 伪造“点击立即打断”。

## 2. Shared audio coordinator

新增一个与供应商无关的音频协调层（建议 `web/src/lib/conversationAudio.ts`）：

### Inputs

- 平台：`ios_native | android_native | mobile_pwa | desktop_web`
- 当前输入/输出路由：`speaker | receiver | wired_headset | bluetooth_hfp | bluetooth_a2dp | unknown`
- 供应商：`qwen | gemini | fish_audio | elevenlabs`
- 事件：`aiSpeechStarted`、`aiSpeechEnded`、`userTapInterrupt`、`muteChanged`、`routeChanged`、`callEnded`

### Derived mode

- `echo_safe`：手机外放、`receiver`、移动端 `unknown`、桌面 `unknown` 的保守默认。
- `full_duplex`：明确检测到有线耳机或可录音的蓝牙通话耳机，且供应商支持自然插话时。
- 路由未知时宁可选择 `echo_safe`；不以“用户没戴耳机”为假设冒险。
- 支持可选的服务端/本地开关回退，但默认按上述规则。

### Gate state machine

```text
capture_open --aiSpeechStarted--> gated
gated --aiSpeechEnded--> tail(250ms) --timeout--> capture_open
gated --userTapInterrupt(adapter can stop playback)--> capture_open
any --callEnded--> disposed
```

- Gate 关闭只意味着不向上游发送有效麦克风帧，不关闭 `MediaStreamTrack`、不销毁 AudioWorklet、不重新申请麦克风。
- 尾音期长度集中配置为 `ECHO_TAIL_MS = 250`，后续真机调优只改一处。
- 静音按钮与门控独立：用户静音期间始终发送静音帧；取消静音后按当前 AI 播放/门控状态决定是否送入。
- Gate 计数和状态变化进入元数据诊断，不记录帧内容。

## 3. Provider adapters

统一提供以下会话级接口：

```ts
type CaptureGate = {
  setClosed(closed: boolean, reason: 'ai_playback' | 'tail' | 'interrupt' | 'mute'): void
  dispose(): void
}
type ConversationAudioAdapter = {
  acquireGate(): CaptureGate
  interrupt?(reason: 'user_tap'): Promise<boolean>
  getRoute(): AudioRouteSnapshot
}
```

### 3.1 Qwen / Gemini relay

- 门控放在 `capture.port.onmessage` 与 `socket.send()` 之间，而不是只在播放状态判断时临时过滤。
- `echo_safe` 关闭时发送同长度全零 PCM16 帧（或根本不发送有效 PCM；保持上游采样时钟时优先等长静音帧，沿用现有静音语义）。
- 新增客户端控制 `{type:"interrupt"}`：服务端校验活跃会话后执行与 `speech_started` 相同的取消逻辑（推进 epoch、`response.cancel`、向客户端发 `interrupted`），但不得伪造用户转录、不得改变计费时长；重复/过期 epoch 幂等。
- 客户端收到 `interrupted` 仍先清理本地播放队列；用户主动点击时先 `clearPlayback()`，再发控制并立即开放 gate，使用户下一句不被延迟。
- `full_duplex` 下不门控真实采集帧，继续使用服务端 VAD；不要更改 `semantic_vad` 配置，直到对照数据证明需要。

### 3.2 Fish Audio

- 优先用 SDK 的 `setMicMuted(true/false)` 实现上游门控，但实现前必须验证它只静音发送帧、不会释放/重申请麦克风。若 SDK 会释放采集，改为在可用输入边界门控；若无法做到，则明确降级为“等 AI 说完再回答”，并在验收记录中说明。
- 显式打断使用 SDK `interrupt()` 后再开启 gate；只有亲测会立即停止播放后才显示打断按钮。

### 3.3 ElevenLabs

- 实现前验证 `setMuted(true/false)` 是否是发送静音而不卸载麦克风。若是，作为 `echo_safe` 门控；若不是，不能把它当作无侵入门控，应采用 Tap-to-Talk 降级并标明限制。
- 当前 1.20.3 没有公开 `interrupt()`，默认不提供“点击立即打断”。保留其自身的耳机全双工 VAD 打断能力；外放时等待 AI 单轮结束自动开放采集。
- 不通过 `sendUserMessage` 伪造打断，以免产生虚假用户转录和额外 LLM 回复。

## 4. Native audio lifecycle

### 4.1 iOS (`SceneDelegate.swift` + `nativeAudio.ts`)

- 将 `setVoiceSession` 改为幂等 `ensureVoiceSession()`：若当前 category/mode/options 已匹配且 session active，不再重复 `setCategory`/`setActive`。
- 会话开始调用一次；路由变化、系统电话/Siri 等 interruption 结束、媒体服务重置、从后台回到前台时，才按需恢复。
- 监听并上送元数据：`AVAudioSession.routeChangeNotification`、`interruptionNotification`、`mediaServicesWereResetNotification`，只含通知类型与路由枚举，不含音频。
- 语音双工场景测试移除 `.allowBluetoothA2DP`，保留 `.defaultToSpeaker` 与蓝牙通话路由 `.allowBluetooth`（HFP）；蓝牙耳机输出改走可录音的 HFP 路由。实现前记录当前路由效果，避免伤害已有蓝牙行为。
- 保持 `.voiceChat` 作为初始默认（它提供回声处理），但用真机 A/B 比较 `.voiceChat` 与 `.default` 在同等音量设置下的输出电平；只有在证据表明 `.voiceChat` 是音量下降主因时才替换，并记录取舍。
- 从对话热路径移除 `refreshIOSCaptureAudioSession()`：`qwenConversation.ts` 的 `playAudio()`、`onIOSSessionRefresh` 重复恢复和 TTS 路径不得在每次 AI 播报时停止 TTS、关闭 ambient AudioContext 或重新激活语音会话。会话开始前的预热点与通话结束后的 ambient 恢复保留。
- `audio.ts` 区分：
  - 普通页面 TTS/SFX 的 iOS ambient 管理；
  - 对话期间的 capture session 生命周期。
  对话期间不要把 `stopIOSTts()` 和 `closeIOSAmbientContextForCapture()` 作为每次播放前的刷新动作。

### 4.2 Android (`NativeAudioPlugin.java` + JS)

- 增加只读 `getAudioRoute` 与 `routeChanged` 事件监听（使用 `AudioManager`/`AudioDeviceCallback`，API 24+），返回 `speaker | receiver | wired_headset | bluetooth | unknown`。
- 不在第一版无条件强制 `MODE_IN_COMMUNICATION` 或 speakerphone；先确认 WebView `getUserMedia({echoCancellation:true, noiseSuppression:true, autoGainControl:true})` 在当前 targetSdk 36 上的实际行为，再决定是否需要原生音频模式支持。
- 将路由信息接入共享 coordinator；旧原生壳调用失败时返回 `unknown` 并按 `echo_safe` 处理。

## 5. Metadata-only diagnostics

每个会话生成 `audio_trace_id`，允许记录：

- 平台、原生壳版本、供应商、`gate_mode`；
- `route_before` / `route_after` 枚举；
- `voice_session_config_count`、`audio_session_refresh_reasons[]`；
- `ai_playback_segments`、`gate_close_count`、`gate_blocked_audio_ms`；
- `server_vad_speech_started_during_ai`、`response_cancelled_during_ai`；
- `user_tap_interrupt_count`、`interrupt_fallback_reason`；
- `transcript_overlap_suspected` 布尔值（客户端仅比较归一化 token 重叠与时间邻近度，丢弃原文）；
- `call_duration_bucket`、`playback_gap_count`。

禁止记录：原始/压缩/截断音频、PCM 样本、转录文本、设备名称中的个人信息、JWT、票据、供应商密钥或完整错误响应。

诊断以白名单枚举/整数打包，单会话上限 4KB；可在会话结束后随受认证的结束流程上送并入库到会话元数据或独立诊断行，仅用于排查，不参与计费。删除历史记录时一并清理诊断；日志与异常上报继续遵守现有脱敏规则。

## 6. Controlled reproduction and acceptance protocol

1. **静默自打断**：启动对话，用户保持安静，AI 连续说 3 轮；分别记录外放、耳机、静音扬声器（若可）下的 `server_vad_speech_started_during_ai` 与 `interrupted`。
2. **真实用户输入**：AI 说完后 300ms、1s 内分别回答，确认 gate 自动打开且用户话完整进入转录。
3. **显式打断**：AI 长回答播放中途点击“打断”（仅支持供应商），确认先停播再开放采集，下一句写入正确角色。
4. **音量对照**：固定系统音量，连续 5 轮 AI 回答，记录主观音量/播放间隙与 `voice_session_config_count`；修复前后对比。
5. **路由切换**：通话中拔插耳机/切换蓝牙，确认不崩溃、不重复采集、门控模式切换正确。
6. **异常退出/来电中断**：验证结束后恢复 ambient 或可重新开始，不残留占用。

## 7. Compatibility and rollback

- 门控状态机可通过配置回退到“原平台行为”，以便某平台出现输入延迟时紧急关闭，但保留诊断。
- 旧原生壳没有 `getAudioRoute` 时返回 `unknown`，使用 JS 兼容路径；新 JS 不依赖新插件即可启动会话。
- 原生音频会话改动需随新壳发布；未发布前 OTA JS 不能假装已获得原生修复，诊断中记录实际壳能力。
- 不修改计费、准入和供应商选择；中断控制只在当前会话 epoch 内生效，不能跨会话取消新回复。
