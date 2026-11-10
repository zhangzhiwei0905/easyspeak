# 管理后台导航重构发布 — 0.10.0 — 20261110-165218

Date: 2026-11-10 16:52:18 Asia/Shanghai

## 发布范围

- 用户已明确授权本次部署、提交和任务归档。
- 功能提交：`50160a8`（`feat(admin): consolidate navigation sections`）。
- 发布准备提交：`54bba71`（`chore(release): prepare v0.10.0`）。
- 部署前公网版本为 `0.9.0`；部署后公网与服务器本地版本均为 `0.10.0`。
- API 容器实际激活时刻为 **2026-11-10 16:52:18 Asia/Shanghai**，对应
  `StartedAt=2026-11-10T08:52:18.866404258Z`。
- 管理后台一级导航收敛为「内容管理」「用户管理」「系统设置」。
  内容管理包含「内容工作台」「封面素材」；用户管理包含「用户记录」
  「用户异常」「兑换码」；系统设置继续展示对话设置、AI 设置和完整更新日志。
- 切换一级或内容二级导航会退出日期编辑，避免旧编辑状态残留。

本次没有数据库结构变更、课程内容写操作、供应商选择变更、密钥轮换或付费
语音调用。

## 发布产物

- 最终 Web 发布：`20261110-165218`。
- 线上 Web：
  `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-165218`。
- Web 上传包：
  `/home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-web-20261110-165218`；
  本地副本为
  `/private/tmp/easyspeak-upload-web-admin-navigation-20261110-165218`。
- Web 状态：
  `/home/zhangzhiwei/apps/easyspeak/releases/web-deployment-20261110-165218.json`。
- Web 回滚树：
  `/home/zhangzhiwei/apps/easyspeak/releases/web-rollback-20261110-165218`。
- Web 清单包含 92 个文件，保留上一代缺失资源 3 个。
- Web 归档 SHA-256：
  `c25ddc4b56d900a506dfbfaa7b85c48e1070b26068c98be17df57631b656a9a7`。
- 公网、发布目录与本地构建 `index.html` SHA-256 一致：
  `ddc8e7e716a98a2c1093d34dcf5066360baaf33c4163ea908f5a3dd8b700e1bf`。
- 主脚本：`/assets/index-D-DfqwDA.js`；主样式：
  `/assets/index-h8nK8nLZ.css`。
- 新 API 镜像：
  `sha256:339c6834fdb01111bff076524cb7cb2212a678e13bad147e1f882da9fb3fc4bd`。

## 备份与回滚

- 发布前受保护备份：
  `/home/zhangzhiwei/apps/easyspeak/backups/admin-navigation-0.10.0-20261110-164208`，
  包含上一版环境、PostgreSQL 逻辑备份、上一版镜像 ID、Web 目录和容器状态。
- 上一版 API 镜像：
  `sha256:cbdfc26742057b5821091519ae9aa96ffc49b0924969ab69e7833eaf197246a4`，
  已标记为
  `easyspeak-api:rollback-20261110-164208`。
- 发布前 Web 目录记录为
  `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-152218`。
- 完整发布流程会原地覆盖当前 Web 符号链接目标，所以本次静态回滚树保存的是
  完整发布候选，不是精确的 `0.9.0` 前端。精确恢复 `0.9.0` 前端应从提交
  `0f44cbd` 重新构建并通过 `release_web.py` 发布。
- 数据库备份仅用于灾难恢复。本次没有 schema 变更，常规应用回滚不得用旧备份
  覆盖发布后的新用户写入。

API 回滚步骤：先排空活动 AI 对话，恢复备份中的 `backend.env.previous`，将
`easyspeak-api:rollback-20261110-164208` 标记回 `easyspeak-api:latest`，再从
`~/apps/easyspeak/deploy` 以 `--no-build` 强制重建 API，最后验证 `/health`。

仅当 `20261110-165218` 仍是当前静态发布时，可执行：

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-web-20261110-165218/release_web.py rollback --release 20261110-165218 --folder /home/zhangzhiwei/apps/easyspeak/releases/easyspeak-upload-web-20261110-165218 --root /home/zhangzhiwei/apps/easyspeak'
```

## 发布过程

- 发布前确认活动对话租约为 `0|0`，未强制结束真实用户会话。
- 远端 `.env` 仅将 `APP_VERSION` 从 `0.9.0` 更新为 `0.10.0`，文件权限保持
  `600`，其他配置未改写。
- `./deploy.sh --backend` 完成 API 重建，但内置 3 秒探测先报告未就绪。
  随后检查容器状态、启动日志和服务器本地健康接口，API 已正常启动并返回
  `0.10.0`；这是 Uvicorn 启动延迟，没有执行回滚。
- 使用真实容器 `StartedAt` 校正更新日志和测试后，重新构建 Web，并通过
  `release_web.py` 的 `pack → prepare → activate` 完成最终原子发布。

## 验证

- 完整后端回归：**339 passed**。
- 完整 Playwright 回归：**388 passed**。
- 校正激活时间后的管理后台与更新日志回归：**35 passed**。
- 同一组 35 项测试直接针对公网 HTTPS 真实部署包运行：**35 passed**，
  覆盖 360、390、768、1440px，浏览器页面错误为 `0`。
- 发布辅助脚本测试：**5 passed**。
- Web lint 与生产构建通过；仅保留既有的大 chunk advisory。
- 公网与服务端 `/api/v1/health` 均返回
  `{"status":"ok","version":"0.10.0"}`。
- 公网 `index.html`、发布目录和本地构建哈希一致；Web 状态为 `live`。
- 公网管理后台验收使用隔离模拟 API，生产写操作 `0`，付费调用 `0`。
- `git diff --check` 通过。
