# 终极成就「满载星光」发布 — 0.11.0 — 20261110-185416

Date: 2026-11-10 18:54:16 Asia/Shanghai（版本化 Web 发布标识）

## 发布范围

- 用户授权本任务的功能提交、生产部署、发布记录和 Trellis 归档；不执行 Git push。
- 功能提交：`fc84f94`（`feat(achievements): unlock ultimate badge after all standard awards`）。
- 发布准备提交：`d9fed66`（`chore(release): prepare v0.11.0 ultimate achievement release`）。
- 新增第十八枚成就 `ultimate_all` / 满载星光；其余十七项成就 ID 和门槛不变。
- 按同一用户已经永久获得的十七种普通成就判定，不以当前指标、数据库总行数或其他用户记录代替。
- 获得最后一项普通成就时，终极成就在同一事务、同一时间戳授予，并进入既有完成反馈；历史集齐者在下次读取成就或活动开始时静默补发，不伪造历史获得时间。
- 发布已批准的星光奖杯 SVG，成就墙新增专区，个人页优先展示已获得的终极徽章，复用现有详情、仪式和汇总。
- 后端补丁仅 `app/config.py`、`app/utils/achievements.py`；从线上后端复制后应用补丁，未覆盖其他业务模块。
- 不修改数据库结构、依赖、全局模型认证、原生壳或另一活动任务 `11-09-qwen-realtime-provider-switch`。

## Live evidence

| 项目 | 结果 |
| --- | --- |
| 发布前公网与本机 health | `{"status":"ok","version":"0.10.1"}` |
| 发布后公网与本机 health | `{"status":"ok","version":"0.11.0"}` |
| 更新日志时间来源 | Web 发布标识 `20261110-185416`，上海时间 `2026-11-10 18:54:16` |
| API 实际 StartedAt | `2026-11-10T11:06:24.941011347Z`，上海时间 `2026-11-10 19:06:24` |
| Web live 状态写入 | `2026-11-10T19:06:28+08:00` |
| 重启准入检查 | 活跃 admission / transport 计数为 `0|0` 才允许切换 |
| 发布后状态 | `phase=live` |
| 环境权限 | `.env` 为 `600`，除 APP_VERSION 外其余内容保持一致 |

更新日志时间沿用版本化 Web 标识，而非把准备时间伪称为 API 启动时间。两者分别保留到秒；历史 `0.10.1` 更新日志日期未改动。

## 产物、备份与保留

- 服务器根目录：`/home/zhangzhiwei/apps/easyspeak`。
- 当前 Web：`/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-185416`。
- 当前后端：`/home/zhangzhiwei/apps/easyspeak/releases/backend-20261110-185416`。
- 上一版 Web：`/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-173727`。
- 上一版后端：`/home/zhangzhiwei/apps/easyspeak/releases/backend-20261110-093647`。
- 上传包与脚本：`/home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-ultimate-20261110-185416`。
- 发布状态：`/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261110-185416/state.json`。
- 新镜像：`easyspeak-api:achievements-20261110-185416`，镜像 ID `sha256:f6c249c78934921eb37ea80a92817716c56ffba1de0849681834eed2c6e08c17`。
- 回滚镜像：`easyspeak-api:rollback-20261110-185416`，旧镜像 ID `sha256:339c6834fdb01111bff076524cb7cb2212a678e13bad147e1f882da9fb3fc4bd`。
- PostgreSQL 备份：`/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261110-185416/database.dump`；225713 字节，权限 `600`，`pg_restore --list` 可读取。
- 备份 SHA-256：`6453982d54de4cd2afaa32280bc4282f55b509ed9806b8630eb0eded28cc672b`。
- Web 归档 SHA-256：`4e2f20644447ce6f0fd56c57a0c7092ae029938121a40a34a809fa42b2df1ec2`。
- Web `index.html` SHA-256：`22ffc435bf92692c942bff007bbed3640ad548e89e27e0ae205f8c77ce000562`。
- 主脚本：`/assets/index-BE_sf-EO.js`；主样式：`/assets/index-CykvSWSE.css`。
- 终极 SVG SHA-256：`f2efe6d3bae46c1efdb956cd1a938277d686e1614c9fd6bd2f2d8c9548f03b47`，与批准稿及公网响应完全一致。
- 清单包含 93 个静态文件；上一版的 12 个哈希资源均保留并逐个比较一致，旧页面仍可加载其资源。
- 后端运行时文件审计仅发现上述两个补丁文件变化，Dockerfile/requirements 哈希保持一致；复制流程按既有约定排除 tests、虚拟环境和缓存。最初把被排除的 tests 也纳入比较导致审计断言失败，按真实复制范围修正后通过，无线上代码修复或额外切换。

