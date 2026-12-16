# 品牌气泡卡与相册保存技术设计

## 1. Dependencies and boundaries

- 复盘数据、状态机和接口：`12-16-conversation-wrapup-recap` 提供 `GET /api/v1/conversation/sessions/{id}/recap`、`POST .../recap/retry` 及已校验的 `ConversationRecapPayload`。
- 对话页：`web/src/pages/Conversation.tsx`；历史页：`web/src/pages/ConversationHistory.tsx`。两处只挂载统一入口组件，不在页面内散落渲染、轮询或保存逻辑。
- 原生桥参照：`web/src/lib/nativeAudio.ts`、`ios/App/App/SceneDelegate.swift`、`android/app/src/main/java/xyz/amazingzz/easyspeak/NativeAudioPlugin.java`、`MainActivity.java`。项目根 `package.json` 使用 Capacitor `8.6.0`，不依赖第三方相册插件。
- 本地资源：`web/public/fonts/playful/host-grotesk.ttf`、`instrument-sans.ttf`、`web/public/icons/app-20261106-512.png`；全部同源访问，Canvas 可正常 `toBlob`。

建议模块拆分：

```text
web/src/lib/recapCard/
  model.ts        payload 校验、四态视图模型、文案映射
  text.ts         文本清理、字素切分、测量、换行、省略、高亮区间
  layout.ts       1080×1350 纯布局计算，输出带坐标的绘制场景
  draw.ts         Canvas2D 绘制、字体/图标缓存、渲染与 PNG 导出
web/src/lib/nativeMedia.ts       Capacitor 能力检测、保存编排、Web 兜底
web/src/lib/conversationRecap.ts 状态加载/轮询/重试/失效事件（消费复盘 API）
web/src/components/RecapCardDialog.tsx + .css
web/src/components/ConversationRecapEntry.tsx + .css
```

原生文件：

- `ios/App/App/NativeMediaPlugin.swift`，并在 `EasySpeakBridgeViewController.capacitorDidLoad()` 注册；加入 Xcode App target。
- `android/app/src/main/java/xyz/amazingzz/easyspeak/NativeMediaPlugin.java`，在 `MainActivity.onCreate()` 按现有模式注册。
- `ios/App/App/Info.plist` 增加 `NSPhotoLibraryAddUsageDescription`；`AndroidManifest.xml` 仅增加 `WRITE_EXTERNAL_STORAGE` 且 `android:maxSdkVersion="28"`。

## 2. Payload → card view model

卡片不自行生成内容，只把服务端 payload 映射为固定卡片字段：

| 字段 | 来源 | 约束 |
| --- | --- | --- |
| 日期 | `date` | 严格 `YYYY-MM-DD`，按日期拆分格式化 `12月16日` / `12.16`，不依赖设备时区解析 |
| 状态胶囊 | `variant` / `correction_mode` | `full` 显示纠错模式（沉浸畅聊/实时教练）；`coach` 显示“实时教练”；`light` 显示“轻量复盘”；`open_mic` 显示“今日开麦” |
| 主题 | `theme.en` / `theme.zh` | 英文最多 2 行，中文最多 1–2 行；缺失时用“今日口语复盘 / 今天开口了”这组不涉及事实的兜底标题 |
| 主气泡 | 按 `variant` 取 `headline/coach/starters/based_on` | 缺必要字段直接判不可用，不拼半张卡 |
| 表达卡 | `expressions[0..1]` | 正常最多 2 个；极端长度时允许省略尾部并记录省略字段 |
| 下次试试 | `next_try` | `open_mic` 不展示；其他状态有则展示 |
| 页脚 | 固定品牌文案 + `date` | 始终固定“开口，就是进步。” |

补充说明：`duration_seconds` 只作为结束后的复盘信息，可在中文主题行显示“聊了 X 分 Y 秒”；未知/负数时不显示，不把结束时长展示为倒计时或进度。

### 四态结构

所有状态共享外框、背景圆形装饰、页头、主题区、白色描边大气泡、硬阴影和页脚，仅替换气泡内部及下方内容。

1. **full**
   - 气泡琥珀标签：“今天最值得带走的一句”。
   - 内容：`headline.en`（1–4 行，含紫/薄荷局部高亮）+ `headline.zh`。
   - 气泡下：“今天带走的表达”标题 + 最多两个并排表达卡；薄荷条“下次试试” + `next_try.en/zh`。
