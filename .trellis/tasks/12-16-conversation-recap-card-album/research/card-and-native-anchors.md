# 卡片与原生相册实现锚点

## 选定设计稿

- 画廊：`/Users/zhang/.codex/visualizations/2026/12/16/01a27ddf-3b4d-72a3-92cc-094880c67d97/card-demo/index.html`
- 可编辑稿：`.../card-demo/cards.html`（品牌气泡样式约 182–402 行，示例 markup 约 1303–1361 行）
- 选定图：`.../card-demo/01-bubble.png`
- 其他方向稿（深夜舞台、淡紫笔记、薄荷开麦、紫色海报）仅作过备选，**不混用**；四态统一使用 01 品牌气泡骨架。

关键视觉参数：

- `1080×1350`，背景 `#fffdf5`，文字 `#253044`，次文字 `#59657c`，描边 `#252b3a`，紫 `#6434df`，薄荷 `#9bf1cd`，琥珀 `#ffd05b`，粉 `#ff78c5`。
- 页头图标 `web/public/icons/app-20261106-512.png`（64×64、3px 描边、16px 圆角）；字体 `web/public/fonts/playful/host-grotesk.ttf`、`instrument-sans.ttf`。
- 大气泡白底、4px 描边、42px 圆角、右下 12px 紫色硬阴影、左下小三角。
- 页脚“开口，就是进步。” + `M.D`。

## 原生现状

- Capacitor `8.6.0`（根 `package.json`），无照片/相册插件。
- iOS 本地插件模式：`ios/App/App/SceneDelegate.swift` 中 `NativeAudioPlugin`，由 `EasySpeakBridgeViewController.capacitorDidLoad()` 调 `bridge?.registerPluginInstance(...)`；当前 `Info.plist` 只有麦克风用途说明。
- Android 本地插件模式：`NativeAudioPlugin.java`、`NativeUpdaterPlugin.java`，在 `MainActivity.onCreate()` 显式 `registerPlugin(...)`；`variables.gradle` 为 minSdk 24 / compileSdk 36 / targetSdk 36；当前 Manifest 无存储权限。
- JS 桥模式：`web/src/lib/nativeAudio.ts` 与 `web/src/lib/mobileUpdater.ts` 使用 `registerPlugin`，并在功能不可用时安全回退，避免旧壳 OTA 崩溃。

## 测试与入口现状

- 对话结束状态：`web/src/pages/Conversation.tsx`；历史详情：`web/src/pages/ConversationHistory.tsx`。
- 现有 Playwright 使用 `mockApp` 拦截 API 与 `page.evaluate(() => import('/src/lib/...'))` 直接测试模块，可在新测试中沿用。
- 真实相册权限、照片落盘、系统分享面板与旧壳行为只能人工/真机验收，自动化只覆盖前端编排和原生桥契约。
