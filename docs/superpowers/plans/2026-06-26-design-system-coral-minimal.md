# EasySpeak 设计系统改版（极简 + 单一珊瑚强调）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把整个小程序统一到「暖白底 + 近黑字 + 单一珊瑚橙强调、去渐变、阴影改细线、等宽数字」的极简设计语言。

**Architecture:** 单一来源令牌在 `app.wxss`（CSS 变量 + 工具类）；先改令牌自动带动多数页面，再逐页/逐组件清除"绕过令牌"的硬编码颜色与渐变；完成页按已确认草图重建。

**Tech Stack:** 微信小程序（WXML/WXSS/JS，无构建步骤）。无前端自动化测试——每个任务用 `grep` 做机械校验 + 微信开发者工具目视校验。

## Global Constraints（每个任务都隐含适用）
- 主色/强调唯一为珊瑚橙 `#F4502E`；除 `--color-success`/`--color-warning`/`--color-error` 三个语义反馈色外，全页不得出现第二强调色。
- 禁止渐变作背景/按钮/进度/装饰（`linear-gradient`/`radial-gradient`/`conic-gradient` 仅完成页"环形进度"这一处功能性数据可视化可用）。
- 本轮只做亮色；不得删除或破坏 `app.wxss` 的 `page.dark` 暗色令牌块（暂不要求其配色完美）。
- 不改信息架构、路由、tabBar 页面顺序、文案语气。
- 数字类内容（用时/连续天数/计数/百分比/音标）统一用 `var(--font-mono)`。
- 圆角统一：卡片 `16rpx`、按钮胶囊 `999rpx`、小元素 `8/12rpx`。
- 提交信息以 `feat:`/`style:`/`refactor:` 起头，结尾加 `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`。当前在 `main` 分支，执行前应先开分支。

---

## 颜色/渐变转换配方（Transformation Recipe — 被所有去硬编码任务引用）

逐文件把下列硬编码值替换为令牌；语义按"它在表达什么"判断：

| 硬编码（含同族变体） | 替换为 | 适用语境 |
|---|---|---|
| 蓝/紫族：`#007AFF` `#0A84FF` `#4d8dff` `#4f6df0` `#3c8cff` `#406dff` `#4c6dff` `#58a6ff` `#77a3ff` `#5E5CE6` `#6b7cff` `#7568df` `#7465e7` `#7a87ff` `#9ea3ff` `#b8a7ff` `#a780ff` `#527dff` `#b986ff` `#7564ea` `#4f7cff` `#4f46e5` | `var(--color-primary)` | 作按钮/强调/选中/激活/图标时 |
| 上述蓝紫**作淡背景 tint** 时 | `var(--color-bg)` 或 `var(--color-card)` | 仅作浅底时收敛为中性 |
| 蓝/紫**渐变** | 平涂 `var(--color-primary)` | 按钮/卡片/进度 |
| 绿族：`#10b981` `#86efac` `#34c7d9` `#43d685` `#52de94` `#2cbf7c` `#29cf79` `#18a85f` `#44d48b` `#4ECDC4` `#44B09E` `#bbf7d0` `#e9fff3` `#c9f8de` | `var(--color-success)`（表示"正确/已掌握/正向"时）否则中性 | 答对/掌握/正向 |
| 橙黄族（装饰/分类）：`#ffbf2f` `#ffb557` `#ff8b2f` `#ff9b39` `#ff6d31` `#f59e0b` `#fff3d4` `#ffd93d` `#ff8e53` `#ff6b6b` `#FF6B6B` `#FF8E53` | `var(--color-primary)` | 统一收敛为珊瑚（连续打卡/强调）；纯分类色可改中性 |
| 红族：`#cf1322` `#ff4d4f` | `var(--color-error)` | 答错/危险 |
| 灰族文字/边框：`#86868B` `#AEAEB2` `#D2D2D7` `#E0E0E0` `#e0e0e0` `#f0f0f0` `#f0f2f5` `#666` `#8b949e` `#c9d1d9` `#d9d6e9` `#2C2C2E` `#3A3A3C` | `var(--color-text-secondary)` / `var(--color-text-hint)` / `var(--color-border)`（按用途） | 文本/提示/边框 |
| 深色"终端"卡片：`#161b22`（底）`#e6edf3`（字） | 底 `var(--color-card)`、字 `var(--color-text-primary)` | phrase-card 重构为亮色卡 |
| `#F5F5F7` | `var(--color-bg)` | 页面底色 |
| `#1D1D1F` | `var(--color-text-primary)` | 主文字 |
| `#ffffff`/`#fff` | 作卡片底→`var(--color-card)`；作珊瑚上的文字→保留 `#ffffff` | — |

