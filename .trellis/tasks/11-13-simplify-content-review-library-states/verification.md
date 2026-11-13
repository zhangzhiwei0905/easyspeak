# 内容审核与内容库简化验收记录

## 验收结果

- AC1：通过。审核页默认请求 `status=active`，同时展示未审批与已审批未发布记录；已审批记录保留计划开放时间，精确状态筛选正常。
- AC2：通过。内容库不再展示或请求审批状态，旧 URL 状态参数失效；搜索、大主题、分页、编辑返回状态及单日编辑器发布信息保持正常。
- AC3：通过。`active` 仅查询 `pending` 和 `approved`，非法状态返回 422；既有精确筛选与发布行为回归通过。
- AC4：通过。自动化检查、390px/1440px 横向溢出断言及截图人工检查均通过。

## 自动化检查

- `cd backend && .venv/bin/python -m unittest tests.test_publication_quality`：37 项通过。
- 后端包级全量发现（`discover -s tests -t .`）：运行 485 项，34 项按需 PostgreSQL 测试跳过，其余通过，耗时 54.152 秒。
- `cd web && npm test -- tests/admin-workspace.spec.ts tests/publishing-ui.spec.ts`：24 项通过。
- `cd web && npm run lint`：通过。
- `cd web && npm run build`：TypeScript、Vite 与 PWA 构建通过；仅保留现有大包体积提示。
- `git diff --check`：通过。

后端初次使用缺少 `-t .` 的发现路径时出现一个模块导入错误，并在旧 SQLite 并发 fixture 中异常退出；改为项目包级导入后全量通过。未修改产品或测试运行环境来掩盖该历史问题。

## 视觉检查

- 已查看内容审核和内容库的 390px、1440px 实截图。
- “待处理”同时呈现两条不同审核状态，内容库不再重复展示状态列。
- 搜索、大主题、分页和管理入口布局正常，无文字重叠或横向溢出。

## 范围与安全

- 仅使用本地 mock 和测试数据库，没有修改线上内容、审批状态或发布时间。
- 未执行真实内容或封面生成，未产生付费调用。
- 未部署、未提交、未归档。
