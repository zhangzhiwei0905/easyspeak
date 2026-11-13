# 学习打卡引导、音频与移动端优化技术设计

## 1. 边界与现状

本任务只修改 React PWA 的学习完成页、首页入口、学习/复习展示和前端音频工具。
服务端现有 `LearnReportResponse.daily_completed` 已是整日完成的权威值，不新增接口、
不改数据库或复习调度。当前相关位置：

- `web/src/pages/LearnSession.tsx:87`：答题音频序列；`:214`：曝光自动发音与下一项
  目标预取；`:754`：字母/词块拼写；`:887`：完成标题与固定操作。
- `web/src/pages/Home.tsx:70`：入口解析、今日进度和主按钮文案。
- `web/src/lib/audio.ts:160`：共享 TTS cue/play；`:278`：两路并发预取。
- `web/src/hooks/useAnswerAudio.ts:29`：Continue 等待音频 Promise。
- `web/src/pages/Review.tsx:508`：开题状态徽章。
- `web/src/styles/experience.css:378`：自评按钮四列轨道；`:395`：拼写控件。

## 2. 单类型完成与首页入口

完成页保留现有保存门槛：`saved && dailyCompleted === true` 才显示“今日打卡完成”。
当 `saved && pendingSave.current?.dailyCompleted === false` 时，表示新服务端已明确否定
整日完成，可安全显示当前类型的“短语打卡/单词打卡”和另一类型的继续打卡按钮。
旧服务端缺字段（`undefined`）仍显示“学习完成！”且不猜测另一类型状态。

继续另一类型直接导航到 `/learn/{contentId}/{otherType}`，让既有 session 接口判断该类型
是否有内容、是否已完成及是否过期。部分完成时主按钮用于继续打卡，不再把“去复习”
放在主路径；全部完成后的“去复习”和“返回今日”不变。

首页在现有 pendingSave、resumable、nextReview、allDone 分支之后增加
`completed > 0 || entry.phraseDone || entry.wordDone` 判断，显示“继续学习”。
这样服务器进度和已完整保存的本地结果都可驱动文案，具体草稿/待保存文案仍优先。

## 3. 曝光音频预取与顺序

`prefetchTts` 保持相同 URL、两路并发和 inflight/done 去重。成功响应必须读取
`arrayBuffer()` 到结束后才写入 `prefetchDone`；响应非 2xx 或正文读取失败不标记完成，
finally 释放 inflight 后允许下一次重试。对象 URL、内存 Blob 缓存和全课程预取均不引入，
避免额外生命周期与内存占用；浏览器 HTTP/SW 与后端缓存继续负责后续读取。

曝光 effect 明确预取当前目标、当前例句、下一项目标、下一项例句。当前例句不再仅依赖
`SpeakButton` 挂载副作用。目标播放仍使用共享 TTS 元素，并为其注册一次性 `ended`
监听：仅当全局 audioState 仍对应该目标时播放当前例句。effect cleanup 移除监听。
手动改播其他音频会改变 audioState，因此旧目标 ended 不会重复触发例句；无例句、
切换卡片、播放错误均不连播。第四阶段不注册此监听。

## 4. 音频失败放行

`playAnswerAudio` 在等待目标音频时，先注册 `ended/error/abort` 和超时，再调用 play，
消除 play 内同步触发 error 时错过事件、只能等待 15 秒的窗口。所有结束路径保持幂等。

`useAnswerAudio.advance` 用统一 `try/finally` 释放 `advancing`，包括 aborted 提前返回；
等待音频 Promise 时按 best-effort 失败放行，音频异常不跳过真正的 next action。
`start` 将意外音频 rejection 转为已处理的完成结果，具体媒体错误仍由现有 audio helper
上报和 toast，避免未处理 rejection。正常 SFX→目标发音→一次 Continue 的顺序不变。

## 5. 布局与复习精简

- `.mastery-btns` 改为两个 `minmax(0, 1fr)` 等宽轨道，宽度 100%，两个按钮自然居中。
- 仅字母拼写的 slots 增加修饰类和按字母数定义的 grid 轨道；移动端缩小槽位内边距、
  容器间距，slot `min-width: 0`，保持单行。短语 word tiles 沿用可换行 flex。
- 删除 Review 会话的开题状态行及未再使用的 `MemoryBadges` import；总览和 MemoryQueue
  组件本身保留。

## 6. 兼容、风险与回滚

- 不改变提交 payload、第一答证据、复习晋级、成就或完成音效门槛。
- 自动连播只发生在曝光阶段；Continue 失败放行只改变异常路径，不允许重复推进。
- 预取范围限制当前/下一项，避免整课后台下载；移动真机自动播放策略仍需人工验证。
- 回滚可按前端文件组恢复，无数据库或后端运行时依赖。

## 7. 验证设计

新增/更新 Playwright 覆盖：单类型/双类型/旧响应完成页、首页进度文案、当前与下一项
例句预取、目标→例句实际 play/ended 顺序、手动切换不串播、同步 media error 和 rejected
Promise 的 Continue 放行、两按钮几何、长单词单行拼写、复习开题状态移除。

运行相关套件后，执行 `EASYSPEAK_SCREENSHOT_DIR=/tmp/... npm --prefix web test`、
lint、build 和 `git diff --check`。浏览器均 mock API/媒体，不写生产或调用付费服务。
