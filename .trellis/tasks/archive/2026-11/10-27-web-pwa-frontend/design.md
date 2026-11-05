# Design — Web 端 PWA 前端

## 技术选型

- **Vite 5 + React 18 + TypeScript + react-router-dom v6**：标准、零魔法、构建产物纯静态。
- **vite-plugin-pwa（Workbox）**：manifest、SW 缓存（App Shell 预缓存 + API stale-while-revalidate）、iOS 元标签。
- **样式**：无 UI 框架。全局 `src/styles/tokens.css`（自然有机 token，与 app.wxss 1:1）+ `base.css`（btn/card/tag/progress 等原子类）+ 每页一个普通 CSS 文件。理由：设计系统高度定制，引组件库只会对抗它。
- **图标**：`lucide-react`（与设计预览一致的线性图标）。
- **状态**：不引全局 store。服务端数据用轻量 `useApi(key, fetcher)` hook（自带 loading/error/refresh）；会话级状态（学习/复习/答题进度）放页面 state。Token/访问码放 localStorage。

## 目录结构

```
web/
  index.html            # PWA 元标签、深色 theme-color
  vite.config.ts        # react() + VitePWA + /api 代理到 localhost:8000
  src/
    main.tsx  App.tsx   # 路由表 + AppShell（TabBar / 安全区）
    styles/tokens.css base.css
    lib/api.ts          # fetch 封装：Bearer 注入、401 重登录、错误 toast
    lib/auth.ts         # web-login、token 存取、ensureAuth
    lib/audio.ts        # TTS（有道→百度兜底）、SFX（correct/wrong.wav）
    lib/format.ts       # 日期/序号等
    hooks/useApi.ts
    components/         # TabBar, Navbar, PhraseCard, WordRow, ProgressBar, ...
    pages/              # 13 页，路由与小程序 pages 一一对应
    types/api.ts        # 后端 schema 的 TS 类型（对齐 API map）
public/
  icons/                # PWA 图标（terracotta 圆角方块 + "E"）
  audio/correct.wav wrong.wav   # 从 miniprogram/audio 复制
```

## 路由

| 路由 | 页面 | 对应小程序 |
|---|---|---|
| `/` | 首页 | pages/index |
| `/library` | 内容库 | pages/library |
| `/review` | 复习 | pages/review |
| `/quiz` | 测验中心 | pages/quiz |
| `/profile` | 我的 | pages/profile |
| `/detail/:contentId` | 内容详情 | pages/detail |
| `/phrase/:id` | 短语详情 | pages/phrase-detail |
| `/words/:contentId` | 单词列表 | pages/word-list |
| `/search` | 搜索 | pages/search |
| `/quiz-play` | 答题（query: mode/theme 等） | pages/quiz-play |
| `/quiz-result` | 出分 | pages/quiz-result |
| `/learn/:contentId/:type` | 学习四阶段 | pages/learn-session |
| `/settings` | 设置 | pages/settings |

Tab 布局用 `<Outlet>` + TabBar（home/library/review/quiz/profile 五项，lucide 图标）。

## 后端变更（增量）

`POST /api/v1/auth/web-login`，body `{ access_code: str }`：
- `settings.WEB_ACCESS_CODE` 为空 → 404（未启用）。
- 匹配 → 取/建 `openid = settings.WEB_USER_OPENID or "web_owner"` 的用户 → 返回与 `/auth/login` 相同的 `WxLoginResponse`。
- 不匹配 → 401「访问码不正确」。
- 新增 `Settings.WEB_ACCESS_CODE: str = ""`、`Settings.WEB_USER_OPENID: str = "web_owner"`。
- 测试：`tests/test_auth_web_login.py`（空码 404 / 错码 401 / 对码建用户并返 JWT、二次登录复用用户）。

## 认证流（前端）

1. 启动 → 无 token 或 401 → 渲染 AccessGate（输入访问码 → `/auth/web-login` → 存 token + 明文码备用静默重登）。
2. api.ts 拦截：请求注入 Bearer；401 时用存码重登一次后重放，仍失败回 Gate。
3. 公共接口（daily/*）无需登录，但首页 `/daily/today` 带 token 才有 progress/review 个性化 → 统一走 ensureAuth。

## 音频

- TTS：`https://dict.youdao.com/dictvoice?audio=<text>&type=1|2`（1英2美，与小程序相反确认：小程序 type=2 默认美音）→ error 时兜底 `https://fanyi.baidu.com/getapiproxy?...`（保持小程序同款 URL 构造）。用 `new Audio()`，iOS 需用户手势内播放——所有发音均为点击触发，满足要求。
- SFX：`public/audio/*.wav`，`Audio` 实例池复用；`correct`/`wrong` 在提交答案的同一手势回调里 play()。

## PWA 细节

- manifest：name `EasySpeak`，display `standalone`，`theme_color #EFE8DC`（深色 `#2A211C`，`<meta name="color-scheme" content="light dark">` + media query 双 theme-color）。
- iOS：`apple-mobile-web-app-capable`、`apple-mobile-web-app-status-bar-style: default`、apple-touch-icon 180px。
- 安全区：`env(safe-area-inset-*)` 用于 TabBar/顶栏；`viewport-fit=cover`。
- SW：precache App Shell；`/api/` 请求 NetworkFirst（学习内容离线降级只读不缓存写操作）。

## 深色模式

`@media (prefers-color-scheme: dark)` 覆盖 tokens（值取自 app.wxss `page.dark`）。推送卡在深色下为 `--card` 底 + `--primary` 强调（设计稿 07 方案）。

## 风险与对策

- **API 行为差异**：以 Explore 代理产出的 API map 为接线契约（quiz `is_answer` 暴露在 options、learn 判分在前端、review final_quiz 两种变体等）。
- **小程序未提交改动**：后端只动 `auth.py`、`config.py`、新增测试文件，不碰 quiz/review，冲突面为零。
- **构建环境**：node v24 已确认；npm 源不可用时改用国内镜像重试。