每个去硬编码任务结束时，对该文件跑校验：
`grep -nE "#(00[0-9a-fA-F]|0a84|4d8d|7465|...)|linear-gradient|radial-gradient" <file>` 应只剩白色 `#ffffff`/`#fff` 或注释。统一用下面这条更简单的"非白硬编码"校验：
`grep -niE "#[0-9a-f]{3,6}" <file> | grep -viE "#fff(fff)?\b"` —— 期望输出为空（白色除外）。

---

### Task 1: 全局令牌 + 工具类（`app.wxss`）

**Files:**
- Modify: `miniprogram/app.wxss`

**Interfaces:**
- Produces: 全套亮色令牌新值（`--color-primary=#F4502E` 等）、新增 `--color-border-strong`、`--font-mono`；工具类 `.card`/`.btn-primary`/`.btn-outline`/`.tag`/`.progress-bar-fill`/`.card-gradient` 的扁平化定义。后续所有任务依赖这些令牌。

- [ ] **Step 1: 替换亮色令牌块（`page { ... }` 内，行 11-23 区域）**

把现有亮色变量替换为：
```css
  --color-primary: #F4502E;
  --color-primary-dark: #D83C1C;
  --color-primary-gradient: #F4502E; /* 扁平：保留变量名以兼容历史引用 */
  --color-bg: #F5F4F1;
  --color-card: #ffffff;
  --color-accent: #F4502E;
  --color-text-primary: #1A1A1A;
  --color-text-secondary: #6A6A68;
  --color-text-hint: #9A9A98;
  --color-border: #E8E6E1;
  --color-border-strong: #D6D4CE;
  --color-success: #34C759;
  --color-warning: #FF9F0A;
  --color-error: #FF3B30;
```

- [ ] **Step 2: 新增等宽字体令牌**

在 Typography 令牌区（`--font-size-display` 之后）加：
```css
  --font-mono: 'SF Mono', ui-monospace, 'Menlo', 'Roboto Mono', monospace;
```

- [ ] **Step 3: 卡片改细线、去重阴影**

把 `.card` 改为：
```css
.card {
  background: var(--color-card);
  border-radius: var(--radius-card);
  border: 1rpx solid var(--color-border);
  padding: var(--spacing-card);
  margin-bottom: var(--spacing-lg);
  transition: transform 0.2s ease;
}
.card:active { transform: scale(0.985); }
```
把 `.card-gradient` 改为珊瑚平涂：
```css
.card-gradient {
  background: var(--color-primary);
  border-radius: var(--radius-card);
  padding: var(--spacing-card);
  margin-bottom: var(--spacing-lg);
  color: #ffffff;
}
```

- [ ] **Step 4: 按钮扁平化**

```css
.btn-primary { background: var(--color-primary); color: #ffffff; }
.btn-accent { background: var(--color-accent); color: #ffffff; }
.btn-outline {
  background: transparent;
  border: 2rpx solid var(--color-border-strong);
  color: var(--color-text-primary);
}
```

- [ ] **Step 5: 标签 + 进度条**

```css
.tag {
  display: inline-flex; align-items: center;
  padding: 4rpx 16rpx;
  border-radius: var(--radius-round);
  font-size: var(--font-size-small);
  background: rgba(244, 80, 46, 0.08);
  color: var(--color-primary);
}
.progress-bar-fill {
  height: 100%;
  background: var(--color-primary);
  border-radius: var(--radius-round);
  transition: width 0.3s ease;
}
```

