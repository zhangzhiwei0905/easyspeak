# 音频问题初查（2026-12-16）

## 用户现象

- 开着手机扬声器时，AI 声音有时突然变小。
- 识别用户输入不准确，很容易打断 AI。

## 代码事实

1. `web/src/lib/qwenConversation.ts`
   - 只有 iOS 有 `filterCaptureFrame()`；Android/Web 直接透传采集帧。
   - iOS 使用 650ms 初始静音、240ms 尾音、RMS 0.16、连续 3 帧阈值，没有路由信息。
   - `playAudio()` 每次开始播放/刷新时调用 `refreshIOSCaptureAudioSession()`。
2. `web/src/lib/audio.ts`
   - `refreshIOSCaptureAudioSession()` 调用 `stopIOSTts(false)`、`closeIOSAmbientContextForCapture()`、`setIOSNavigatorCapture()`、`activateVoiceAudioSession()`。
   - `activateVoiceAudioSession()` 每次都调用原生 `NativeAudio.setVoiceSession()`。
3. `ios/App/App/SceneDelegate.swift`
   - `setVoiceSession` 每次都 `setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP])` 后 `setActive(true)`。
4. `backend/app/utils/qwen_relay.py`
   - `input_audio_buffer.speech_started` 会推进 epoch、取消当前响应、发 `interrupted`。
   - 当前客户端控制只接受 `stop / ping / playback`，没有用户显式打断控制。
5. `web/src/lib/fishAudioConversation.ts`、`web/src/lib/elevenLabsConversation.ts`
   - 没有统一外放门控；ElevenLabs 当前使用 SDK 的 `setMuted`，没有公开 immediate interrupt；Fish SDK 有 `setMicMuted()` 和 `interrupt()`。
6. Android `NativeAudioPlugin.java` 没有通话路由/模式支持。

## 初步判断（待真机验证）

- **高置信**：外放回声进入上游 VAD，触发 `speech_started`，AI 被自己打断；非 iOS 平台完全没有拦截。
- **高置信**：每次 AI 开始播放都重配 iOS 音频会话与关闭 ambient AudioContext，是不必要的抖动源，可能造成音量/路由变化。
- **中置信**：`.allowBluetoothA2DP` 与双工 `.playAndRecord` 组合可能导致路由切换或输入/输出不匹配。
- **待验证**：`.voiceChat` 语音处理本身是否系统性压低外放输出；不能在没有 A/B 数据前直接删除。

## 受控验证步骤

- 外放、用户安静：观察 `speech_started` 是否在 AI 播放中触发。
- 外放、用户真实插话：观察正常输入与自打断的时序差异。
- 同一设备、同一音量，记录修复前后连续 5 轮音频会话重配次数与主观音量。
- 耳机/蓝牙：验证自然插话、路由切换、通话结束恢复。
