# 每日主题封面自动生成验收记录

## Code Review

- 独立检查指出并已修复两个边界问题：驳回草稿可能在生成前未拦截、终态任务清理窗口可能吞掉重试。
- 修复后复审无剩余阻断问题。驳回草稿在调度、端点和提供方调用前均受 guard，前端不显示重试。
- 注册表只合并 running 任务，旧 worker 使用身份感知清理，不能移除新重试。

## Automated Verification

- 后端相关模块：121 tests passed。
- 修复后图片与发布模块：68 tests passed。
- 最终全量后端：484 tests passed，34 skipped（54.433s）。
- 前端：`npm run lint` 通过，`npm run build` 通过。
- 相关 Playwright：24 tests passed；最终 `publishing-ui.spec.ts` 9 tests passed。
- `git diff --check` 通过。

全量后端首次重复运行曾出现一次进程级 139，未产生断言失败；随后详细模式全量 481 tests passed，修复后的最终全量 484 tests passed。

## Visual Verification

- 实际检查审核弹窗 390px 与 1440px 截图。
- 主题封面、课程/封面独立时间、状态和模型显示正常；无横向溢出。
- 驳回状态只展示失败信息，不提供重试。

## Cost And Data Safety

- 所有自动化测试 mock 图片提供方，未发生真实付费生图。
- 未批量处理历史草稿或已发布内容，未回填历史数据。
- 本次部署前仍只需选择一条新草稿进行真实生图人工验收。

## Production Deployment

- 已于 2026-11-13 15:35:27（Asia/Shanghai）上线 `0.16.0`，公网与服务器健康检查一致。
- 使用九文件窄范围发布包，保留环境、旧镜像和版本化 Web 回滚；PostgreSQL 备份可读且权限为 `0600`。
- 候选镜像断网 SQLite 冒烟、86 项发布工具测试、12 项更新日志测试、9 项线上审核页回归及 97 项公网资源哈希全部通过。
- 新增可空列幂等迁移成功；原有 6 条待审核草稿保持原状，历史封面任务与回填均为 0。
- 仅用一条 2026-12-01 新草稿完成真实验收：课程生成 124,963ms，封面生成 40,720ms；课程与封面时间、模型、状态独立，WebP 封面可读取且已人工检查。
- 验收草稿已驳回，未发布、未创建正式课程，未自动重试或批量回补。完整证据与回滚命令见 `docs/deployments/2026-11-13-daily-theme-cover-automation.md`。
