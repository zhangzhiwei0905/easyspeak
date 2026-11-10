# 学习答题反馈与查词优化发布 — 0.10.1 — 20261110-173727

Date: 2026-11-10 17:37:27 Asia/Shanghai

## 发布范围

- 用户明确授权只部署本次学习反馈与查词优化，并完成提交、发布记录和任务归档。
- 功能提交：`8498778`（`fix(web): refine learning feedback and lookup`）。
- 发布准备提交：`f910405`（`chore(release): prepare v0.10.1`）。
- 公网验收脚本修正：`3a09ee1`（`fix(deploy): align live release verification`），仅用于发布后验证，不进入线上 Web 包。
- 部署前公网版本为 `0.10.0`；部署后公网与服务器本地版本均为 `0.10.1`。
- Web 发布标识与更新日志时间统一为 `20261110-173727` / `2026-11-10 17:37:27`。
- 学习答题时，答对/答错音效结束后立即播放目标发音，快速继续不再额外等待一轮音频。
- 对错反馈使用题内布局并自动避开固定操作栏，不再遮挡选项和继续按钮。
- 成就名称保持普通文字；只有图标可打开单枚详情，页面仅保留一个“查看成就”入口，汇总本轮全部成就、图标、解释和动画。
- 桌面学习页支持双击选中单词查询释义；单击保持无操作，触屏设备不触发该查词行为。

本次未部署后端业务代码，未修改数据库结构，未重新构建 API 镜像，未更新原生壳；`design/achievement-redesign/ultimate-20261110/` 和另一活动任务
`11-10-ultimate-achievement-badge` 均未触碰。

## 发布产物

- 线上 Web：
  `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-173727`。
- 上一版 Web：
  `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-165218`。
- Web 上传包：
  `/home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-web-20261110-173727`；
  本地副本为
  `/private/tmp/easyspeak-upload-web-learning-feedback-lookup-20261110-173727`。
- Web 状态：
  `/home/zhangzhiwei/apps/easyspeak/releases/web-deployment-20261110-173727.json`，
  `phase=live`；状态写入时间为 `2026-11-10 17:39:53 Asia/Shanghai`。
- Web 兼容回滚树：
  `/home/zhangzhiwei/apps/easyspeak/releases/web-rollback-20261110-173727`。
- Web 清单包含 92 个文件，保留上一代缺失资源 7 个。
- Web 归档 SHA-256：
  `931f681703d94fc85bc8bf7dc2fcdfc24ecc2d2a592ba8d9f41e77a5f918a700`。
- 公网、发布目录与本地构建 `index.html` SHA-256 一致：
  `143c294b70936e119ccaf6f15b1c8b8fa9f64236722911f98028ab57dcf4fa7b`。
- 主脚本：`/assets/index-D4KpnjB7.js`；主样式：
  `/assets/index-CykvSWSE.css`。

## 运行时与环境

- 发布前活动对话租约为 `0|0`，未强制结束真实用户会话。
- API 使用既有镜像 `sha256:339c6834fdb01111bff076524cb7cb2212a678e13bad147e1f882da9fb3fc4bd`
  强制重建，只加载版本环境变化，没有构建新业务镜像。
- 新 API 容器 ID `916dbdf15207d6d238940cb36374338143b25e5856e86ff5b7e42de0feed0ab9`，
  启动时刻 `2026-11-10T09:39:39.729567039Z`（上海时间 17:39:39）。
- 远端 `backend/.env` 只将 `APP_VERSION` 从 `0.10.0` 更新为 `0.10.1`，
  权限保持 `600`。
- 发布前环境备份：
  `/home/zhangzhiwei/apps/easyspeak/backups/learning-feedback-lookup-0.10.1-20261110-173727/backend.env.previous`。
- PostgreSQL 容器 `ea3dee60e4141398b25bc532f0fb36afe1fb94203f8091f4850df556348d50df`
  保持运行，发布过程没有数据库迁移或业务数据写入。

## 验证

- Web lint 通过；生产 Web/PWA 构建通过，仅保留既有的大 chunk advisory。
- 更新日志 Playwright 回归：**7 passed**。
- 静态发布辅助脚本单测：**5 passed**。
- 本次功能在实现阶段完成的四组 Playwright 最终回归：**88 passed**。
- `node --check deploy/verify_mobile_learning_release.mjs` 通过。
- 公网发布包验收逐个校验 **92** 个静态资源，全部 HTTP 200 且 SHA-256 与清单一致。
- 公网验收覆盖 390px 与 1440px：普通用户只显示 `v0.10.1`，管理员系统设置显示完整
  `0.10.1` 更新日志，移动端双击不触发桌面查词，桌面端双击可打开并关闭词典。
- 公网浏览器页面错误为 `0`，生产写操作 `0`，付费语音调用 `0`。
- Service Worker 保持 `NetworkOnly` API 策略与 `Cache-Control: no-cache`；
  无效语音鉴权仍返回 `401`。
- 公网与服务端 `/api/v1/health` 均返回
  `{"status":"ok","version":"0.10.1"}`。
- 公网验收证据位于
  `/private/tmp/easyspeak-upload-web-learning-feedback-lookup-20261110-173727/verification.json`
  及同目录截图中。

## 回滚

仅当 `20261110-173727` 仍是当前静态发布时，可执行：

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-web-20261110-173727/release_web.py rollback --release 20261110-173727 --folder /home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-web-20261110-173727 --root /home/zhangzhiwei/apps/easyspeak'
```

回滚恢复上一版入口与 Service Worker，同时保留新旧哈希资源。若还需回滚版本环境，
应先排空活动 AI 对话，再从上述环境备份恢复 `backend/.env`，以
`docker compose up -d --no-deps --no-build --force-recreate api` 重建 API，
最后检查 `/health`。本次没有 schema 变更，不得用数据库备份覆盖发布后的用户写入。

## 归档

- 本次功能原任务 `11-10-learning-feedback-lookup-polish` 已归档，归档提交为
  `13a6ad8`（`chore(task): archive 11-10-learning-feedback-lookup-polish`）。
- 另一活动任务 `11-10-ultimate-achievement-badge` 保持 `in_progress`，
  其 PRD 修改和 `design` 产物不属于本次发布，未暂存、未提交、未部署。
