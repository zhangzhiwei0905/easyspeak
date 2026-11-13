# 实施计划

## 1. 完成状态与入口

- [x] 修改 LearnSession 完成页，按显式 daily_completed 区分单类型打卡、整日打卡和旧响应。
- [x] 添加另一类型继续打卡导航，保留保存中禁用与全部完成后复习入口。
- [x] 修改 Home 主按钮，在已有进度且未完成时显示“继续学习”。
- [x] 更新完成页与首页 Playwright 测试，映射 AC1/AC2。

## 2. 音频预取、连播与错误恢复

- [x] 让 prefetchTts 消费成功响应正文后再标记完成，保留去重、并发与失败重试。
- [x] 曝光阶段预取当前/下一项例句，并仅在该阶段实现目标 ended → 当前例句的一次连播。
- [x] 提前注册答题音频事件，修复 useAnswerAudio 异常/中止路径的 advancing 释放与失败放行。
- [x] 添加预取、播放顺序、取消和同步/异步错误回归，映射 AC3/AC4/AC5。

## 3. 学习/复习布局

- [x] 两个 mastery 按钮改为等宽两列并验证固定操作区几何。
- [x] 字母拼写采用单行紧凑 grid，验证 360/390px 与长单词，不影响短语词块。
- [x] 删除 Review 开题状态行，保留总览统计。
- [x] 映射 AC6/AC7/AC8。

## 4. 质量与规范

- [x] 先跑 learning-quality、experience、achievement-feedback、answer-feedback-consistency、
  memory-projection、completion-audio 等相关测试。
- [x] 使用临时截图目录执行 Web 全量 Playwright、lint、build、git diff --check，满足 AC9。
- [x] 根据最终实现更新 learning-feedback.md / web-experience.md 和 verification.md。
- [x] 只提交本任务文件；保留 receipt-repair 和其他任务的脏文件。部署、提交与归档已获用户授权。

## 回滚点

每组改动均可独立回退：完成页/Home 文案与导航；audio.ts/useAnswerAudio/LearnSession
曝光音频；CSS/Review 展示。没有数据库迁移、后端接口或生产数据回滚要求。
