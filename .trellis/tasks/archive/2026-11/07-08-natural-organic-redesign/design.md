# 技术设计：自然有机风改版

## 架构边界

- 仅 `miniprogram/` 目录：`app.wxss`、`app.json`（tabBar 颜色）、`pages/**/*.wxss`、`components/**/*.wxss`、`static/icons/*.png`。
- 不改 `.wxml`（结构）、不改 `.js`（行为），除非某处圆角/层次必须通过结构调整才能承载（预期极少，逐个记录在 implement 阶段）。
- 不触碰 `backend/`；与并行任务 `07-08-quiz-logic-cleanup` 无交集，两者可独立提交。

## Token 映射表（Tailwind 风格指南 → WXSS 变量）

### Light 模式（写入 `app.wxss` `page` 选择器）

| 用途 | 现值（珊瑚极简） | 新值（自然有机风） | 说明 |
|---|---|---|---|
| `--color-primary` / `--color-accent` | `#F4502E` | `#B5623B` | 陶土棕，用户已确认 |
| `--color-primary-dark` | `#D83C1C` | `#8F4A2A` | 按下/hover 态 |
| `--color-primary-gradient` | `linear-gradient(135deg, ...)` | `#B5623B`（纯色，值同 primary） | 消灭品牌渐变；30+ 调用点零改动生效 |
| `--color-bg` | `#F5F4F1` | `#EFE8DC` | 暖燕麦，比卡片色更深一档 |
| `--color-card` | `#ffffff` | `#FAF6F1` | 指南规定的米白卡片色 |
| `--color-text-primary` | `#1A1A1A` | `#3D3833` | 暖灰黑，非纯黑 |
| `--color-text-secondary` | `#6A6A68` | `#8A8175` | stone-500 等价 |
| `--color-text-hint` | `#9A9A98` | `#A89F8F` | stone-400 等价 |
| `--color-border` | `#E8E6E1` | `#E7E1D6` | stone-200 等价 |
| `--color-border-strong` | `#D6D4CE` | `#D6CDBC` | stone-300 等价 |
| `--color-success` | `#34C759` | `#6B8068` | 去饱和鼠尾草绿 |
| `--color-warning` | `#FF9F0A` | `#B58B3E` | 焦糖橄榄黄 |
| `--color-error` | `#FF3B30` | `#A23E2E` | 暗砖红，避免高饱和警示红 |
| `--radius-sm` | `8rpx` | `24rpx` | 禁止 rounded-sm/none |
| `--radius-md` | `12rpx` | `40rpx` | |
| `--radius-card` | `16rpx` | `64rpx`（≈ Tailwind `rounded-[2rem]`） | 卡片大圆角是本风格标志性特征 |
| `--radius-round` | `999rpx` | `999rpx`（不变） | 按钮/输入框/标签沿用胶囊形 |
| `--shadow-card` | `0 1rpx 2rpx rgba(58,38,28,.04)` | `none` | 对齐 `shadow-none`，卡片靠 `border` 分层 |
| `--shadow-card-hover` | `0 4rpx 16rpx rgba(...,.08)` | `0 2rpx 8rpx rgba(61,56,51,.06)` | 对齐 `shadow-sm` |
| `--shadow-float` | `0 12rpx 40rpx rgba(...,.14)` | `0 6rpx 20rpx rgba(61,56,51,.10)` | 对齐 `shadow-md`，禁止再重 |
| `--shadow-cta` | `0 8rpx 20rpx rgba(244,80,46,.45)`（高饱和光晕） | `0 4rpx 12rpx rgba(181,98,59,.18)` | 大幅收敛，去掉"发光"感 |

### Dark 模式（`page.dark`，即"夜间模式"，见 `pages/settings/settings.js`）

| 用途 | 现值（iOS 风） | 新值（暖色深色调） |
|---|---|---|
| `--color-primary` / `--color-accent` | `#0A84FF` | `#D98860`（提亮版陶土棕，保证深色背景对比度） |
| `--color-primary-dark` | `#409CFF` | `#B5623B` |
| `--color-primary-gradient` | `linear-gradient(...)` | `#D98860`（纯色） |
| `--color-bg` | `#000000` | `#2A211C` |
| `--color-card` | `#1C1C1E` | `#362B24` |
| `--color-text-primary` | `#F5F5F7` | `#F0E8DF` |
| `--color-text-secondary` | `#98989D` | `#C9BEB0` |
| `--color-border` | `#38383A` | `#4A3D34` |
| `--color-success/warning/error` | iOS 饱和色 | 同 light 的大地色系提亮版（success `#7F9678`, warning `#C9A25C`, error `#B85847`） |

