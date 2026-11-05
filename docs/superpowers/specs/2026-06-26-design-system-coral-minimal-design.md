# EasySpeak 设计系统改版：极简 + 单一珊瑚强调

日期：2026-06-26
状态：已确认设计方向，待写实现计划

## 背景与目标

当前 App 视觉问题：满屏 iOS 蓝 `#007AFF` + 渐变 + 多处"彩虹色"硬编码（`#ff6b6b` `#4ecdc4` `#7465e7` `#10b981` 等），整体偏"AI 套壳"味、不够简约年轻。

本次目标：用一套**极简、单一强调色**的设计语言统一全项目页面：
- 暖白底 + 近黑字 + **唯一强调色珊瑚橙 `#F4502E`**（单一 accent，全页一致）。
- 去渐变、去彩虹色、阴影改细线（hairline）、留白优先。
- 数字统一等宽字体，提升"数值感"。

设计依据：完成页极简草图（已与用户确认方向）。本文件只覆盖**子项目 A（设计系统 + 全局铺开）**；功能优化见末尾「子项目 B（后续）」。

### 范围决策（已确认）
- 主色全 App 换珊瑚橙，单一强调色（含 tabBar 选中色、导航、按钮、所有强调）。
- 本轮**只做亮色**；`page.dark` 暗色令牌保留现状、不破坏、之后单独跟进。
- 顺序：先做设计系统（A），后做功能优化（B）。

## 非目标（Non-goals）
- 不重做暗色模式配色（保留现有 `page.dark` 代码，确保不报错即可，标注"待跟进"）。
- 不改信息架构、页面路由、tabBar 页面顺序、文案语气。
- 不在本子项目内做功能逻辑改动（发音/干扰项/语境题/音效属于子项目 B）。
- 不引入自定义字体文件（小程序加载成本高）；靠系统字体 + 字号/字重/留白 + 等宽数字做层次。

## 设计令牌（亮色，单一来源 `miniprogram/app.wxss`）

### 颜色
| 令牌 | 旧值 | 新值 | 说明 |
|---|---|---|---|
| `--color-primary` | `#007AFF` | `#F4502E` | 珊瑚橙，主操作/强调 |
| `--color-primary-dark` | `#0056CC` | `#D83C1C` | 按下/深色态 |
| `--color-primary-gradient` | 蓝色渐变 | `#F4502E` | **改为纯色**，一改拍平所有走令牌的渐变 |
| `--color-accent` | `#007AFF` | `#F4502E` | 与 primary 同值（单一强调） |
| `--color-bg` | `#F5F5F7` | `#F5F4F1` | 暖白 |
| `--color-card` | `#ffffff` | `#FFFFFF` | 不变 |
| `--color-text-primary` | `#1D1D1F` | `#1A1A1A` | 近黑 |
| `--color-text-secondary` | `#86868B` | `#6A6A68` | 提高对比 |
| `--color-text-hint` | `#AEAEB2` | `#9A9A98` | |
| `--color-border` | `#D2D2D7` | `#E8E6E1` | 细线，暖调 |
| `--color-border-strong`（新增） | — | `#D6D4CE` | 次要按钮描边/强调分隔 |
| `--color-success` | `#34C759` | `#34C759` | 保留（答对反馈，语义色） |
| `--color-warning` | `#FF9F0A` | `#FF9F0A` | 保留 |
| `--color-error` | `#FF3B30` | `#FF3B30` | 保留（答错反馈，语义色） |

单一强调原则：除 success/warning/error 三个**语义反馈色**外，全页强调只用珊瑚橙；其余一律中性灰阶。

### 字体
- 新增 `--font-mono: 'SF Mono', ui-monospace, 'Menlo', 'Roboto Mono', monospace;`
- 数字类内容（用时、连续天数、计数、百分比、音标）统一使用 `--font-mono`。

### 阴影 → 细线
- `--shadow-card`：降为极弱或置空；`.card` 改为 `border: 1rpx solid var(--color-border)`，去重阴影。
- `--shadow-float` 保留（真正浮层/弹窗用），但减弱。

### 圆角（沿用现有，明确规则）
- 卡片 `--radius-card: 16rpx`；按钮胶囊 `--radius-round: 999rpx`；小元素 `8/12rpx`。全项目遵守此一套，不混用。

## 工具类改造（`app.wxss`）
- `.card`：白底 + `1rpx` 细线边框 + 去重阴影；`:active` 用轻微 `scale(0.985)`，不再加重阴影。
- `.card-gradient`：渐变背景改为珊瑚纯色（或重命名为 `.card-accent`）；内部文字对比保持。
- `.btn-primary`：珊瑚平涂 + 白字（去渐变）。
- `.btn-outline` / 次要按钮：透明底 + `--color-border-strong` 描边 + 近黑字（珊瑚只留给主操作）。
- `.btn-accent`：保留为珊瑚（与 primary 等价）。
- `.tag`：珊瑚淡底 `rgba(244,80,46,0.08)` + 珊瑚字。
- `.badge`：通知计数保留语义红 `--color-error`。
- `.progress-bar-fill`：珊瑚平涂（去渐变）；轨道用 `--color-border`。
- `.divider`：用 `--color-border`。