- [ ] **Step 6: 弱化阴影令牌（行 64-66）**

```css
  --shadow-card: 0 1rpx 2rpx rgba(0, 0, 0, 0.03);
  --shadow-card-hover: 0 2rpx 8rpx rgba(0, 0, 0, 0.06);
  --shadow-float: 0 6rpx 24rpx rgba(0, 0, 0, 0.08);
```

- [ ] **Step 7: 校验**

Run: `grep -nE "#007AFF|0056CC|linear-gradient\(135deg, #007|#1D1D1F|#86868B" miniprogram/app.wxss`
Expected: 无输出（旧蓝色/旧灰已不在亮色块）。`page.dark` 块保持不变（暗色仍含蓝色是预期的）。

- [ ] **Step 8: 微信开发者工具目视**

打开任一 tab 页，确认底色变暖白、主按钮变珊瑚、卡片为细线无重阴影。

- [ ] **Step 9: Commit**

```bash
git add miniprogram/app.wxss
git commit -m "style: retune global tokens to coral minimal system"
```

---

### Task 2: 全局配置（`app.json`）

**Files:**
- Modify: `miniprogram/app.json`

- [ ] **Step 1: 改 tabBar 与 window 配色**

`tabBar.selectedColor`: `#007AFF` → `#F4502E`
`tabBar.color`: `#86868B` → `#9A9A98`
`window.navigationBarBackgroundColor`: `#F5F5F7` → `#F5F4F1`
`window.backgroundColor`: `#F5F5F7` → `#F5F4F1`

- [ ] **Step 2: 校验**

Run: `grep -nE "007AFF|F5F5F7" miniprogram/app.json`
Expected: 无输出。

- [ ] **Step 3: 目视**

底部 tabBar 选中态变珊瑚，导航栏底色为暖白。

- [ ] **Step 4: Commit**

```bash
git add miniprogram/app.json
git commit -m "style: switch tabBar and nav colors to coral minimal"
```

---

### Task 3: 共享组件去硬编码（`components/`）

**Files:**
- Modify: `miniprogram/components/quiz-option/quiz-option.wxss`
- Modify: `miniprogram/components/phrase-card/phrase-card.wxss`
- Modify: `miniprogram/components/progress-bar/progress-bar.wxss`
- Modify: `miniprogram/components/calendar/calendar.wxss`
- 核对：`miniprogram/components/word-card/word-card.wxss`（应已用令牌）

按「转换配方」处理。重点：

- [ ] **Step 1: quiz-option** — 选中态背景/边框用 `var(--color-primary)`；正确态用 `var(--color-success)`；错误态用 `var(--color-error)`（`#cf1322`→`var(--color-error)`，`#ff4d4f` 同）；`#f0f2f5`→`var(--color-bg)`；`#666`→`var(--color-text-secondary)`。去掉任何渐变。

- [ ] **Step 2: phrase-card** — 行 34 渐变（ink→coral-dark）改 `background: var(--color-text-primary);`；把"深色终端卡"重构为亮色：`#161b22`→`var(--color-card)`，`#e6edf3`/`#c9d1d9`→`var(--color-text-primary)`，`#8b949e`→`var(--color-text-hint)`，`#58a6ff`→`var(--color-primary)`。

- [ ] **Step 3: progress-bar** — 渐变填充改 `background: var(--color-primary);`。

- [ ] **Step 4: calendar** — 1 处硬编码改对应令牌（学习日高亮用 `var(--color-primary)`）。

- [ ] **Step 5: 校验每个文件**

Run（逐个）: `grep -niE "#[0-9a-f]{3,6}" miniprogram/components/<name>/<name>.wxss | grep -viE "#fff(fff)?\b"`
Expected: 空。

- [ ] **Step 6: 目视** — 进入测验页看 quiz-option 三态（默认/正确/错误）配色正确；内容库看 phrase-card 为亮色卡。