2. **coach**
   - 气泡琥珀标签：“你说的 → 更自然的一句”。
   - 内容：先小字标签“你说的” + `coach.you_said`（普通墨色、不使用删除线或红字）；中间向下箭头/分隔线；再“更自然的一句” + `coach.better`（大号高亮）+ 中文；`coach.note` 以中性说明呈现。
   - 下方仍可放“带走的表达”和“下次试试”，若空间不足按第 4 节优先级压缩。
3. **light**
   - 气泡琥珀标签：“把你说过的词，说成完整一句”。
   - 内容：浅紫小胶囊“你说的：{based_on}” → `headline.en` 完整句 + 中文；`note` 用温和鼓励语，不出现“错误/纠错/说错”。
   - 下方可放表达卡与“下次试试”；表达区标题用“顺手记住”或“今天用到的表达”。
4. **open_mic**
   - 气泡琥珀标签：“下次可以先说这一句”。
   - 内容：3 条按 1/2/3 编号的 `starters[].en/zh`，每条最多 2 行；末尾放 `note` 鼓励语。
   - 不展示表达卡、`next_try`、分数、徽章或任何用户引用，避免暗示用户已说过内容。

## 3. Single-source Canvas rendering

### Rendering pipeline

1. `validateCardPayload(raw)` 校验 `version/variant/字段类型/数组长度/字符串上限`；失败抛出稳定错误码，由入口显示不可用态。
2. `loadCardAssets()` 单例缓存：
   - 用 `new FontFace('Host Grotesk', url, { weight: '300 800' })` 与 `Instrument Sans` 加载字体，`document.fonts.add` 后 `await load()`；中文使用 `"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif` 回退。
   - `new Image()` 加载并 `decode()` 品牌图标；同源。
   - 单次加载有 3 秒预算；失败时记录降级标志并使用系统字体继续，不能无限阻塞。模块级 Promise 保证复用，不重复下载。
3. `createLayout(model)` 在注入的测量函数上计算所有换行、字号、坐标、高度与省略结果，得到纯数据场景；不读写 DOM。
4. `paintCard(ctx, layout, assets)` 按场景在 `1080×1350` Canvas 上绘制。
5. `renderCardCanvas(payload)` 创建离屏/挂载 Canvas，执行 assets → layout → paint，返回 Canvas 与 `layout.fits/ellipsizedFields` 诊断；预览把该 Canvas 直接挂进容器并用 CSS 等比缩放，导出直接对该 Canvas 调用 `toBlob`，因此预览和导出是同一张位图。

不采用 DOM 预览 + Canvas 导出的双实现，避免字体度量、CSS 换行、阴影和高亮在两端漂移。

### Painting order

1. 填充暖白背景；绘制右上薄荷圆、左下紫圆及描边（超出画布的部分由画布自然裁掉）。
2. 页头：品牌图标（64×64、圆角描边）、`EasySpeak` 字标、右对齐日期和状态胶囊。
3. 主题区：竖向小色标 + 区块标签、英文主题、中文说明/时长。
4. 主气泡：先画偏移紫/墨色硬阴影和 4px 描边圆角矩形，再画白色底、底部小三角和内部内容。
5. 表达卡（2 列）、“下次试试”薄荷条。
6. 页脚固定基线，左侧“开口，就是进步。”右侧 `M.D`。

所有坐标使用逻辑像素；预览 CSS 宽度自适应但 `aspect-ratio: 4/5`，`canvas.width=1080, height=1350`，不按设备 DPR 重画。颜色硬编码为卡片品牌调色板，不读取应用 `prefers-color-scheme` 或 CSS 变量。

### Highlight rendering

- 在 `headline.en` 查找 `headline.highlights` 的大小写不敏感连续子串，映射为字素区间；重叠时合并、无效时忽略。
- 第一个命中用紫色文字；后续命中在文字基线下方绘制薄荷色矩形标记，再以墨色绘制文字，模拟 01 稿的“紫字 + 薄荷荧光笔”。
- 高亮区间先切分为带样式文本 run，再参与换行；禁止因换行丢失样式或把省略号染色。

## 4. Text fitting and overflow budget

以 01 稿 1080×1350 为基准：外边距左右 68、上 62、下 52；页头约 64；页脚 20px 字体；内容区位于页头与页脚之间。推荐字号：

