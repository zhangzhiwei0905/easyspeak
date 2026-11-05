# PRD — Web 端 PWA 前端（替代小程序，自用）

## 背景

EasySpeak 目前是原生微信小程序 + FastAPI 后端。用户决定：**自用为主，不再维护小程序**，改做移动端优先的 Web/PWA，通过手机浏览器访问，iOS 上用 Safari「添加到主屏幕」全屏使用；未来可选 Capacitor 包成真 App。设计方向已通过预览稿确认（自然有机风，token 与小程序 app.wxss 一致）。

## 目标

1. 新建 `web/` 前端工程：移动端优先 PWA，视觉与已确认的设计稿一致。
2. 覆盖小程序全部 13 个页面的功能：5 个 tab（首页/内容库/复习/测验/我的）+ detail、phrase-detail、word-list、search、quiz-play、quiz-result、learn-session、settings。
3. 后端新增非微信登录入口（自用访问码），不动现有 `/auth/login`。
4. PWA 可安装：manifest + iOS 元标签 + 安全区适配 + 深色模式。

## 非目标

- 不做小程序端改动；不删除 `miniprogram/` 目录。
- 不做 Capacitor/Xcode 打包（后续单独立项）。
- 不做支付、分享卡、多用户注册体系。

## 约束

- 后端 API 不做破坏性变更；新增端点需带测试。
- API 基址可配置（生产 `https://easyspeak.amazingzz.xyz/api/v1`，本地 `http://localhost:8000/api/v1`）。
- 后端 `backend/` 存在未提交的 quiz-logic-cleanup 改动：本任务后端改动保持增量、可分离（不触碰 quiz/review 逻辑文件）。

## 验收标准

- [ ] `web/` 内 `npm run build` 通过，产物可静态部署。
- [ ] iOS Safari 打开 → 添加到主屏幕 → 全屏启动，无地址栏，安全区不遮挡。
- [ ] 访问码登录后可完成核心闭环：首页今日内容 → 学习（learn-session 四阶段）→ 复习（overview + 会话）→ 测验（闪电/主题/错题 + 出分）→ 我的（统计/成就）。
- [ ] 发音（有道 TTS，百度兜底）与答对/答错音效在 iOS 上正常。
- [ ] 深色模式跟随系统，与设计稿 07 一致。
- [ ] 后端新端点 `POST /auth/web-login` 有 pytest 覆盖，`python -m pytest` 全绿。