## 验证

- 完整后端：**344 passed**（48.009 秒）。
- 完整前端：**395 passed**（8.6 分钟）；包含新增当前版本及历史版本日志检查。此前开发阶段唯一的过期 7→8 图标数断言已经修正，本次完整重跑全部通过。
- 发布工具：**24 passed**，包含八项终极发布的补丁范围、环境保留、活跃会话阻断、版本错误恢复和过期回滚拒绝检查。
- Web lint、TypeScript/Vite/PWA build、`git diff --check` 通过；构建仅保留大于 500 kB 的 chunk advisory。
- 新镜像在 `--network none` / `DATABASE_URL=sqlite://` 容器中执行隔离冒烟：18 项目录、16/17 锁定、最后一项与终极同事件授予、重复请求不再授予均通过。该步骤未接触生产数据库。
- 公网逐个请求 **93 个资源**，全部 HTTP 200 且 SHA-256 匹配发布清单。
- 公网 health 为 `0.11.0`；无效语音令牌请求返回 `401`；Service Worker 保持 API NetworkOnly 与 `Cache-Control: no-cache`。
- 使用真实已发布 bundle、隔离 mock 用户/API 验证 390px、1440px 设置页和管理员系统设置：普通页仅显示 `v0.11.0`，管理员完整展示版本、日期和更新内容，页面错误为零。
- 针对公网已发布 bundle 的终极成就及更新日志 Playwright：**13 passed**（20.0 秒）；包含六种宽度、双主题、API 解锁标志、两次保存后反馈、全收集个人页和获得日期。
- 人工复核已发布终极详情与移动设置页截图，徽章/文案/版本清晰，布局正常。
- 公网浏览器使用 mock 业务接口，验收未向生产业务接口写入、未发起付费语音调用。未进行真实账号批量补发；符合条件者由既有读取/活动流程按需授予。
- 本地证据：`/tmp/easyspeak-ultimate-release-20261110-185416/`，包含 manifest、构建/冒烟/激活日志、`verification.json`、`preservation-evidence.json`、实际页面截图；专项截图 `/tmp/easyspeak-ultimate-live-screenshots/`。

## 回滚

仅当该版本仍是当前后端与 Web 发布时，排空活跃 AI 对话后执行：

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-ultimate-20261110-185416/release_ultimate.py rollback --release 20261110-185416 --folder /home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-ultimate-20261110-185416 --root /home/zhangzhiwei/apps/easyspeak'
```

脚本拒绝过期发布或活跃会话，恢复旧镜像/后端指针及兼容 Web 入口，并保留新旧资源。回滚后检查 health、页面版本与日志；需要时重新执行对应版本的公网验证。没有 schema 变更，不得恢复数据库备份去覆盖发布后的正常用户写入。本次未实际触发回滚。

## Trellis 收尾

部署证据作为第三组工作提交，随后使用 `task.py archive` 仅归档 `11-10-ultimate-achievement-badge`，再使用 `add_session.py` 记录上述工作提交。归档和日志由 Trellis 自动提交；另一个 Qwen 任务保留不动，不执行 Git push。