- [ ] **Step 7: Commit**

```bash
git add miniprogram/components
git commit -m "style: align shared components to coral minimal tokens"
```

---

### Task 4: 首页 `index`

**Files:**
- Modify: `miniprogram/pages/index/index.wxss`

按「转换配方」。具体点：
- 骨架屏 shimmer 渐变（行 119/164/172/838）：保留为中性骨架，但把硬编码 `#2C2C2E/#3A3A3C`（行 838）改为 `var(--color-border)` 系；其余已是 `var(--color-border)` 的可保留（这是功能性 loading 动画，非装饰强调，允许 1px 级中性渐变）。
- 统计卡彩色渐变（行 590 `#FF6B6B→#FF8E53`、602 `#4ECDC4→#44B09E`、886/891 同）→ 平涂 `var(--color-primary)`（珊瑚），文字保留白。
- 行 873 `#0A84FF→#5E5CE6` 渐变 → `var(--color-primary)`。
- 行 900 `#2C2C2E` → `var(--color-text-primary)`。

- [ ] **Step 1: 逐行替换**（按上面 + 配方）
- [ ] **Step 2: 校验** `grep -niE "#[0-9a-f]{3,6}" miniprogram/pages/index/index.wxss | grep -viE "#fff(fff)?\b"` → 仅剩中性骨架灰（如有，确认是 loading shimmer）。无彩色/蓝色残留。
- [ ] **Step 3: 目视** 首页统计卡为珊瑚平涂、无彩虹渐变。
- [ ] **Step 4: Commit** `git add miniprogram/pages/index && git commit -m "style: de-hardcode index page to coral minimal"`

---

### Task 5: 测验页 `quiz`（最重，43 处）

**Files:**
- Modify: `miniprogram/pages/quiz/quiz.wxss`

按「转换配方」整文件清理。重点群组：
- 顶部光晕 `radial-gradient`（行 24 绿、32 蓝）→ 删除该装饰背景，或改为 `var(--color-bg)` 纯色。
- 各类卡片/按钮蓝紫渐变（113/126/160/178/366/589/595/609/693/697 等）→ 平涂 `var(--color-primary)`。
- 绿色"正确/完成"渐变（341/348/513/701、`#86efac` 358）→ `var(--color-success)`。
- 橙黄渐变（503 `#fff3d4→#ffb557`、472 `#ff8b2f`、693 橙）→ 珊瑚 `var(--color-primary)`。
- 杂项装饰色 `#7465e7`(206/219)、`#34c7d9`(243)、`#4d8dff`(198)、`#ffbf2f`(229)、`#6b7cff`(477)、`#43d685`(481) → 按配方（强调→珊瑚、正确→success）。
- 中性 `#d9d6e9`(135) → `var(--color-border)`。
- 装饰横向渐变（281、455、837）→ 中性或删除。

- [ ] **Step 1: 逐组替换**（配方）
- [ ] **Step 2: 校验** `grep -niE "#[0-9a-f]{3,6}|gradient" miniprogram/pages/quiz/quiz.wxss | grep -viE "#fff(fff)?\b"` → 空。
- [ ] **Step 3: 目视** 测验列表/分类/结果区配色统一珊瑚 + 中性，无彩虹无渐变。
- [ ] **Step 4: Commit** `git add miniprogram/pages/quiz && git commit -m "style: de-hardcode quiz page to coral minimal"`

---

### Task 6: 我的页 `profile`（含学习连续/打卡可视化）

**Files:**
- Modify: `miniprogram/pages/profile/profile.wxss`

按配方。重点：
- 头像/卡片渐变（62、257/261/265/269 浅色 tint、365）→ 平涂中性 `var(--color-card)`，强调处珊瑚。
- 打卡/连续可视化色：`#86efac`(198)/`#10b981`(230/231)/`#bbf7d0`(186) → `var(--color-success)` 或珊瑚（连续天数统一珊瑚，与完成页一致）；`#4f7cff`(211)/`#4f46e5`(222) → `var(--color-primary)`；`#f59e0b`(217) → `var(--color-primary)`。
- 行 365 `rgba(0,122,255..)→rgba(88,86,214..)` 渐变 → 珊瑚淡底 `rgba(244,80,46,0.10)`。