| 元素 | 首选 | 最小 | 最大行数 |
| --- | ---: | ---: | ---: |
| 主题英文 | 76 | 50 | 2 |
| 主题中文 | 29 | 22 | 2 |
| 气泡标签 | 21 | 18 | 1 |
| 主句/更自然一句 en | 59 | 38 | 4（coach/light 3） |
| 主句中文 | 27 | 20 | 2 |
| coach 原句 | 28 | 20 | 2 |
| coach 说明 | 22 | 17 | 2 |
| 表达卡 en / zh | 27 / 20 | 20 / 16 | 2 / 1 |
| 下次试试 en / zh | 29 / 20 | 22 / 16 | 1 / 1 |
| open_mic 起步句 | 30 / 20 | 23 / 16 | 2 / 1 |

布局约束与降级顺序：

1. 文本先归一空白、移除控制字符（U+0000–001F、U+007F–009F）及双向控制字符（U+202A–202E、U+2066–2069）；保留 emoji、标点和英文撇号。用 `Intl.Segmenter` 按字素拆分（不支持时回退 `Array.from`），避免拆断组合 emoji。
2. 换行优先在空格和 CJK 字符边界；单词/URL/无空格串超过可用宽度时按字素强制断开；每行末尾不使用行首禁则标点（，。！？、；：）》】等）。
3. 先按首选字号测量整体内容；若超过可用高度，按 `1 → .94 → .88 → .82` 阶梯缩小正文、表达卡和间距（页头/页脚不缩），不缩小安全边距。
4. 仍超限时按字段上限加 `…`：先截断低优先级字段，顺序为表达卡 → `next_try` → `note` → `you_said` → 主题中文；主句/更自然一句与 `open_mic` 三句保持最高优先级。
5. 仍无法容纳时隐藏最低优先级的次要区块：对 `full/coach/light`，保留主气泡 + `next_try`，允许省略表达卡区；`open_mic` 必须保留 3 条起步句，只能继续省略其说明文字。任何情况下都不允许 `fillText` 画出测量矩形。

`layout.ts` 为所有矩形保存 `x/y/width/height`，测试断言：坐标均位于画布安全区、相邻区块不相交、所有行宽 ≤ 文本框宽度、`layout.fits === true`。正文省略只用于异常超限；正常服务端长度上限内不应触发省略。

## 5. Status, entries, and invalidation

### Shared recap store/client

新增 `web/src/lib/conversationRecap.ts`（如复盘任务已提供同名客户端则直接复用）：

- `getRecap(sessionId)` 调 `GET /conversation/sessions/{id}/recap`，响应 `no-store`。
- `retryRecap(sessionId)` 只在用户明确点“重试”时调用 `POST .../recap/retry`。
- 状态映射：
  - `pending` → “正在整理今日复盘…”；按复盘任务既有退避轮询，不新增第二套定时器。
  - `ready` 且 payload 校验通过 → “查看今日复盘卡”/“再次查看复盘卡”。
  - `ready` 但 payload 校验失败 → “复盘暂不可用”，不画卡。
  - `failed` → 显示错误与可重试按钮；重试中禁用按钮。
  - `insufficient` 且无 payload → “这次没有生成可用的复盘”；有已校验 `open_mic` payload 则可查看。
  - 404/410 → “这条复盘已删除或不可用”，清除本地状态。
- 模块级仅缓存当前页生命周期内的状态，不持久化 payload/图片；提供 `invalidateRecap(sessionId)` 和窗口事件，删除历史成功后调用，订阅的入口关闭预览并清空状态。

### Shared entry component

`ConversationRecapEntry` 接受 `{ sessionId, context: 'post-call' | 'history' }`：

- 在结束态与历史详情页渲染紧凑状态条/按钮；自身不绘制卡片、不发起模型生成。
- 点击“查看复盘卡”打开 `RecapCardDialog`，传入已校验 payload；历史页再次打开复用同一份 `payload`，不会调用生成接口。
- `Conversation.tsx`：仅当会话已结束且存在 `sessionId` 时挂载；位于结束确认区、不遮挡文字复盘和“开始新对话”。新对话开始或离开页面即卸载并关闭弹窗。
- `ConversationHistory.tsx`：数据加载完成后在元信息下挂载；删除成功时先 `invalidateRecap(sessionId)`、关闭弹窗，再返回列表。若接口返回已删除，入口消失且不可重新打开。

