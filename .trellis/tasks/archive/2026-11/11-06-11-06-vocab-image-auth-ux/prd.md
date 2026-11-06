# PRD — 生词本默认选中 / 生图模型与 OSS 封面 / 登录拦截 / 卡片展开交互

用户提出的 4 项优化（2026-11-06）。

## 1. 生词本去掉默认选中

**现状**：进入 `/vocab` 时没有 `?item=` 参数也会回退选中第一条（列表高亮 + 桌面端右侧详情面板直接渲染第一条的卡片）。

**需求**：进入生词本不默认选中任何条目；用户点击列表行后才出现选中态与详情。

**验收**：
- 无 `?item=` 进入 `/vocab`：无行高亮；桌面端（≥768px）详情面板显示空态占位（不是第一条的内容）；移动端行为不变（本就需要显式选中才显示详情）。
- 带 `?item=p1` 进入仍正常选中对应条目。
- 搜索过滤导致选中项不在结果内时：无选中态（与现在一致），详情面板空态。

## 2. 生图模型可维护 + 封面图 + OSS

**现状**：每日内容的文本模型走 `app_settings`（DB）> env > 默认的维护链，管理后台「AI 设置」可改；但配图只有 ElevenLabs Flows 的 env 配置，模型写死白名单，实际生产未启用。图片存本地 docker 卷，无 OSS。

**需求**：
1. 生图模型与文本模型一样可维护：管理后台 AI 设置新增图像生成配置（base_url / API Key / 模型名 / 尺寸 / 启用开关），DB > env > 默认，改完立即生效。**默认模型 `wan2.7-image-pro`**（阿里云百炼，OpenAI 兼容 `/images/generations`）。base_url 与 API Key 默认**继承文本模型配置**（生产环境两者同为 DashScope compatible-mode，同一个 key 可直接生图）。
2. 生成 10 个大类（life/travel/work/social/shopping/health/communication/education/entertainment/emergency）的默认封面图，风格与现有主题配图一致（flat cut-paper、mint/coral/yellow）。
3. 基于每日推送内容主题生成封面图（现有 `generate_content_image` 流程切换到新 provider）。
4. 管理后台可管理每日封面图：查看当前封面、重新生成、上传自定义封面。
5. 对接 OSS：复用 forjing 项目的 OSS 环境（同桶 `forjing`，独立前缀 `easyspeak/` 存 easyspeak 内容），后端零依赖手写 V1 签名（同 forjing `src/lib/storage.ts` 方案）。未配置 OSS 时回退本地目录（开发态）。

**验收**：
- AI 设置页可独立修改图像模型配置并保存生效；「测试生图」能验证连通性（真实生成一张，按钮上注明会产生费用）。
- 未显式启用时不产生任何付费调用（沿用 opt-in 计费原则：`image.enabled` 默认关闭，env `IMAGE_ENABLED` 或后台开关打开）。
- 配图存储：OSS 配置齐全时写入 `easyspeak/daily/{sha256}{ext}` 与 `easyspeak/categories/{category}.png`；图片服务端点未配置 OSS 时行为不变（本地文件 + 1 年缓存），配置 OSS 后本地文件存在则优先本地，否则 302 到签名 URL（≤1h 有效期）。
- 前端 `ThemeCover` 兜底链新增大类图端点：每日图 > 大类默认图（新端点）> 本地 manifest > 遗留静态图。
- 实际产出：部署后生成 10 张大类默认图 + 当日（或最新一期）每日内容封面图，并能在 web 端看到。
- 旧客户端兼容：`DailyContent.image_path` 仍存裸文件名，`/daily/image/{content_id}/{filename}` URL 形状不变。

## 3. 未登录拦截

**现状**：`isLoggedIn()` 只检查 localStorage 里是否有 token，从不校验有效性；token 失效后（30 天过期 / 服务端重置）应用直接跳过登录门。且运行时 401 最终失败只清 token 不重开登录门——用户可以在未登录状态下浏览 `/library` 等所有页面（daily 接口多为公开/可选登录，页面照常渲染）。另外登录门也会盖住 `/admin`（管理员后台本应免用户登录、凭 admin key 进入）。

**需求**：除 `/admin`（直接输入网址 + admin key 进入）外，所有路径必须登录后才能进入。

**验收**：
- 无 token / token 失效：直接访问任何路径（含 `/library`）都被登录门拦截；token 失效的判定在启动时通过服务端校验（新增轻量 `GET /auth/me`），运行时任意请求 401 且静默重登失败后立即重开登录门（无论当前在哪个页面）。
- 离线/网络异常时放行（PWA 容忍），不误伤有效会话。
- `/admin` 不被用户登录门遮挡：未登录状态直接访问 `/admin` 可进入 admin key 输入页；从 `/admin` 导航去其他页面时登录门正常出现。
- 已登录用户一切行为不变（30 天 token 期间不多余请求——校验仅启动时一次）。

## 4. 卡片例句展开影响相邻卡片

**现状**：web 端短语/单词卡片在桌面端一行两张（`.detail-phrases`、`.word-list-card.grid-words`、`.preview-grid`、`.card-grid`），例句在文档流内条件渲染，展开后卡片撑高，同行相邻卡片被拉伸/推移。

**需求**：修改交互，展开例句不影响旁边的框。

**验收**：
- ≥768px（短语区/预览区）与 ≥860px（单词区）双列布局下，展开例句为零布局位移：例句列表以覆盖式浮层出现在卡片下方（带底色/投影/圆角，超高可滚动），相邻卡片与后续行不动。
- 移动端单列（<768px）保持现有文档流内展开（推开下方内容），交互不变。
- 单列上下文（生词本详情面板、详情页单词区 <860px）行为不变。
- 键盘可达性不回退（展开/收起按钮 focus 正常）。

## 非目标

- 小程序端无生词本页面，不涉及。
- 不做桶级 public-read / CDN / 自定义域名；沿用私有桶 + 签名 URL。
- 不迁移存量本地图片到 OSS（新图走 OSS，旧图本地优先命中）。
- ElevenLabs Flows 生图代码路径移除（生产从未启用，无存量数据依赖；相关 env 保留但不再被读取——见 design.md 兼容性说明）。