- [ ] **Step 1: 替换**
- [ ] **Step 2: 校验** 同上 grep → 空。
- [ ] **Step 3: 目视** 个人页连续打卡/统计为珊瑚 + 中性。
- [ ] **Step 4: Commit** `git add miniprogram/pages/profile && git commit -m "style: de-hardcode profile page to coral minimal"`

---

### Task 7: 复习页 `review`

**Files:**
- Modify: `miniprogram/pages/review/review.wxss`

多为 `linear-gradient(..., var(--color-X), var(--color-X))` 同色渐变 → 直接平涂 `var(--color-X)`：
- 行 30 → `background: var(--color-success);`
- 行 821-822（warning→error 渐变）→ 选一个语义色平涂；此处表示"待复习/紧急"，用 `background: var(--color-primary);`
- 行 636 `#ffd93d` 掌握度按钮左边框 → `var(--color-warning)`（语义：中等掌握）或珊瑚；与 review 其它掌握档保持一套语义。

- [ ] **Step 1: 替换**
- [ ] **Step 2: 校验** grep → 空。
- [ ] **Step 3: 目视** 复习卡/掌握度按钮配色一致。
- [ ] **Step 4: Commit** `git add miniprogram/pages/review && git commit -m "style: flatten review page gradients to coral minimal"`

---

### Task 8: 详情页 `detail`

**Files:**
- Modify: `miniprogram/pages/detail/detail.wxss`

- 行 23/43 骨架灰渐变 → 保留中性（loading）。
- 行 116 头部渐变（ink→coral-dark）→ `background: var(--color-text-primary);`
- 行 522/527 同色渐变 → 平涂对应 `var(--color-primary)` / `var(--color-success)`。

- [ ] **Step 1: 替换**
- [ ] **Step 2: 校验** grep → 空。
- [ ] **Step 3: 目视** 详情页头部为纯墨色、状态色正确。
- [ ] **Step 4: Commit** `git add miniprogram/pages/detail && git commit -m "style: flatten detail page gradients to coral minimal"`

---

### Task 9: 学习页 `learn-session`（非完成页部分）

**Files:**
- Modify: `miniprogram/pages/learn-session/learn-session.wxss`（不含 report 区，report 区在 Task 10）

- 行 144 顶部白光渐变 → 删除或中性。
- 进度条三段（215 primary→error、219 primary、223 success）→ 各自平涂 `var(--color-primary)` / `var(--color-success)`（215 这条是阶段进度，去掉 error 混色，平涂 `var(--color-primary)`）。
- 行 731 蓝紫淡底渐变 → 珊瑚淡底 `rgba(244,80,46,0.10)`。
- 行 946/950/954 同色渐变 → 平涂对应语义色。

- [ ] **Step 1: 替换**
- [ ] **Step 2: 校验** 对 report 区以外的改动 grep 非白硬编码 → 空（report 区 Task 10 处理）。
- [ ] **Step 3: 目视** 学习四阶段卡片/进度条配色统一。
- [ ] **Step 4: Commit** `git add miniprogram/pages/learn-session/learn-session.wxss && git commit -m "style: de-hardcode learn-session stages to coral minimal"`

---

### Task 10: 完成页重建（`learn-session` report 区）

**Files:**
- Modify: `miniprogram/pages/learn-session/learn-session.wxml`（`phase === 'report'` 区块，约行 268-361）
- Modify: `miniprogram/pages/learn-session/learn-session.wxss`（report 相关类）

**Interfaces:**
- Consumes（已存在于 `learn-session.js` 的 `report` 对象）：`report.firstPassRate`(int)、`report.firstPassCorrect`(int)、`report.totalItems`(int)、`report.durationDisplay`(string)、`report.distribution.{solid,remembered,fuzzy,forgot}`(int)、`report.studyStreak`(int)、`data.themeZh`、`data.learnType`。
- 「待复习」= `distribution.forgot + distribution.fuzzy`，在 WXML 内用表达式计算。

