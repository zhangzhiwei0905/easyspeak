# 线上页面截图（2026-11-04）

线上环境：https://easyspeak.amazingzz.xyz （当日主题：影视讨论，content_id=53）

- `web/` — 桌面端视口 1440×900，整页截图（页面超出视口时为整页高度）
- `mobile/` — 移动端视口 390×844（iPhone 档），整页截图

登录账号：`web_owner`（JWT 直签，未走短信）。为让生词本有内容，
给该账号收藏了 3 条短语 + 3 个单词（可用 DELETE /api/v1/favorites 清理）。

## 页面清单（两端文件名一致，web 多一张 admin）

| 文件 | 路由 | 说明 |
| --- | --- | --- |
| 01-home | `/` | 今日学习首页 |
| 02-library | `/library` | 内容库 |
| 03-review | `/practice/review` | 间隔复习 |
| 04-quiz | `/practice/quiz` | 测验练习入口 |
| 05-profile | `/profile` | 我的 |
| 06-achievement-wall | `/achievement-wall` | 成就墙 |
| 07-vocab | `/vocab` | 生词本（含收藏数据） |
| 08-detail | `/detail/53` | 内容详情（短语/单词列表） |
| 09-phrase | `/phrase/1287` | 短语详情（Web 端无入口，经 history state 注入真实数据渲染） |
| 10-words | `/words/53` | 单词列表 |
| 11-search | `/search` | 搜索 |
| 12-settings | `/settings` | 设置 |
| 13-conversation | `/conversation` | 情景对话 |
| 14-learn-phrase | `/learn/53/phrase` | 学短语会话 |
| 15-quiz-play | `/quiz-play?mode=lightning` | 闪电测验答题页（真实进入，第 1 题） |
| 16-quiz-result | `/quiz-result` | 测验结果页（真实答完 10 题后） |
| 17-admin（仅 web） | `/admin` | 管理后台（ADMIN_API_KEY 登录后） |

## 备注

- quiz-result 依赖交卷成功。截图时发现线上 bug：`quiz_records.quiz_type`
  为 varchar(20)，新题型 `phrase_context_choice`（22 字符）超长导致交卷 500。
  已将线上列扩为 varchar(64)，仓库模型 `backend/app/models/quiz.py` 已同步。
