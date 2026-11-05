# 小程序UI改版为自然有机风设计系统

## Goal

将 `miniprogram/` 的整体视觉从现有「珊瑚极简」设计系统（暖白 + 近黑 + 单一珊瑚橙强调色 #F4502E，见 `ad54426`~`270be69` 一系列 commit）整体替换为「自然有机风」（Natural Organic）：大地色系、有机圆角、克制阴影、去饱和、无渐变。覆盖 5 个 tab 页面、5 个复用组件、全部二级页面，以及 tabBar 图标。

## Background / Confirmed Facts

- 设计 token 集中定义在 `app.wxss` 的 `page` 选择器（`--color-*`/`--font-size-*`/`--spacing-*`/`--radius-*`/`--shadow-*`），页面通过 `page.dark` 类切换夜间模式（由 `pages/settings/settings.js` 的 `darkMode` 设置驱动，默认关闭）。
- 但 token 只覆盖约定俗成的一部分：跨 16 个 wxss 文件仍有 174 处字面量 `border-radius`、105 处字面量十六进制色值、18 个文件直接写 `rgba(...)`，需要逐文件走查修改，不能只靠改 `app.wxss` 一次性生效。
- `--color-primary-gradient` 这个 token 被 30+ 处 `background: var(--color-primary-gradient)` 引用（hero 区块、CTA 按钮、进度条头部等），是渐变改纯色时唯一可以「改一处、全局生效」的 token；其余渐变（如骨架屏 shimmer 用的 `linear-gradient(90deg, var(--color-border) ...)`）是结构性动效，非品牌色渐变，予以保留。
- tabBar 图标（`static/icons/{home,library,review,quiz,profile}{,-active}.png`，共 10 张）是多色手绘风格（蓝/粉等饱和色），与自然有机风的去饱和大地色调冲突，用户已确认本任务需同步重绘为单色线条图标。
- 风格指南本身是 Tailwind/HTML 的 class 字典，需翻译为等价 WXSS token/字面量；指南「模板骨架」章节里的 neo-brutalist 卡片示例（`border-2 border-black shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]`、hover 位移）与同一份指南前面的「禁止项」（禁止纯黑、禁止 shadow-lg/xl、禁止尖锐硬阴影）直接矛盾——以「Token 字典」「[FORBIDDEN]/[REQUIRED]」「自检清单」三节为准，忽略模板骨架里冲突的视觉细节，只借用其页面结构思路。

## Decisions (resolved via user interview)

1. **改动范围**：整体替换（非局部试用、非仅抽取元素）。5 个 tab 页 + `pages/{detail,phrase-detail,word-list,search,settings,learn-session,quiz-play,quiz-result}` + 5 个组件（`quiz-option`/`calendar`/`word-card`/`phrase-card`/`progress-bar`）全部纳入。
2. **品牌强调色**：陶土棕/赤陶色。Light: `#B5623B`（主）/ `#8F4A2A`（深色态，按下/hover 用）。
3. **夜间模式**：保留功能，但调色板改为暖色深色调（不再是现有 iOS 黑+蓝）：背景 `#2A211C`、卡片 `#362B24`、文字 `#F0E8DF`、强调色 `#D98860`（提亮版陶土棕，深色背景下需要更亮的强调色保证对比度）、边框 `#4A3D34`。
4. **标题字体**：中文标题不使用衬线体（宋体在 Android 上系统支持不一致，且读起来偏新闻感而非手工感），改用粗细对比（黑体 700 字重 + 更大字号/更紧字距）营造层级；英文/数字（单词、音标、百分比、天数等 monospace 场景之外的场景）可用 `Georgia, serif` 提升手写质感。正文统一无衬线（沿用系统 `-apple-system` 栈）。
5. **TabBar 图标**：本任务范围内同步重绘为单色线条图标（陶土棕/暖石色单色版本），替换 10 张 PNG（含 @2x/@3x 或 WeChat 要求的对应尺寸）。

## Requirements