- [ ] **Step 1: 重写 report WXML 区块**

替换 `<block wx:if="{{phase === 'report' && report}}">` 内容为：
```xml
<block wx:if="{{phase === 'report' && report}}">
  <view class="report animate-fade-in">
    <view class="report__top">
      <text class="report__ctx">{{themeZh}} · {{learnType === 'phrase' ? '短语' : '单词'}}</text>
      <text class="report__title">练完啦</text>
    </view>

    <view class="report__hero">
      <view class="report__ring" style="background: conic-gradient(var(--color-primary) {{report.firstPassRate}}%, var(--color-border) 0);">
        <view class="report__ring-inner">
          <text class="report__ring-num">{{report.firstPassRate}}<text class="report__ring-pct">%</text></text>
          <text class="report__ring-label">一次通过</text>
        </view>
      </view>
      <view class="report__hero-aside">
        <text class="report__hero-main">{{report.totalItems}} 项里 {{report.firstPassCorrect}} 项一遍就过</text>
        <text class="report__hero-sub">手感不错，明天继续</text>
      </view>
    </view>

    <view class="report__stats">
      <view class="report__stat">
        <text class="report__stat-label">用时</text>
        <text class="report__stat-value">{{report.durationDisplay}}</text>
      </view>
      <view class="report__stat-sep"></view>
      <view class="report__stat">
        <text class="report__stat-label">项目</text>
        <text class="report__stat-value">{{report.totalItems}}</text>
      </view>
    </view>

    <view class="report__mastery">
      <text class="report__mastery-title">掌握度</text>
      <view class="report__bar">
        <view class="report__bar-seg report__bar-seg--solid" style="width: {{report.totalItems > 0 ? report.distribution.solid / report.totalItems * 100 : 0}}%"></view>
        <view class="report__bar-seg report__bar-seg--remembered" style="width: {{report.totalItems > 0 ? report.distribution.remembered / report.totalItems * 100 : 0}}%"></view>
        <view class="report__bar-seg report__bar-seg--review" style="width: {{report.totalItems > 0 ? (report.distribution.forgot + report.distribution.fuzzy) / report.totalItems * 100 : 0}}%"></view>
      </view>
      <view class="report__legend">
        <text class="report__legend-item"><text class="report__dot report__dot--solid"></text>牢记 {{report.distribution.solid}}</text>
        <text class="report__legend-item"><text class="report__dot report__dot--remembered"></text>记住 {{report.distribution.remembered}}</text>
        <text class="report__legend-item"><text class="report__dot report__dot--review"></text>待复习 {{report.distribution.forgot + report.distribution.fuzzy}}</text>
      </view>
    </view>

    <view class="report__streak" wx:if="{{report.studyStreak}}">
      <text class="report__streak-num">{{report.studyStreak}}</text>
      <text class="report__streak-label">天连续打卡</text>
    </view>

    <view class="report__actions">
      <view class="btn btn-outline report__btn" bindtap="onShareResult"><text>分享</text></view>
      <view class="btn btn-primary report__btn report__btn--main" bindtap="onBackToHome"><text>返回首页</text></view>
    </view>
  </view>
</block>
```

- [ ] **Step 2: 写 report WXSS**

