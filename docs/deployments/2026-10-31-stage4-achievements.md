# Release 20261031-150137 — 拼写环节恢复 + 成就进度条 + 历史内容仅查看

## Deployment

- Date: 2026-10-31, Asia/Shanghai. Git commit: `e8f0164`. Backend + web both redeployed.

### Changes

1. **拼写环节恢复**：web 移植时后端只移植了阶段 2/3 的题目生成，
   `LearnPhraseItem/LearnWordItem` schema 均无 `stage4_quiz` 字段（前端与小
   程序的拼短语消费逻辑一直在），这是"学习没有拼写"的原因。现在后端重新生成：
   短语 = 词块拼写（目标词 + 同主题 2 个干扰词块，`word_select`）；单词 = 字母
   拼写（目标字母 + 2~3 个混淆字母，新增 `letter_select`），前端回忆阶段两种
   都支持。
2. **成就进度条**：`/user/achievements` 按实时统计返回
   `progress/target/suffix`（如 streak_3 = 2/3 天；quiz_accuracy 显示正确率%，
   满条还需 ≥20 题）。Profile 成就足迹渲染进度条，已解锁显示"已完成"。
3. **首页日历移除**：点击日期弹出的 CalendarSheet 会白屏，已整体删除该入口
   与组件；日期保留为纯文本，历史浏览走内容库。
4. **历史内容仅查看**：`/learn/session` 返回 `content_date`；新开历史日期的学
   习会看到"历史内容不能重复学习"提示页（未完成草稿仍可续学），Detail 页历
   史内容用"回今天学习"替换学短语/学单词按钮。

## Verification

- Local: backend 79/79 tests（新增 stage4 生成 6 个、成就进度 1 个）、
  web 35/35 Playwright（新增词块拼写全流程、历史拦截、历史详情+进度条 3 个）、
  lint 0 warnings。
- Live: 今日 session 的 word/phrase item 均带 stage4（`discount` 字母块、
  `Suit up!` 词块）；历史 session（10-27）带 `content_date` 供前端拦截；
  成就接口返回真实进度（first_learn 1/1、learn_10 4/10、streak_3 2/3 天）；
  新 bundle 哈希一致、三代历史资源均 200、公共 API 与词典接口正常。

## Rollback

Web: `web` symlink → `releases/web-backup-20261031-150137`。Backend: 重同步
上一版代码重建容器（无 schema 变更，本次后端无表结构改动）。
