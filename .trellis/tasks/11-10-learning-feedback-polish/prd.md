# 学习反馈与个人统计体验优化

## Goal
改善学习、测验、复习的答题与完成反馈，确保桌面和移动端信息完整、交互一致。

## Background / Confirmed facts
- 初始 main 工作区干净；独立的 Qwen provider 任务不属于本次范围。
- 用户已批准建任务、最终方案及一次 ElevenLabs 付费音效生成；按子任务顺序实施。
- 平台按现有 React Web/PWA 与共用页面的 Capacitor 移动端规划，不修改 legacy miniprogram。
- 成就单行问题来自 `web/src/components/AchievementCelebration.css:228-241`：ceremony 首枚强制跨整行；已有单枚详情和统一“查看成就”弹窗，可复用 `web/src/components/AchievementCelebration.tsx:158-234`。
- 拼写完成不支持 Enter 继续：`web/src/pages/LearnSession.tsx:404-450` 将拼写完成排除；复习尚无统一 Enter 处理。
- `web/src/pages/Profile.tsx:66` 已在副标题显示累计学习天数，统计卡目前是连续学习、已掌握、累计答题（`web/src/pages/Profile.tsx:83-99`）。`backend/app/utils/activity.py:135-143` 按上海日期更新已有累计天数，不更改统计含义。
- 测验共享题目结构没有独立释义字段（`backend/app/schemas/quiz.py:13-24`）；解释不是释义，不可互相替代。
- 已确认本地 ElevenLabs key 已配置；只记录配置存在，不输出或写入凭据。音效生成尚未调用。

## Requirements / Acceptance
- R1 / AC1：多个新点亮成就在宽屏并排、小屏自适应换行；不再让首枚独占整行；保留单枚图案详情与唯一“查看成就”入口，汇总含本次全部成就和说明。
- R2 / AC2：Web 学习、测验、复习的有明确“继续”操作的反馈阶段 Enter 等同点击；拼写未完成/已完成分别提交/继续；同一次按键不跨两步，长按、输入法和弹窗不误推进。自评保留四个等级，不用 Enter 擅自选择。
- R3 / AC3：一次 ElevenLabs 生成约 1.5–2 秒、轻快有趣的胜利提示，无人声、不循环；学习保存成功、测验提交成功、复习最后一次保存成功后各播放一次；不重播历史结果，不与答题发音重叠；失败/自动播放受限不阻塞页面。
- R4 / AC4：学习、复习、测验所有题型正误反馈均展示目标单词/短语的中文释义；显示于作答后，不提前泄题；解释、正确答案、发音、收藏仍保留；缺失释义不捏造。
- R5 / AC5：复习完成图标、标题与说明在桌面和移动端统一对齐，避免文本对勾的字体基线差异。
- R6 / AC6：测验进度区移除“已答对 x 题”，保留题号、进度和现有连对提示，不额外引入负向连错激励。
- R7 / AC7：增加“累计学习 N 天”统计，与“连续学习”“已掌握”同组；复用 `total_study_days`，保留累计答题数据入口；移动端采用两列、宽屏四列，极端数值不溢出。

## Task map
- `.trellis/tasks/11-10-answer-feedback-consistency`：R2、R4、R6。
- `.trellis/tasks/11-10-completion-feedback-polish`：R1、R3、R5。
- `.trellis/tasks/11-10-profile-study-total`：R7。
- 父任务负责源需求、跨子任务集成验收与最终总结；按上述顺序实施。

## Cross-child acceptance
- 现有音效→目标发音→继续顺序与排队语义保持；完成音效只在成功保存后播放。
- 360/390/768/1024/1440/1920px 关键界面无横向溢出，浅深色与 reduced-motion 不退化。
- 前端 lint/build、相关 Playwright 与后端释义契约测试通过；无法验证的真机音频策略明确记录。

## Out of scope
初始实施范围不含部署；2026-11-10 用户追加授权上线、提交、归档，并一次确认三组工作提交及父子任务归档。发布范围为 Web/PWA 与限定的后端题目响应补丁。仍不同步原生工程、不修改 Qwen 接入、不改成就资格或学习天数口径、不重设计整站、不修改 legacy miniprogram、不自动重试付费生成、不执行 Git push。

## Approval gate
用户已评审并同意最终方案（2026-11-10），允许 start 与业务实现。音效三次请求分别单独授权，第三次成功，额度均已用完，不自动重试或再次调用。用户随后明确授权部署、提交与归档，并确认功能 / 发布准备 / 上线记录三组提交，之后归档本次父任务及三个子任务并记录会话；不包含 Qwen 任务或 Git push。