替换/新增 report 相关样式：
```css
.report { padding: 48rpx 40rpx 40rpx; }
.report__top { margin-bottom: 40rpx; }
.report__ctx { display: block; font-size: var(--font-size-caption); color: var(--color-text-hint); }
.report__title { display: block; font-size: 56rpx; font-weight: 700; color: var(--color-text-primary); margin-top: 12rpx; letter-spacing: var(--tracking-tight); }
.report__hero { display: flex; align-items: center; gap: 36rpx; margin-bottom: 40rpx; }
.report__ring { width: 220rpx; height: 220rpx; border-radius: 50%; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.report__ring-inner { width: 168rpx; height: 168rpx; border-radius: 50%; background: var(--color-bg); display: flex; flex-direction: column; align-items: center; justify-content: center; }
.report__ring-num { font-family: var(--font-mono); font-size: 60rpx; font-weight: 700; color: var(--color-text-primary); line-height: 1; }
.report__ring-pct { font-size: 26rpx; }
.report__ring-label { font-size: var(--font-size-small); color: var(--color-text-hint); margin-top: 8rpx; }
.report__hero-aside { flex: 1; }
.report__hero-main { display: block; font-size: 30rpx; color: var(--color-text-primary); line-height: 1.5; }
.report__hero-sub { display: block; font-size: var(--font-size-caption); color: var(--color-text-hint); margin-top: 10rpx; }
.report__stats { display: flex; border-top: 1rpx solid var(--color-border); border-bottom: 1rpx solid var(--color-border); }
.report__stat { flex: 1; padding: 28rpx 0; }
.report__stat-sep { width: 1rpx; background: var(--color-border); }
.report__stat:last-child { padding-left: 32rpx; }
.report__stat-label { display: block; font-size: var(--font-size-caption); color: var(--color-text-hint); }
.report__stat-value { display: block; font-family: var(--font-mono); font-size: 40rpx; font-weight: 600; color: var(--color-text-primary); margin-top: 8rpx; }
.report__mastery { margin-top: 40rpx; }
.report__mastery-title { font-size: 28rpx; font-weight: 600; color: var(--color-text-primary); }
.report__bar { display: flex; height: 16rpx; border-radius: 8rpx; overflow: hidden; margin-top: 20rpx; background: var(--color-border); }
.report__bar-seg { height: 100%; }
.report__bar-seg--solid { background: var(--color-text-primary); }
.report__bar-seg--remembered { background: #B5B3AD; }
.report__bar-seg--review { background: var(--color-primary); }
.report__legend { display: flex; gap: 32rpx; margin-top: 24rpx; }
.report__legend-item { font-size: var(--font-size-caption); color: var(--color-text-secondary); display: inline-flex; align-items: center; }
.report__dot { width: 14rpx; height: 14rpx; border-radius: 50%; margin-right: 10rpx; }
.report__dot--solid { background: var(--color-text-primary); }
.report__dot--remembered { background: #B5B3AD; }
.report__dot--review { background: var(--color-primary); }
.report__streak { margin-top: 40rpx; display: flex; align-items: baseline; }
.report__streak-num { font-family: var(--font-mono); font-size: 40rpx; font-weight: 700; color: var(--color-primary); }
.report__streak-label { font-size: 28rpx; color: var(--color-text-secondary); margin-left: 12rpx; }
.report__actions { display: flex; gap: 24rpx; margin-top: 56rpx; }
.report__btn { flex: 1; }
.report__btn--main { flex: 1.6; }
```
（说明：环形进度的 `conic-gradient` 是功能性数据可视化，属 Global Constraints 允许的唯一例外。`#B5B3AD` 为中性灰段，非第二强调色。）

- [ ] **Step 3: 删除旧 report 样式残留**

搜索并删除原 `.report__header/.report__card/.report__stat-grid/.report__stat-icon/.report__dist*` 等旧类，避免冲突。
Run: `grep -nE "report__(card|stat-grid|stat-icon|dist|subtitle)" miniprogram/pages/learn-session/learn-session.wxss`
Expected: 无输出（旧类已删）。

- [ ] **Step 4: 校验** `grep -niE "#[0-9a-f]{3,6}" miniprogram/pages/learn-session/learn-session.wxss | grep -viE "#fff(fff)?\b|#B5B3AD"` → 空。

- [ ] **Step 5: 目视** 完成一次学习会话，确认完成页：环形显示一次通过率、用时/项目细线分隔、掌握度单条三段、连续打卡珊瑚数字、按钮（分享描边 / 返回首页珊瑚）、无错位空节点。