## 6. Preview dialog and save UX

`RecapCardDialog`：

```ts
type Props = {
  open: boolean
  sessionId: string
  payload: ConversationRecapPayload
  onClose: () => void
}
```

- 移动端：底部抽屉，最大高 `92dvh`，内容区可滚，4:5 卡片宽度 `min(100%, 430px)` 居中；操作区贴底并加 `env(safe-area-inset-bottom)`。
- 桌面端：居中 modal，最大宽度约 620px；卡片预览完整可见，操作在卡片下方。背景遮罩点击与 Esc 可关闭。
- 打开时先显示 4:5 骨架和“正在生成预览…”，随后在一个 `requestAnimationFrame` 后绘制，避免阻塞打开动画。绘制完成后在后台调用一次 `toBlob` 预热保存用 Blob；用户点击保存时直接使用缓存 Blob，有利于 Web Share 在用户手势内启动。
- 无状态地展示卡片自身文字：Canvas `role="img"` + `aria-label`，同内容另放视觉隐藏的语义节点（主题、主句、表达、下次试试/起步句），屏幕阅读器能读到实际内容。
- 错误/成功状态用 `role="status"` 或 `role="alert"` 输出。权限拒绝时显示“未获得「添加到照片」权限。请到系统设置允许 EasySpeak 添加照片后重试。”，主按钮“去设置”（若桥支持），次按钮“改为分享/下载”；不自动弹系统分享。
- 关闭/卸载时丢弃迟到回调，置空 Canvas 宽高释放 backing store，`URL.revokeObjectURL` 清理下载地址。

按钮文案与结果：

| 场景 | 结果文案 |
| --- | --- |
| 新壳原生保存成功 | 已保存到系统相册 |
| 用户取消系统分享/相册选择 | 已取消保存 |
| iOS/Android 权限拒绝 | 未获得相册添加权限，可去设置或改为分享/下载 |
| 旧壳没有插件 | 当前 App 版本不能直接写入相册，已切换为分享/下载（明确不是已保存） |
| Web Share 成功启动 | 已打开分享面板，请在面板中选择“存储图像”或目标 App；不宣称已入相册 |
| 下载兜底 | 已生成 PNG，请在浏览器下载中查看 |
| 其他失败 | 保存失败，请重试；卡片与预览保持不变 |

## 7. NativeMedia bridge contract

JS 类型：

```ts
interface NativeMediaPlugin {
  getCapabilities(): Promise<{ saveImageToPhotos: boolean; openAppSettings: boolean }>
  saveImageToPhotos(options: { base64Png: string }): Promise<{ saved: boolean }>
  openAppSettings(): Promise<{ opened: boolean }>
}

type SaveOutcome =
  | { status: 'saved'; album: 'photos' | 'pictures' }
  | { status: 'shared' }
  | { status: 'downloaded' }
  | { status: 'cancelled' }
  | { status: 'permission_denied' }
  | { status: 'unsupported' }
  | { status: 'failed'; code: string }
```

- 基础数据为 PNG Blob；传入原生前转无前缀 Base64。限制原始字节 ≤ 20 MiB（1080×1350 正常为 0.3–3 MiB），超限直接报错，避免桥内存膨胀。App 内生成文件名固定 `easyspeak-recap-YYYY-MM-DD.png`，原生端不得直接信任客户端路径/文件名，使用固定前缀 + 时间戳生成文件。
- 原生端验证 PNG 魔数 `89 50 4E 47 0D 0A 1A 0A`、Base64 可解码和图片可解析；失败返回 `INVALID_IMAGE`，不写半张文件。
- 错误码统一：`UNIMPLEMENTED`、`PERMISSION_DENIED`、`CANCELLED`、`INVALID_IMAGE`、`PAYLOAD_TOO_LARGE`、`SAVE_FAILED`。错误消息不含图片内容或底层敏感信息。
- `nativeMedia.ts` 在首次打开预览时调用 `getCapabilities()` 并缓存成功结果；在 `Capacitor.isNativePlatform()` 但调用拒绝为未实现/找不到插件时，判定旧壳 `unsupported` 并缓存到本次页面生命周期，随后走 Web 兜底。普通保存失败不缓存为不支持，以便重试。

### iOS