## `app.json`
- `tabBar.selectedColor`：`#007AFF` → `#F4502E`。
- `tabBar.color`（未选中）：→ `#9A9A98`。
- `window.navigationBarBackgroundColor` / `backgroundColor`：`#F5F5F7` → `#F5F4F1`。

## 组件改造（`miniprogram/components/`）
逐个去硬编码、去渐变、改细线、对齐令牌：
- `phrase-card`（10 处硬编码/渐变）
- `quiz-option`（7 处）：选中/正确/错误态用珊瑚 + success/error 语义色，去渐变。
- `progress-bar`（1）、`calendar`（1）、`word-card`（0，仅核对）。

## 逐页铺开（`miniprogram/pages/`）
原则：能走令牌的删除硬编码改用 `var(--color-*)`；页面内 `linear-gradient(...)` 改平涂；彩虹色收敛为珊瑚/中性。按硬编码密度排序：

1. `quiz`（43）
2. `index`（23）
3. `profile`（16）— 含学习连续/打卡可视化
4. `learn-session`（12）— **含完成页重设计，见下**
5. `detail`（11）
6. `review`（10）
7. `quiz-play`（6）、`library`（4）、`quiz-result`（3）、`phrase-detail`（3）、`word-list`（2）
8. `settings`（0）、`search`（0）— 仅核对继承效果

含 `linear-gradient` 的文件（需逐个换平涂）：index、profile、review、detail、quiz、learn-session、library、word-list、quiz-result、phrase-detail、components/progress-bar、components/phrase-card。

## 完成页重设计（`learn-session` report 区）
按已确认的极简草图重建 `learn-session.wxml` 的 `phase === 'report'` 区块与对应 wxss：
- 删除导致错位的空占位 `<text>` 节点（现 wxml 行 272/287/292/297）。
- 结构：顶部（主题 · 类型 + 日期 mono）→ 主指标**一次通过率**环形（细环 7rpx 比例，珊瑚弧）+ 旁白「8 项里 6 项一遍就过」→ 用时/项目（细线分隔，mono 数字）→ 掌握度单条分段（牢记=墨黑 / 记住=灰 / 待复习=珊瑚）+ 图例 → 连续打卡（珊瑚数字 + 一周细条）→ 胶囊按钮（分享=描边、返回首页=珊瑚）。
- **指标口径**：主环展示「一次通过率」（firstPassRate），不展示「最终通过率」——因学习流程答错入 retryQueue 反复重练直到全过才进报告，finalPassRate 恒为 100%（仅在词条无测验题的异常情况才 <100%）。
- 「待复习」= 现 distribution 里 forgot + fuzzy 合并，用珊瑚提示"该回头看的"。

## 验收标准
- 全项目无 iOS 蓝 `#007AFF`、无渐变残留（grep 校验：`#007aff`、`linear-gradient` 在 pages/components 内归零或仅剩注释）。
- tabBar 选中、导航、按钮、强调全部珊瑚；除 success/warning/error 外无第二强调色。
- 数字类内容使用等宽字体。
- 完成页对齐、无空占位节点，主环显示一次通过率。
- 亮色模式下各页面在微信开发者工具中目视一致、无错位；`page.dark` 不报错（暂不要求暗色配色完美）。

## 子项目 B（后续，决策已定，另写 spec）
先做 A，再做 B。B 的方向已确认，先记录避免丢失：
1. **统一发音**：新建 `utils/tts.js`（单一 `InnerAudioContext` + 有道→百度兜底 + 播放状态回调）；给 `phrase-card` 加发音按钮，并补齐 library/word-list/search/phrase-detail 等缺发音处。
2. **干扰项质量**：学习流程 `_learn_distractors` 改 `allow_ai=True`（DeepSeek 近义/易混 + `distractor_cache` 缓存）；`distractors.py` 兜底改为同内容/同词性优先 + 打乱；增加整场会话去重。
3. **语境题**：`learn_phrase_context_phrase`（learn.py 244/295）改为挖空填空（例句中目标短语挖成 `______`）；无法挖空时退化为释义题，不泄露答案。
4. **音效**：设置页加「音效」开关（存 `SETTINGS`，默认开）；SFX 音频上下文设 `obeyMuteSwitch: true` 跟随手机静音（发音上下文保持 `false`）；逐上下文 `obeyMuteSwitch` 在目标基础库的可用性需实现时验证，兜底退化为"仅开关控制"。附音效素材获取指南（Pixabay / Mixkit / Freesound / Kenney，时长 <1s）。