- [ ] **Step 6: Commit**

```bash
git add miniprogram/pages/learn-session/learn-session.wxml miniprogram/pages/learn-session/learn-session.wxss
git commit -m "feat: rebuild learn completion page in coral minimal style"
```

---

### Task 11: 其余流程页 `quiz-play` / `quiz-result` / `library` / `phrase-detail` / `word-list` / `search` / `settings`

**Files:**
- Modify: `miniprogram/pages/quiz-play/quiz-play.wxss`（6）
- Modify: `miniprogram/pages/quiz-result/quiz-result.wxss`（3）
- Modify: `miniprogram/pages/library/library.wxss`（4）
- Modify: `miniprogram/pages/phrase-detail/phrase-detail.wxss`（3）
- Modify: `miniprogram/pages/word-list/word-list.wxss`（2）
- 核对：`miniprogram/pages/search/search.wxss`、`miniprogram/pages/settings/settings.wxss`（0 处，仅确认继承效果正确）

逐文件按「转换配方」清理（这些文件量小，渐变多为同色或简单蓝/绿）。

- [ ] **Step 1: 逐文件替换**（配方）
- [ ] **Step 2: 校验**（逐文件）`grep -niE "#[0-9a-f]{3,6}|gradient" miniprogram/pages/<name>/<name>.wxss | grep -viE "#fff(fff)?\b"` → 空。
- [ ] **Step 3: 目视** 进入各页确认配色统一。
- [ ] **Step 4: Commit** `git add miniprogram/pages && git commit -m "style: de-hardcode remaining flow pages to coral minimal"`

---

### Task 12: 全局收尾校验 + 整体走查

**Files:** 无（校验任务）

- [ ] **Step 1: 全仓非白硬编码扫描**

Run:
```bash
grep -rniE "#[0-9a-f]{3,6}" miniprogram/pages miniprogram/components \
  | grep -viE "#fff(fff)?\b|#B5B3AD" | grep -viE "/\*|page\.dark"
```
Expected: 仅剩"功能性中性骨架灰"（loading shimmer）这类可接受项；无蓝色 `#007aff`/紫色/彩虹色。逐条人工确认。

- [ ] **Step 2: 蓝色与渐变残留扫描**

Run: `grep -rniE "007aff|0a84ff|linear-gradient|radial-gradient|conic-gradient" miniprogram/pages miniprogram/components | grep -viE "page\.dark"`
Expected: 只剩完成页 report 区那一处 `conic-gradient`（功能性环形）与中性骨架 shimmer；无蓝色。

- [ ] **Step 3: 微信开发者工具整体走查**

逐页打开（5 个 tab + detail/phrase-detail/word-list/search/quiz-play/quiz-result/learn-session/settings），目视确认：暖白底、珊瑚单一强调、无渐变装饰、卡片细线、数字等宽、无错位。记录任何遗漏并回到对应任务修复。

- [ ] **Step 4: Commit（如有收尾修复）**

```bash
git add -A && git commit -m "style: final sweep for coral minimal design system"
```

---

## Self-Review（计划自检）

**Spec 覆盖：**
- A1 令牌 → Task 1 ✓；A2 app.json → Task 2 ✓；A3 组件 → Task 3 ✓；A4 逐页 → Task 4-11 ✓；完成页重设计 → Task 10 ✓；验收标准（无蓝/无渐变、单一强调、等宽数字、完成页对齐、暗色不破坏）→ Task 12 校验 ✓。
- 子项目 B 不在本计划范围（spec 已声明先 A 后 B）。

**占位符扫描：** 无 TBD/TODO；每个改动给了具体值或可执行的"配方 + 行号"；完成页给了完整 WXML/WXSS。

**类型/命名一致性：** 完成页 WXML 绑定字段（`report.firstPassRate`/`firstPassCorrect`/`totalItems`/`durationDisplay`/`distribution.*`/`studyStreak`）与 `learn-session.js` 现有 `report` 对象一致；CSS 类名 `report__*` 在 WXML 与 WXSS 间一致。
