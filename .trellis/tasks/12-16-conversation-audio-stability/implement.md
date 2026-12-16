# 音频稳定性执行计划

## Order

1. 建立元数据诊断与受控复现，锁定证据。
2. 抽出共享路由/门控状态机，先接入 Qwen/Gemini 自有 PCM 路径和中断控制。
3. 验证并接入 Fish/ElevenLabs 的供应商门控能力，不支持的能力显式降级。
4. 修复 iOS 音频会话生命周期；补 Android 路由能力和旧壳兼容。
5. 真机对照验证、回归测试与证据归档。

## Checklist

- [ ] 在动手改行为前，记录当前代码锚点和基线：使用 `12-16` 音频诊断协议复现外放自打断、AI 原话转录、音量下降；不保存原始音频或转录文本（真机基线复现待补测）。
- [x] 新增共享音频协调层（`web/src/lib/conversationAudio.ts`）：路由分类、`echo_safe/full_duplex` 判定、250ms 尾音门控状态机、显式打断顺序与清理；为不支持路由判断的平台提供 `unknown -> echo_safe`。
- [x] 改造 `qwenConversation.ts`：用共享 gate 替换 `filterCaptureFrame()`；避免 `refreshIOSCaptureAudioSession()` 在 AI 每次开始播放的热路径反复重建会话。
- [x] 在 Qwen/Gemini 中继增加受认证的 `{type:"interrupt"}` 控制，复用 epoch 取消逻辑，幂等且不写入用户转录/不改变计费；补服务端回归（`test_explicit_interrupt_in_qwen_and_gemini_relays`）。
- [x] 为 `fishAudioConversation.ts` 接入 `setMicMuted` 门控与 `interrupt()`；为 `elevenLabsConversation.ts` 接入共享门控并按能力显式降级，不渲染假打断。
- [x] iOS：`SceneDelegate.swift` 增加幂等 `ensureVoiceSession`、只读路由、路由/中断/媒体重置通知，移除语音模式 `.allowBluetoothA2DP`；`audio.ts` 仅在 `0 -> 1` 跃迁配置会话并消除热路径 `refreshIOSCaptureAudioSession` 震荡（已通过 `xcodebuild` 模拟器 Debug 编译；真机 A/B 声学效果待测）。
- [x] Android：`NativeAudioPlugin.java` 增加只读 `getAudioRoute`、`AudioDeviceCallback` 与 `setVoiceSession`（受本机缺少 Java Runtime 阻塞尚未执行 `./gradlew assembleDebug`；真机声学待测）。
- [x] 新增 4KB 上限的元数据诊断打包与上送（`POST /sessions/{id}/audio-diagnostics`）；白名单校验；不进入计费（`test_audio_diagnostics_allowlist_size_and_storage`）。
- [x] 补自动化测试（`web/tests/conversation-audio-stability.spec.ts`、`backend/tests/test_conversation_experience.py`）：gate 状态机、250ms 尾音、显式打断先停播后开闸、iOS 有线耳机 `full_duplex` 与零会话震荡、Qwen/Gemini 中断幂等、诊断白名单与 4KB 限制。
- [ ] 执行真机矩阵并记录设备型号/系统/供应商/路由/结果；未测组合明确列为未验证。

## Validation

```bash
backend/.venv/bin/python -B -m unittest backend.tests.test_qwen_realtime backend.tests.test_gemini_live backend.tests.test_conversation backend.tests.test_fish_audio -v
cd web && npm run lint
cd web && npm run build
cd web && npx playwright test qwen-conversation.spec.ts gemini-conversation.spec.ts fish-audio-conversation.spec.ts ios-conversation-audio.spec.ts ios-audio-recovery.spec.ts conversation.spec.ts
```

原生壳编译和任何真机安装需要相应工具链/设备与用户确认；若环境不具备，记录未执行，不以浏览器 mock 代替。

## Manual acceptance record (to fill during implementation)

| 设备/系统 | 形态 | 供应商 | 路由 | 自打断 | AI 原话误识别 | 音量 | 真实打断 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 待填 | iOS 原生 | 当前线上/全部启用 | 外放 | 待测 | 待测 | 待测 | 待测 | 未验证 |
| 待填 | iOS 原生 | 当前线上/全部启用 | 蓝牙耳机 | 待测 | 待测 | 待测 | 待测 | 未验证 |
| 待填 | Android 原生 | 当前线上/全部启用 | 外放/耳机 | 待测 | 待测 | 待测 | 待测 | 未验证 |
| 待填 | 移动 PWA | 当前线上/全部启用 | 外放/耳机 | 待测 | 待测 | 待测 | 待测 | 未验证 |

## Review gates

- **Gate A**：交付说明必须区分“代码已改”“自动化通过”“真机通过”，不能混淆。
- **Gate B**：禁止把 VAD 自打断仅归因于提示词或仅修改本地播放；必须确认门控发生在发送给上游之前。
- **Gate C**：检查诊断数据样例，确认无音频、转录、令牌、个人设备名等敏感信息。
- **Gate D**：iOS 音频会话改动必须有路由切换、来电/系统中断、通话结束恢复的测试或明确未测记录。

## Rollback

- 共享 gate 可按平台/供应商回退为透传；保留日志以继续排查。
- Qwen/Gemini 新 `interrupt` 控制与旧客户端兼容：旧客户端不发送该控制，服务端行为不变。
- 原生音频会话改动需新壳；回滚应用版本即可恢复原行为，不涉及数据库变更。

## Verification Record (2026-12-16)

- 自动化通过：后端 122 passed（含中断与诊断测试）、前端 `oxlint` / `tsc -b` / `vite build` 通过、86 个对话 Playwright 用例通过（含 `conversation-audio-stability.spec.ts`、`ios-conversation-audio.spec.ts`、`ios-audio-recovery.spec.ts`）。
- 原生编译：iOS Simulator Debug (`xcodebuild ... -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO build`) `BUILD SUCCEEDED`；Android `./gradlew assembleDebug` 因本机未安装 Java Runtime 未完成。
- 真机未验证（Gate A）：iPhone / Android 真实外放、蓝牙耳机与系统中断恢复尚未在物理真机实测。
