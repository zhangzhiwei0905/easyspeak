# 验证记录

日期：2026-11-13

## 范围与边界

- 仅修改 React PWA 学习完成页、首页入口、学习/复习展示、前端音频工具和对应测试/规范。
- 未修改服务端打卡规则、复习调度、数据库或生产数据；浏览器测试全部 mock API/媒体，未调用真实付费合成。
- 保留 receipt-repair、语音提供商及其他任务的未提交改动，不纳入本任务。

## 验收映射

| 需求 | 结果 | 验证证据 |
| --- | --- | --- |
| R1 / AC1 单类型与整日打卡 | 通过 | `achievement-feedback.spec.ts` 覆盖单词/短语完成后 `daily_completed=false` 的对称继续打卡导航、`true` 的整日完成，以及旧响应 `undefined` 不猜测继续路径；持久化测试保留三态。 |
| R2 / AC2 首页继续学习 | 通过 | `experience.spec.ts` 覆盖服务器/本地进度入口、零进度 `开始学习`、草稿/待保存优先级及六种宽度首页回归。 |
| R3 / AC3 当前与下一项预取 | 通过 | 无需 hover 即请求当前和下一项目标/例句；响应正文消费、成功去重、HTTP 失败重试及并发队列去重均有定向回归。 |
| R4 / AC4 仅第一阶段连播 | 通过 | 验证目标 `ended` 后对应 Fish 例句只播放一次；手动切例句不重复连播，切卡后旧例句不串播。第四阶段现有多宽度用例断言揭示答案只有一次目标 TTS，无例句连播。 |
| R5 / AC5 音频失败放行 | 通过 | `play()` rejection、同步 media error、 stalled Promise 均释放一次排队 Continue；挂起场景由现有 15 秒安全超时放行，双击不会重复推进。正常 SFX→目标发音→继续顺序由原有测试保持。 |
| R6 / AC6 自评按钮居中对称 | 通过 | 360/390/768/1440px、明暗主题均验证两列等宽、中心差不超过 1px、无页面横向溢出；人工检查 390px 截图。 |
| R7 / AC7 移动端单行拼写 | 通过 | 360/390px 使用 11 字母 `serendipity` 验证单行、11 个稳定轨道、字母不溢出槽位且页面无横向溢出；短语词块回归保持原布局。 |
| R8 / AC8 复习页精简 | 通过 | `memory-projection.spec.ts` 验证复习会话无 `开题时状态` 和记忆徽章，总览两状态与聚合复习节奏保留，不请求详细队列。 |
| AC9 全量质量门槛 | 通过 | 补充定向回归 13/13；最终 Web 全量三个顺序分片 195 + 164 + 155 = 514/514；lint、build、`git diff --check` 通过。 |

## 执行记录

```text
npm test -- --grep "stalled answer|manual example|changing exposure|mobile word spelling|mastery controls"
13 passed

EASYSPEAK_SCREENSHOT_DIR=/tmp/easyspeak-learning-polish-full npm test -- --shard=1/3
195 passed

EASYSPEAK_SCREENSHOT_DIR=/tmp/easyspeak-learning-polish-full npm test -- --shard=2/3
164 passed

EASYSPEAK_SCREENSHOT_DIR=/tmp/easyspeak-learning-polish-full npm test -- --shard=3/3
155 passed

npm run lint
passed

npm run build
passed; only the existing large-chunk advisory

git diff --check
passed
```

最终全量采用三个顺序分片，是因为审查期间重复启动的测试进程被停止，早期不完整运行不计入结果。上述三个分片覆盖最终代码和全部 514 项测试。

## 视觉与真机限制

- 截图写入 `/tmp/easyspeak-learning-polish-full`，未覆盖设计资产。
- 已人工检查 390px 学习完成页和自评操作区，文案、成就、固定按钮与内容无重叠。
- 移动浏览器仿真不能证明 iOS/Android 真机自动播放策略、静音开关、系统音频中断和真实网络缓存表现；上线后仍需真机人工验证目标→例句连播与失败重试。

## 审查闭环

审查未发现明确实现阻断问题。指出的 AC4 手动切换/切卡、AC5 答题音频挂起、AC7 长单词三个验证缺口均已补充测试，并在定向及全量回归中通过。规范中遗留的“开题状态”旧描述也已同步删除。

## 上线结果

- 功能提交：`bc697d0`；发布准备：`757598d`。
- 版本：**0.14.0 -> 0.14.1**；Web 发布标识：`20261113-101041`。
- API 激活：2026-11-13 10:13:31 Asia/Shanghai；Web 激活：2026-11-13 10:14:00 Asia/Shanghai。
- 公网与服务器本地健康接口均返回 `0.14.1`，最终发布阶段为 `live`。
- 95/95 当前资源与 6/6 旧版哈希资源校验通过；设置页和管理员更新日志一致。
- 真实发布包相关回归 120/120 通过；业务 API mock、Service Worker 禁用，生产写入和付费调用均为 0。
- 完整证据与回滚信息见 `docs/deployments/2026-11-13-learning-completion-audio-mobile-polish.md`。
