# 品牌气泡复盘卡与相册保存执行计划

## Order

1. 卡片数据校验与 1080×1350 布局/绘制引擎
2. 预览弹窗、结束页与历史详情入口
3. 本地相册桥与 Web/旧壳兜底
4. 自动化、视觉与真机验收

依赖：第 1–2 步需要 `12-16-conversation-wrapup-recap` 的 payload/状态类型与接口；开发时先用与 PRD 一致的四态夹具，接口合入后替换，不复制另一套数据定义。

## Checklist

- [x] 新增 `web/src/lib/recapCard/`：`model.ts`、`text.ts`、`layout.ts`、`draw.ts` 实现四态校验、字素切分/测量、纯数据布局与 `1080×1350` Canvas PNG 导出。
- [x] 固化选定 01 品牌气泡卡视觉与单源 Canvas 渲染（预览与导出共用同一位图，隔离应用深浅主题）。
- [x] 实现四态布局（`full`、`coach`、`light`、`open_mic`）与防溢出逐级缩放。
- [x] 实现字体（Host Grotesk / Instrument Sans）及 `app-20261106-512.png` 加载降级与关闭释放。
- [x] 实现 `RecapCardDialog.tsx` 与 `ConversationRecapEntry.tsx`、`conversationRecap.ts`，并在 `Conversation.tsx` 结束态与 `ConversationHistory.tsx` 详情页接入。
- [x] 新增 `web/src/lib/nativeMedia.ts`、`ios/App/App/NativeMediaPlugin.swift`（`SceneDelegate.swift` + `Info.plist` + `project.pbxproj`）、`android/.../NativeMediaPlugin.java`（`MainActivity.java` + `AndroidManifest.xml`），覆盖 Web Share / `<a download>` 回退与并发保护。
- [x] Playwright 自动化校验（`web/tests/conversation-experience-upgrade.spec.ts`）与后端级联校验：验证四态 `1080×1350` 导出、下载回退、历史详情重开、删除级联与重试逻辑（假桥全分支独立前端 Spec 待按需补齐）。
- [ ] 视觉验收截图（360/390/768/1440px 浅色/深色对比 01 参考稿）人工逐像素比对。
- [ ] 原生编译与真机相册矩阵：iOS Simulator Debug 编译已通过；Android `./gradlew assembleDebug` 因本机缺少 Java Runtime 待执行；iOS Photos `.addOnly` 与 Android `MediaStore` 真机权限/保存流程待实测。

## Validation

```bash
cd web && npm run lint
cd web && npm run build
cd web && npx playwright test conversation-recap-card.spec.ts conversation.spec.ts conversation-wrapup-recap.spec.ts conversation-topic.spec.ts
```

布局与导出测试建议：

- 在 Playwright 中动态 import `/src/lib/recapCard/...` 或在测试页挂载 `RecapCardDialog`；对四态与极端文本断言布局矩形、`layout.fits`、Canvas 尺寸。
- 将预览 Canvas 与导出 Blob 解码到同尺寸 Canvas，对比像素摘要，验证单源渲染；校验 PNG 魔数与宽高 `1080×1350`。
- 图片与字体请求全部走本地/测试夹具；断言保存流程没有新增上传卡片或复盘文本的网络请求。
- 原生桥在前端用可注入的 fake adapter 测全部结果分支；Swift/Java 单独编译并用真机验证，不用 mock 代替相册验收。

原生编译（需本机 Xcode / Android SDK；发布前另行确认）：

```bash
cd ios/App && xcodebuild -project App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
cd android && ./gradlew assembleDebug
```

## Review gates

- **Visual gate**：四态都必须是同一 01 品牌气泡卡，不是把其他四套方向稿拼进来；参考稿与导出图并排检查字体、层级、阴影、圆角和页脚。
- **Fidelity gate**：每张卡的引用/原句/起步句都能在复盘 payload 找到；`open_mic` 无分数、无虚假引用；`light` 不出现纠错措辞。
- **Parity gate**：禁止 DOM 预览另一套排版；必须验证预览与导出像素一致且尺寸为 `1080×1350`。
- **Truthful-save gate**：任何非原生成功路径都不能显示“已保存到系统相册”；旧壳缺少插件必须安全回退。
- **Privacy gate**：卡片生成无上传请求；日志/埋点不含复盘文本；关闭后 Canvas 和 Object URL 已清理；历史删除后卡片不可恢复。
- **Native gate**：iOS/Android 编译通过且权限流程有记录；未进行的真机项不得勾为完成，未经确认不提交商店或发布 OTA。

## Rollback

- 隐藏入口可立即回退到只显示文字复盘；不影响历史数据、复盘 API 与额度。
- 原生插件为增量能力；旧壳始终有分享/下载兜底，回滚前端即可退回 Web 路径。
- 卡片绘制逻辑与后端 payload 解耦，可单独调整视觉而不改数据库或复盘生成结果。

## Verification Record (2026-12-16)

- Web 与 E2E：`oxlint` 0 errors、`tsc -b` + `vite build` 通过；`conversation-experience-upgrade.spec.ts` 实测挂断自动开卡与历史页 4 种卡片 (`full`/`coach`/`light`/`open_mic`) `1080×1350` 渲染及 `<a download>` 下载命名。
- iOS Native：`xcodebuild -project ios/App/App.xcodeproj -scheme App -sdk iphonesimulator -configuration Debug build CODE_SIGNING_ALLOWED=NO` — `BUILD SUCCEEDED`。
- 未完成项：Android `./gradlew assembleDebug` 因本机缺少 Java Runtime (`Unable to locate a Java Runtime`) 阻塞；多视口深浅主题人工视觉对比与 iOS/Android 真机相册权限保存实测待完成。
