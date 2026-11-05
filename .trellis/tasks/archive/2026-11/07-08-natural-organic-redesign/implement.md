# 实施计划：自然有机风改版

## 执行顺序

### Step 1 — 全局 Token 替换（`app.wxss`）
- [x] 按 design.md 的 Light 模式映射表替换 `page` 选择器内全部变量。
- [x] 按 design.md 的 Dark 模式映射表替换 `page.dark` 内全部变量。
- [x] `--color-primary-gradient`（两处）改为纯色。
- [x] `--radius-sm/md/card` 上调；`--shadow-*` 收敛；`--shadow-cta` 去光晕化。
- [x] `.btn:active`/`.card:active`/`transition` 曲线按 design.md 调整。
- [x] 新增 `--font-serif-accent: Georgia, 'Songti SC', serif` 变量（供英文/数字场景按需引用，不动全局字体栈）。
- **校验**：改完这一步后，微信开发者工具刷新任意页面，确认页面背景/卡片色已变为暖色调（即便字面量还没改，颜色基调应已大体转向大地色）。

### Step 2 — 逐文件字面量清理（16 个 wxss，按修改量从大到小排序）
逐个文件：先 `grep -n "border-radius:\s*[0-9]\|#[0-9A-Fa-f]\{3,6\}\|rgba("` 定位，再判断替换为 token 还是新字面量（按 design.md 迁移策略第 2 层规则）。
- [x] `pages/quiz/quiz.wxss`
- [x] `pages/index/index.wxss`
- [x] `pages/review/review.wxss`
- [x] `pages/learn-session/learn-session.wxss`
- [x] `pages/quiz-play/quiz-play.wxss`
- [x] `pages/profile/profile.wxss`
- [x] `pages/library/library.wxss`
- [x] `pages/detail/detail.wxss`
- [x] `pages/phrase-detail/phrase-detail.wxss`
- [x] `pages/word-list/word-list.wxss`
- [x] `pages/quiz-result/quiz-result.wxss`
- [x] `pages/search/search.wxss`
- [x] `pages/settings/settings.wxss`
- [x] `components/quiz-option/quiz-option.wxss`
- [x] `components/calendar/calendar.wxss`
- [x] `components/word-card/word-card.wxss`
- [x] `components/phrase-card/phrase-card.wxss`
- [x] `components/progress-bar/progress-bar.wxss`

**每个文件改完后跑一次**：
```bash
cd miniprogram && grep -n "#F4502E\|#D83C1C\|#0A84FF\|rgba(244, 80, 46\|rgba(10, 132, 255" <file>
```
确认无珊瑚橙/iOS 蓝残留字面量。

### Step 3 — TabBar 图标 + `app.json`
- [x] `pip install Pillow`（临时环境），程序化绘制 5 组线条图标（未选中细线暖石色 `#A89F8F` + 选中陶土棕 `#B5623B` 加粗/轻填充），81×81px 透明背景 PNG，覆盖 `static/icons/*.png`。
- [x] `app.json` 的 `tabBar.color` 改 `#A89F8F`、`tabBar.selectedColor` 改 `#B5623B`。
- **校验**：微信开发者工具底部 tab 切换，5 个图标选中/未选中态视觉区分清晰，无残留蓝/粉饱和色像素（`file` 命令确认仍是 81×81 RGBA PNG）。

### Step 4 — 全局走查
- [x] `grep -rn "linear-gradient" miniprogram --include="*.wxss"`，确认只剩骨架屏灰度渐变，无品牌色渐变。
- [x] `grep -rn "Songti\|font-serif" miniprogram --include="*.wxss"`，确认中文标题未引入衬线字体声明。
- [x] `grep -rn "shadow" miniprogram/app.wxss`，人工确认无重投影残留。
- [x] 微信开发者工具依次预览：首页/内容库/复习/测验/我的 5 个 tab、`quiz-play`、`learn-session`、`detail`、`phrase-detail`，并切换 `settings` 页夜间模式开关，两种模式各过一遍。

## Rollback

- 全程只在一个 commit / 一组连续 commit 内完成，出问题直接 `git revert` 或 `git checkout -- <file>`（改动前先确认 `git status` 干净）。
- 不涉及数据库/后端，无需数据迁移回滚。

## 完成后

- 运行 `trellis-check` 走查本任务 diff 是否覆盖 PRD 的全部 Acceptance Criteria。
- 更新 spec（若发现值得沉淀的约定，如"token 优先、字面量兜底"的迁移模式）。
- 提交 commit，说明是独立于 `quiz-logic-cleanup` 的视觉改版任务。