### 字体（`app.wxss` 全局 + 各标题 class）

- 正文：不变，沿用 `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`。
- 中文标题（`.text-display/.text-heading/.text-title/.page-title/.section-title`）：不引入 `Songti`/serif；`font-weight` 从 600/700 保持或上调到 700，字号不变，`letter-spacing` 可略微收紧（现有 `--tracking-tight: -0.5rpx` 保留或加深到 `-1rpx`）制造更强对比。
- 英文/数字场景（音标、百分比、天数等非 `--font-mono` 等宽计数场景）：新增 `--font-serif-accent: Georgia, 'Songti SC', serif` 变量，仅在具体英文单词/音标展示处按需应用，不动全局正文字体栈。

### 交互态

- `.btn:active` 现为 `opacity:.9; transform:scale(.965)` → 改 `transform:scale(.95)`，去掉 `opacity` 变化（指南只要求 `active:scale-95`，不要求透明度变化）。
- `.card:active` 现为 `scale(.985)` → 可保留或轻微加深到 `scale(.98)`，不强制。
- `transition` 统一使用 `ease`/`ease-out` + `duration-300`（`0.3s`），移除现有 `cubic-bezier(0.34,1.4,0.64,1)` 回弹曲线（回弹感偏"活泼科技"，与自然有机的沉稳克制冲突）。

## 迁移策略：Token 优先，字面量兜底

1. **第一层（一次性生效）**：只改 `app.wxss` 的变量定义，30+ 处 `var(--color-primary-gradient)`、所有引用 `var(--color-*)`/`var(--radius-*)`/`var(--shadow-*)` 的地方自动继承新值，零风险。
2. **第二层（逐文件必须手工过）**：16 个 wxss 文件里的字面量 `border-radius: Nrpx`、十六进制色值、`rgba(r,g,b,a)`。这些不受 token 变化影响，必须逐处判断：
   - 字面量色值如果明显是"珊瑚橙的另一种写法"（如 `rgba(244, 80, 46, ...)`），替换为 `rgba(181, 98, 59, ...)`（陶土棕的 rgba 形式）或改写为引用新 token。
   - 字面量圆角如果 < 32rpx 且用于卡片/容器类元素，上调到 48-64rpx 区间；用于小型徽标/标签的圆角可保持胶囊形（沿用 `--radius-round`）。
   - 结构性灰度渐变（骨架屏 shimmer：`linear-gradient(90deg, var(--color-border) 25%, ...)`）保留，不视为"品牌渐变禁令"的违反对象，因为它引用的已经是新 border token，颜色会自动跟着变暖。
3. **不做的事**：不重写渐变 shimmer 动效逻辑、不引入 CSS-in-JS 或预处理器、不改变现有 BEM/命名约定。

## TabBar 图标重绘

- 现状：`static/icons/*.png` 均为 81×81px 单尺寸 PNG（WeChat 未要求多倍图变体），多色手绘风格。
- 新方案：单色线条图标（描边风格），未选中态用暖石色（建议 `#A89F8F`，对应 `--color-text-hint`）描边，选中态用陶土棕 `#B5623B` 描边/轻填充，与 `app.json` 的 `tabBar.color`（改为 `#A89F8F`）/`selectedColor`（改为 `#B5623B`）保持同源。
- 生成方式：本地无 Pillow 依赖（已确认 `ModuleNotFoundError`），实现阶段需先 `pip install Pillow` 到临时/scratch 环境，用简单矢量图形（圆形+多边形描边路径）程序化绘制 5 个图形（首页-房子轮廓、内容库-书本轮廓、复习-日历/时钟轮廓、测验-靶心轮廓、我的-人像轮廓），导出 81×81 透明背景 PNG，两套（未选中细线 + 选中加粗/填充）。若程序化绘制效果不理想，退化方案是用现有 PNG 的 alpha 蒙版做「形状保留、颜色替换」的简化重上色（仅当形状本身已经接近线条风格时可行，需实现阶段现场判断，不预先承诺）。

## Rollout / Rollback

- 单次 PR/commit 覆盖全部文件，不做分批发布（小程序无灰度机制，样式改动本身可逆风险低）。
- 回滚方式：`git revert` 该 commit 即可完整恢复珊瑚极简系统，因为不改 `.js`/`.wxml`，无数据结构迁移风险。
- 验证方式：微信开发者工具本地预览 5 个 tab 页 + `quiz-play`/`learn-session`/`detail`/`phrase-detail`，切换夜间模式开关，人工比对色值/圆角/阴影是否符合 Token 映射表。