### R1 — 全局 Design Token 替换（`app.wxss`）
- 替换 light 模式全部 `--color-*` 变量为大地色系（见 Decisions #2；页面背景与卡片背景需区分层次：卡片用米白 `#FAF6F1`，页面背景用比卡片更深一档的暖燕麦色，制造卡片浮起的层次，而非现在页面背景 `#F5F4F1` 和卡片白 `#ffffff` 的对比方式）。
- 替换 dark 模式（`page.dark`）全部变量为 Decisions #3 的暖色深色调。
- `--color-success`/`--color-warning`/`--color-error` 改为去饱和大地色版本（禁止 `bg-blue-500`/`bg-purple-500`/`bg-cyan-500` 类冷色调、禁止霓虹高饱和色）。
- `--color-primary-gradient`（light + dark 两处定义）改为纯色（非 `linear-gradient(...)`），值等于 `--color-primary`，从根上消除 30+ 处引用点的渐变，无需逐处修改调用点。
- `--radius-card` 等圆角 token 整体放大（如 2rem 级别，换算约 `64rpx`），去掉尖锐/极小圆角；`--radius-round` 保留（按钮/输入框/标签的 `rounded-full`）。
- `--shadow-*` 系列进一步收敛为克制阴影（对齐 `shadow-none`/`shadow-sm`/`shadow-md`，禁止 `shadow-lg`/`shadow-xl`/`shadow-2xl` 量级的浓重投影），去掉 `--shadow-cta` 的珊瑚色高饱和光晕，CTA 按钮改为纯色填充 + 克制投影。
- 交互态对齐指南：过渡统一 `transition-colors`/`transition-all` + `duration-300`（保留现有 cubic-bezier 弹性按下手感可酌情简化为更平实的 ease，避免"高科技感"曲线），按下态对齐 `active:scale-95` 量级。

### R2 — 逐文件字面量清理（16 个 wxss 文件）
对以下文件中的字面量 `border-radius`、十六进制色值、`rgba(...)` 逐一走查，替换为 R1 中新增/调整后的 token，禁止残留冷色调、纯黑、尖锐直角、重投影：
`pages/{index,library,review,quiz,profile,detail,phrase-detail,word-list,search,settings,learn-session,quiz-play,quiz-result}.wxss`、`components/{quiz-option,calendar,word-card,phrase-card,progress-bar}.wxss`。

### R3 — TabBar 图标重绘
- 重绘 `static/icons/{home,library,review,quiz,profile}.png` 与对应 `-active.png`（共 10 张）为单色线条风格，未选中态用暖石色描边、选中态用陶土棕描边/填充，与 `app.json` 里 `tabBar.color`/`selectedColor` 保持同色系（`selectedColor` 也需同步改为 `#B5623B`）。
- 尺寸与现有文件规格保持一致（WeChat tabBar 图标标准尺寸，参照现有 PNG 的像素尺寸导出）。

### R4 — 字体与排版
- 中文标题：移除/不引入衬线体，改用字重（600→700）+ 字号/字距调整强化层级。
- 英文与数字内容（单词卡、音标、百分比、天数等非等宽数字场景）可应用 `Georgia, serif`；已有 `--font-mono` 等宽数字场景（时长、连续天数、计数）保持不变，不受本次字体调整影响。

## Out of Scope

- 后端逻辑、测验/复习调度逻辑（与本任务无关，属于并行的 `07-08-quiz-logic-cleanup` 任务，不得相互影响）。
- 新增页面、新增交互功能；本任务只做视觉样式层替换，不改变 wxml 结构/交互行为，除非某处结构必须调整才能承载新的有机圆角卡片布局。
- 品牌 Logo / 小程序码等超出 `miniprogram/` 目录的物料。

## Acceptance Criteria

- [ ] `app.wxss` light + dark 两套变量均替换为大地色系（暖色深色调），无残留冷色 `#0A84FF` 等 iOS 蓝、无纯黑 `#000000` 背景/文字。
- [ ] 全仓库 `miniprogram/**/*.wxss` 中不再出现 `linear-gradient` 形式的品牌色渐变（骨架屏 shimmer 灰度渐变除外）。
- [ ] R2 列出的 16 个 wxss 文件中，字面量色值/圆角/阴影已替换为大地色系 token 或等价新字面量，人工抽查每个文件至少 1 处修改前后对比。
- [ ] 5 个 tab 页 + `quiz-play`/`learn-session` 关键交互页在 WeChat 开发者工具预览下无明显珊瑚橙/冷色残留，圆角统一偏大、阴影克制。
- [ ] `app.json` 的 `tabBar.selectedColor` 更新为陶土棕 `#B5623B`，10 张图标替换为单色线条风格且选中/未选中态视觉区分清晰。
- [ ] 夜间模式切换后（`settings` 页开关）呈现暖色深色调，而非现有蓝色 iOS 深色。
- [ ] 中文标题无衬线残留（不引入 `Songti`/宋体字体声明）。
