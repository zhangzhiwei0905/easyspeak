# Implement — Web 端 PWA 前端

按依赖顺序执行；每步结束跑「验证」列。全程不碰 `backend/app/routers/quiz.py`、`review.py`（未提交改动所在）。

## 阶段 A：后端访问码登录

- [ ] A1 `backend/app/config.py`：Settings 增加 `WEB_ACCESS_CODE=""`、`WEB_USER_OPENID="web_owner"`
- [ ] A2 `backend/app/routers/auth.py`：新增 `POST /web-login`（见 design.md 契约）
- [ ] A3 `backend/tests/test_auth_web_login.py`：空码 404 / 错码 401 / 对码建用户返 JWT / 复用已有用户
- 验证：`cd backend && python -m pytest tests/test_auth_web_login.py -q`

## 阶段 B：工程脚手架

- [ ] B1 `npm create vite@latest web -- --template react-ts`；装 `react-router-dom vite-plugin-pwa lucide-react`
- [ ] B2 `vite.config.ts`：PWA 插件（manifest、registerType autoUpdate）+ dev 代理 `/api → localhost:8000`
- [ ] B3 `index.html`：viewport-fit=cover、双 theme-color、apple 元标签；`src/styles/tokens.css`（light+dark）+ `base.css`
- [ ] B4 `public/`：从 `miniprogram/audio` 复制音效；生成 PWA 图标（SVG → 192/512/180）
- 验证：`cd web && npm run build`

## 阶段 C：基础设施

- [ ] C1 `types/api.ts`：按 API map 定义 DailyContent/Phrase/Word/QuizQuestion/ReviewItem/LearnItem/Stats 等类型
- [ ] C2 `lib/api.ts`：get/post 封装 + Bearer 注入 + 401 静默重登重放 + 错误消息抽取
- [ ] C3 `lib/auth.ts` + `components/AccessGate.tsx`：访问码登录门
- [ ] C4 `lib/audio.ts`：speak(text, accent)、sfx('correct'|'wrong')
- [ ] C5 `hooks/useApi.ts` + `components/`（TabBar、Navbar、ProgressBar、PhraseCard、WordRow、EmptyState、Loading）
- [ ] C6 `App.tsx` 路由表 + AppShell（tab 五页内嵌 TabBar，其余全屏）
- 验证：`npm run build`；dev server 手测 Gate → 空 tab 页渲染

## 阶段 D：页面（核心闭环优先）

- [ ] D1 首页 `/`：日期条(前后翻+日历弹层)、推送卡、明日主题、短语/单词列表、进度、待复习入口
- [ ] D2 内容详情 `/detail/:id`：主题、简介、practice_tips、短语卡（展开例句）、单词区、入口按钮
- [ ] D3 学习 `/learn/:id/:type`：四阶段（曝光→理解→练习→掌握），草稿 localStorage 续学，结束 POST progress + report
- [ ] D4 复习 `/review`：overview（hero+记忆四态+日历+CTA）→ 会话（choice/reorder/word_select/spelling）→ summary
- [ ] D5 测验中心 `/quiz`：stats 条 + 闪电/主题（分类弹层）/错题/统计卡
- [ ] D6 答题 `/quiz-play`：choice/listening/reorder/word_select 四交互 + 计时（闪电）+ 提交 `/quiz/submit`；`/quiz-result` 出分
- [ ] D7 我的 `/profile`：统计卡、成就、设置入口；`/settings`（缓存清理、访问码、关于）
- [ ] D8 内容库 `/library`：搜索 `/daily/search`、分类 chips、分页列表；`/search` 独立页（历史+结果）
- [ ] D9 `/words/:contentId`、`/phrase/:id` 详情页
- 每页验证：build + 与 API 联调（本地 uvicorn dev 模式即可自动建 dev 用户）

## 阶段 E：PWA 收尾与整体验证

- [ ] E1 SW 缓存策略核对（API NetworkFirst、静态 precache）、离线打开 App Shell
- [ ] E2 深色模式全页走查（对照设计稿 07）
- [ ] E3 `npm run build && npm run preview` + 无头 Chrome 截图冒烟（登录→首页→tab 切换）
- [ ] E4 后端全量 `python -m pytest`
- [ ] E5 更新 CLAUDE.md（web/ 命令、结构）+ spec update + commit（与 quiz-logic-cleanup 改动分离提交）

## 回滚点

- 后端改动独立成 commit，可单独 revert。
- web/ 为新增目录，整目录删除即回滚。