- `NativeMediaPlugin: CAPPlugin, CAPBridgedPlugin`，`jsName = "NativeMedia"`，方法 `getCapabilities`、`saveImageToPhotos`、`openAppSettings`。
- `Info.plist` 增加中文 `NSPhotoLibraryAddUsageDescription`；只请求添加权限，不添加 `NSPhotoLibraryUsageDescription`。
- iOS 14+ 调用 `PHPhotoLibrary.requestAuthorization(for: .addOnly)`；已拒绝/受限时不再弹窗，直接 `PERMISSION_DENIED`；`.authorized`/`.limited` 可继续保存。
- `PHPhotoLibrary.shared().performChanges` 中通过 `PHAssetChangeRequest.creationRequestForAsset(from: image)` 保存，完成回调回主线程 resolve/reject。系统返回错误只映射为 `SAVE_FAILED`。
- `openAppSettings` 使用 `UIApplication.openSettingsURLString`。

### Android

- `@CapacitorPlugin(name = "NativeMedia")`，`MainActivity` 注册；所有 I/O 放后台 executor，回调切回主线程。
- `minSdk 24 / targetSdk 36`：
  - API 29+：`ContentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI)`，列包含 `DISPLAY_NAME`、`MIME_TYPE=image/png`、`RELATIVE_PATH=Environment.DIRECTORY_PICTURES + "/EasySpeak"`、`IS_PENDING=1`；流式写入 PNG 字节后置 `IS_PENDING=0`；异常时删除刚插入的 URI。全程不申请存储权限。
  - API 24–28：仅在该区间运行时检查/申请 `WRITE_EXTERNAL_STORAGE`（manifest 中 `maxSdkVersion="28"`）；写入公共 `Pictures/EasySpeak` 临时文件并原子改名，成功后再用 `MediaScannerConnection.scanFile` 让相册可见；失败清理临时文件。
- 不声明 `READ_EXTERNAL_STORAGE` 或 `READ_MEDIA_IMAGES`。
- `openAppSettings` 使用 `Settings.ACTION_APPLICATION_DETAILS_SETTINGS`。

## 8. Web/PWA and old-shell fallback

`nativeMedia.ts` 的保存编排：

1. 原生平台且能力可用 → Base64 → `saveImageToPhotos`。
2. 原生平台但旧壳不支持 / Web 平台：
   - 构造 `File([blob], filename, { type: 'image/png' })`。
   - 若 `navigator.share && navigator.canShare({ files: [file] })`，在用户点击的调用栈中优先使用已预热 Blob 调用 `navigator.share({ files: [file], title: 'EasySpeak 今日复盘卡' })`；成功返回 `shared`，`AbortError` 返回 `cancelled`。
   - 不支持或非取消异常 → 创建 Object URL 与临时 `<a download={filename}>` 并点击，稍后 revoke；返回 `downloaded`。
3. 分享/下载均不向服务端发送任何数据；Service Worker 不缓存生成文件。

安全：卡片以 Canvas 绘制，任何字符串都不会被当作 HTML 解析；仍移除控制字符/双向控制符并在服务端限制长度。日志与错误上报不得携带 `headline`、`you_said`、`note` 等复盘文本。

## 9. Performance and reliability

- 资源：字体共约 270KB、图标单张，按需首次打开时加载一次；不随每次对话/每条消息预加载。
- 布局：输入条数和字符受服务端限制；换行最多尝试 4 档字号，线性复杂度，1080×1350 画布绘制在毫秒级范围；用 rAF 延后到弹窗打开后执行。
- 导出：预览 Canvas 画完后复用同一 Canvas `toBlob`，结果按弹窗实例缓存；重复点击共享同一个 in-flight Promise。Blob URL 只存在于当前弹窗生命周期。
- 稳定性：字体加载 3 秒降级；PNG 文档损坏/过长/内存不足均落可恢复错误，不改变会话、复盘记录和额度。

## 10. Rollout and rollback

- 前端可停止展示入口或切回直接显示复盘文字，不影响已有原文历史、复盘 API 和额度。
- 原生插件与 manifest/Info.plist 均属增量；旧壳永远走 Web 兜底。若新壳保存出现严重问题，前端可按能力版本强制走分享/下载。
- 本任务不改数据库结构；卡片视觉/文案可独立发版，不改复盘 payload 版本。
