# 答题音效静音尾部修复发布 — 0.11.1 — 20261110-194159

Date: 2026-11-10 19:41:59 Asia/Shanghai（版本化 Web 发布标识）

## 范围与授权

- 用户批准部署、三组有序工作提交及本任务 Trellis 归档/日志；不执行 Git push，不归档另一项 Qwen 工作。
- 修复提交：`e6ff0c2`（`fix(audio): trim correct feedback tail for immediate narration`）。
- 发布准备：`fd66961`（`chore(release): prepare v0.11.1 answer audio fix`）。
- 新音效 `/audio/correct-20261110.mp3` 保留原音色与 20 ms 自然淡出；解码长度 1320 → 980 ms，末段最长静音 398 → 67.5 ms（-40 dB）。答错音效不变。
- 音效结束后立即衔接已准备的目标读音，仍由真实 `ended` 驱动，没有新增固定等待、提前截断或重叠播放；继续排队、退出取消及错误恢复行为不变。
- 新 URL 加入 PWA 预缓存，旧 correct/error 资源保留。APP_VERSION 与更新日志同步升为 PATCH `0.11.1`，历史日志日期不变。
- 复用已有 `deploy/release_ultimate.py`，不引入新生产工具。固定两文件补丁中的 `app/utils/achievements.py` 已先与线上比较完全一致，运行时审计实际只有 `app/config.py` 的版本号改变。无后端业务、依赖、schema、全局认证或原生壳变更。

## Live evidence

| 项目 | 结果 |
| --- | --- |
| 发布前公网 health | `{"status":"ok","version":"0.11.0"}` |
| 发布后本机及公网 health | `{"status":"ok","version":"0.11.1"}` |
| 更新日志时间来源 | Web 标识 `20261110-194159`，上海时间 `2026-11-10 19:41:59` |
| API 实际 StartedAt | `2026-11-10T11:52:57.724888154Z`，上海时间 `2026-11-10 19:52:57` |
| Web live 状态写入 | `2026-11-10T19:53:02.750782+08:00` |
| 准入 | 已有脚本强制 admission/transport `0|0` 后才重启 API |
| 状态 | `phase=live`；容器 running；启动日志 ERROR/Traceback 行数 0 |
| 环境保留 | 非 APP_VERSION 内容一致，`.env` 权限 600 |

版本化 Web 标识与真实 API 激活时刻分别保留，不把准备时间伪称为 API 启动时刻。

## 产物、备份与保留

- 根目录 `/home/zhangzhiwei/apps/easyspeak`。
- 当前后端 `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261110-194159`；当前 Web `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-194159`。
- 上一版后端 `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261110-185416`；上一版 Web `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-185416`。
- 上传目录 `/home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-sfx-20261110-194159`。
- 状态 `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261110-194159/state.json`。
- 新镜像 `easyspeak-api:achievements-20261110-194159`，ID `sha256:7ef8203ba50ff7dd219dcbb579614e551a16911a5c4121cff6b90b358df3afff`。
- 回滚镜像 `easyspeak-api:rollback-20261110-194159`，上一镜像 ID `sha256:f6c249c78934921eb37ea80a92817716c56ffba1de0849681834eed2c6e08c17`。
- 数据库备份 `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261110-194159/database.dump`，227240 字节、权限 600，`pg_restore --list` 通过；SHA-256 `09aebd070040252ccd9745aa5f9e8e4d7d2aa8198e801d9344246a9ba278c07d`。
- Web 归档 SHA-256 `e27fe1852694e3efc685542f9f7dea689e5740639ac848799b67e981a10ec774`。
- index SHA-256 `dbb29c739ed516a572386ed01c91c2a5f3fd1fdac6f61e2178f24b39aa99b281`；主脚本 `/assets/index-CaDfsEJO.js`。
- 新音效 21477 字节，SHA-256 `b2fd67b21cf7e6cf6c98a9fb5ad44e16c3a74f68c4095f865d50e00ddaeafcb9`。
- 94 个静态清单资源；91 个 SW 预缓存项。保留并逐一核验前版 15 个哈希资源和全部三个旧音效；运行时后端比较按复制器既有排除规则忽略 tests/缓存/虚拟环境。

## 验证

- 完整 Web：**401 passed (8.6 min)**；完整后端：**344 passed (47.412 s)**；发布工具：**24 passed**。
- Web lint、TypeScript/Vite/PWA build、`git diff --check` 通过；仅现有 >500 kB chunk advisory。
- 容器在 `--network none` / `DATABASE_URL=sqlite://` 隔离冒烟：18 项成就、最终同事件授予、重复幂等均通过，未接触生产数据库。
- 公网 **94 个资源**逐一 HTTP 200/SHA 匹配；公开与本机 health 均 `0.11.1`。SW 保持 API NetworkOnly 和 no-cache，无效语音令牌返回 401。
- 真实发布 bundle 上的音频、学习质量、日志三组专项：**31 passed (56.4 s)**。业务 API 与 TTS 使用隔离 mock，真实 MP3 从公网加载和解码；无付费 TTS 或生产业务写入。
- 公网解码确认：原正确 1.32 s/静音 398 ms，新正确 0.98 s/静音 67.5 ms，错误 0.34065 s/静音 24.81 ms。
- 四种组合的目标 `playing` 相对音效 `ended` 间隔：正确单词 0.6 ms、正确短语 0.6 ms、错误单词 1.3 ms、错误短语 0.3 ms；均预备完成、无重叠、目标正确，排队继续在读音结束后只执行一次。
- 390/1440 设置页只显示当前 v0.11.1；管理员系统设置完整显示最新与历史日志；页面异常 0。人工复核移动设置截图，版本和布局正常。
- 浏览器事件/确定性 WAV 仅验证应用本地衔接，不等于真实扬声器、网络 TTS 或 iOS/Android/PWA 自动播放保证。新代码需客户端完成刷新/更新后生效，旧音效 URL 不破坏旧客户端。
- 本地证据 `/tmp/easyspeak-sfx-release-20261110-194159/`：manifest、隔离冒烟/激活日志、`preservation-evidence.json`、`live-evidence.json`、`artifact-evidence.json`、`verification.json`、`public-audio-tests.log` 和截图；完整测试 `/tmp/easyspeak-sfx-release-{browser,backend,helpers,lint,build}.log`。

## 回滚

仅当该版本仍是当前后端及 Web 时，排空活跃 AI 对话后执行：

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-sfx-20261110-194159/release_ultimate.py rollback --release 20261110-194159 --folder /home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-sfx-20261110-194159 --root /home/zhangzhiwei/apps/easyspeak'
```

脚本拒绝过期发布或活跃会话，恢复上一后端/镜像及兼容 Web 入口，保留新旧资源。回滚后验证 health、设置页版本及日志；不得用备份覆盖发布后的正常用户数据。无 schema 迁移，本次未触发回滚。

## Trellis

第三组工作提交包含本记录与任务/音频说明的上线证据；随后仅归档 `11-10-answer-sfx-tail-trim`，日志引用三组工作提交。归档和 journal 提交在所有工作提交之后，不执行 Git push，不触碰 Qwen 任务。
