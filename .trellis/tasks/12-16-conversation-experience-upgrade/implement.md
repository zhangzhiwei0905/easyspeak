# 对话体验升级执行计划

## Dependency order

1. 音频稳定性（P0，所有语音能力的基础）
2. 偏好、会话快照与统一提示词
3. 英文提示与 AI 译文
4. 隐藏时间线、收尾、挂断总结与内容分级
5. 品牌气泡卡、历史入口与系统相册

父任务本身不新增独立业务代码；父任务负责跨任务契约、集成验收和发布前人工检查。

## Checklist

- [ ] 先完成 `12-16-conversation-audio-stability` 的元数据诊断、门控和原生音频会话修复（代码、自动化单测/E2E 与 iOS Simulator 编译已完成；待至少一台物理真机实测与 Android JDK 编译）。
- [x] 完成 `12-16-conversation-preferences-prompt`：偏好表/API、会话快照、统一提示词组装、四供应商接入、统一最终消息信封；回归现有供应商和额度会话。
- [x] 完成 `12-16-conversation-hints-translation`：提示预取/缓存/即时兜底、右上角译文开关、设置展示开关、实时与历史按需翻译。
- [x] 完成 `12-16-conversation-wrapup-recap`：隐藏时间线、末段收尾、主动挂断/异常收口、最终转录归一、证据分级与异步复盘。
- [ ] 完成 `12-16-conversation-recap-card-album`：品牌气泡卡四态、Canvas 预览/导出、结束与历史入口、iOS Simulator 编译与 Web 兜底已完成；待 Android JDK 编译、多视口视觉比对与真机相册实测。
- [x] 父任务自动化联调（`test_conversation_experience.py` 与 `conversation-experience-upgrade.spec.ts`）：覆盖实时教练 + 提示 + 翻译 + 挂断 + 卡片，以及沉浸畅聊 + 四态卡片重开。
- [x] 检查父任务 PRD 与执行边界，区分自动化证据与真机/JDK 待测项，未验证项不勾为通过。
- [x] 检查 `git status --short` 工作区变更，仅包含本任务相关改动与仓库既有的未触碰脏文件。

## Validation

每个子任务先跑与其改动最接近的定向测试，再在父任务收口时跑完整回归：

```bash
backend/.venv/bin/python -B -m unittest backend.tests.test_conversation backend.tests.test_conversation_scenario backend.tests.test_quota backend.tests.test_qwen_realtime backend.tests.test_gemini_live backend.tests.test_fish_audio -v
backend/.venv/bin/python -B -m unittest discover -s backend/tests -t backend -v
cd web && npm run lint
cd web && npm run build
cd web && npx playwright test conversation.spec.ts conversation-topic.spec.ts qwen-conversation.spec.ts gemini-conversation.spec.ts fish-audio-conversation.spec.ts ios-conversation-audio.spec.ts ios-audio-recovery.spec.ts
cd web && npm test
```

新增测试至少覆盖：

- 偏好默认值、跨端持久化、会话快照隔离、旧数据兼容。
- 提示预取命中/未命中/失败/过期、并发去重、不写入转录或提示词。
- 译文开关持久化、只翻 AI 最终消息、批量/单条缓存、失败重试、历史页按需翻译。
- 10 分钟隐藏时间线、低余额缩短、收尾幂等、主动挂断、迟到转录、幂等复盘与确定性降级。
- 四类复盘内容证据约束、XSS/HTML 注入、超长输入、模型非法 JSON。
- 卡片四态截图回归（360/390/768/1440 视口 + `1080×1350` 导出）、长文本、字体加载失败兜底、相册插件能力检测与失败分支。

## Review gates

- **Gate 1（音频）**：没有真机验证结论前，不把“外放问题已修复”写成已完成；不使用提示词掩盖 VAD 自打断。
- **Gate 2（提示词）**：逐供应商检查最终有效提示词，确保沉浸畅聊不会被基础提示词要求纠错；管理员自定义 Gemini prompt 仍保留。
- **Gate 3（隐私）**：检查日志、错误上报、网络请求和响应中不含原始音频、密钥、令牌、完整转录或内部提示词；ElevenLabs 的会话提示词覆盖例外按设计说明验收。
- **Gate 4（性能）**：提示点击路径无模型同步等待；翻译/复盘不阻塞音频和挂断结算；超时和限频可触发兜底。
- **Gate 5（原生）**：iOS/Android 插件编译、权限文案、拒绝权限、保存成功路径都有记录；未经确认不提交商店或发布 OTA。

## Rollback points

- 音频门控可回退到原透传路径，但保留关闭时的诊断信息。
- 文本智能能力可按接口/功能开关停用；关闭复盘模型时仍返回确定性卡片数据。
- 新增表/列只增不删，回滚应用代码无需数据库回滚。
- 相册保存失败或旧壳无插件时回退系统分享/下载，不改变会话结算和历史记录。

## Verification Summary (2026-12-16)

### Automated Verified
- **后端单测**：`backend/.venv/bin/python -B -m unittest backend.tests.test_conversation backend.tests.test_conversation_scenario backend.tests.test_quota backend.tests.test_qwen_realtime backend.tests.test_gemini_live backend.tests.test_fish_audio backend.tests.test_conversation_experience -v` — **122 passed**。
- **前端校验与 PWA 构建**：`npm --prefix web run lint`（0 errors；仅无关文件 7 个既有 warning）、`npm --prefix web run build`（`tsc -b` + `vite build` 通过，生成 `web/dist/sw.js`）。
- **Playwright E2E（9 个对话 spec 共 86 passed）**：
  - `conversation.spec.ts`、`qwen-conversation.spec.ts`、`ios-conversation-audio.spec.ts`、`ios-audio-recovery.spec.ts`、`conversation-audio-stability.spec.ts`、`conversation-experience-upgrade.spec.ts`（75 passed）
  - `conversation-topic.spec.ts`、`gemini-conversation.spec.ts`、`fish-audio-conversation.spec.ts`（11 passed）
- **iOS Simulator Debug 原生构建**：`xcodebuild -project ios/App/App.xcodeproj -scheme App -sdk iphonesimulator -configuration Debug build CODE_SIGNING_ALLOWED=NO` — **`BUILD SUCCEEDED`**。

### Pending Physical-Device / Local JDK Verification
1. 本地安装 JDK / Android Studio JBR 后执行 `cd android && ./gradlew assembleDebug`。
2. 物理 iPhone 与 Android 真机验证外放/蓝牙回声门控、路由器切换及来电中断恢复（`12-16-conversation-audio-stability`）。
3. 物理 iPhone（Photos `.addOnly`）与 Android（API 29+ `MediaStore` / API 24-28 授权及分享表）实机验收及多视口卡片人工视觉对比（`12-16-conversation-recap-card-album`）。
