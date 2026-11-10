# 管理后台导航重构发布

## Goal

发布管理后台三入口导航重构，完成版本提升、构建、线上部署、验证、提交和任务归档。

## Requirements

- 将应用版本从线上 `0.9.0` 提升到 `0.10.0`，并在用户可见更新日志中记录本次管理后台导航变更。
- 发布前保留受保护的后端环境、PostgreSQL 逻辑备份、当前 API 镜像标签、容器状态和当前 Web 目录。
- 发布前确认无活动 AI 对话，并完成前后端相关回归、Web lint 和生产构建。
- 使用仓库既有完整发布流程更新 API 与 Web，确认线上健康接口返回 `0.10.0`。
- Web 最终通过版本化静态发布流程落盘，保留上一版页面、哈希资源和可验证回滚目录。
- 在公网公开站点验证管理后台三个一级入口与二级导航，确认普通设置版本号、管理员更新日志和线上健康版本一致。
- 记录真实激活时刻、产物和回滚信息到 `docs/deployments/`，提交发布变更并归档 Trellis 任务。

## Constraints

- 本次没有数据库结构变更、外部付费调用或课程内容写操作。
- 不修改生产环境中的 AI 服务选择、模型、密钥或其他非版本配置。
- API 激活后以容器 `StartedAt` 的上海时间校正更新日志和部署记录，不预估或回填虚假的时间。
- 不 push，不 amend。

## Acceptance Criteria

- [ ] 线上 `GET /api/v1/health` 返回 `{"status":"ok","version":"0.10.0"}`。
- [ ] 公网设置页显示 `v0.10.0`，管理员系统设置中的最新日志包含本次管理后台导航说明。
- [ ] 公网管理后台只显示「内容管理」「用户管理」「系统设置」三个一级入口，二级入口可正常切换。
- [ ] 390px 和 1440px 公网验收无页面级横向溢出或控制台页面错误。
- [ ] 发布记录包含部署前版本、部署后版本、真实激活时间、当前/上一版产物和回滚步骤。
- [ ] 工作提交、发布记录、Trellis 归档和工作日志均完成，工作区保持干净。

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.
