# State/migration implementation checklist

## Gate

2026-11-11 完整规划已获本地实施与验证批准，本子任务作为第一交付启动。未勾选项尚未执行；允许可销毁本地数据库测试，禁止生产、Git 提交、付费调用或部署。后续依赖：活动接入 → 复习体验；同一工作树串行写入。

## Ordered work

- [x] 读取父 PRD/design/research、backend publication/achievements 与相关 schema/date 代码；更新真实 manifests。
- [x] 给父阶梯和日期规则写纯函数表驱动测试，固定上海日期而非依赖运行时当地日期。
- [x] 定义唯一状态、回执、评测上下文与不可变载荷冲突合同；记录需要的最小附加表和原因。
- [x] 新增幂等 schema helper，分别验证 SQLite/PostgreSQL 初始化，不篡改旧来源数据。
- [x] 实现无 commit 的共享服务，复用用户锁顺序；各种来源不得实现独立 reducer。
- [x] 测试丢响应/重放/首写并发、双方错误优先、陈旧正结果和跨午夜订正。
- [x] 实现明确 dry-run/apply 的版本化回填和核对；不在应用启动时无提示回填历史。
- [x] 用可销毁数据覆盖父迁移矩阵所有行，核对有效 distinct 老掌握不丢失。
- [x] 在隔离 PostgreSQL 上运行真实事务/双连接并发/失败回滚测试，记录实际版本和命令。
- [x] 修复独立评审 P1 freeze 屏障：用户锁后持有新鲜共享 policy 锁至事务结束；freeze 独占锁排空已准入写入，验证全部 helper、commit/rollback、陈旧 Session 与首次 freeze 并发；SQLite 使用写保留锁。
- [x] 更新可执行合同 spec 与服务使用例；独立复审 PASS 后，将确切接口/限制交接给活动接入任务。

## Validation

现有命令：

```bash
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v
```

新增测试为 `backend/tests/test_memory_state.py`：P1 修复后本机核心 68 项（34 通过，34 个 PostgreSQL opt-in 跳过）；隔离 PostgreSQL 16.15 执行 34 项（33 通过，1 个 SQLite-only 缺失外键历史污染 fixture 跳过）。完整后端回归最终 414 项（380 通过、34 个 PG opt-in 跳过）；两个先前完整运行各遇到不同的既有 SQLite 并发 fixture 错误，失败日志保留、未修改无关测试，详见 verification。Web lint / TypeScript 检查通过。迁移 CLI dry-run/apply/restart 样例已验证，无自动激活。真实 publication helper 使用显式上海时间验证 09:00 门限。

完整命令、日志、依赖安装安全失败及获批 Docker 替代测试环境、版本、清理证据见 `verification.md`。英文接口合同见 `.trellis/spec/backend/memory.md`，后续适配交接见 `handoff.md`。首次独立评审 BLOCK P1 已修复并补足真实 PG 证据；2026-11-11 独立复审 PASS（`/tmp/easyspeak-memory-state-review.a08ffde5.md`），明确允许进入活动接入。复审仅源码与既有日志检查，未独立重跑测试，既有完整套件 SQLite 并发不稳定性仍披露，不声称其已修复。核心交付检查完成；Trellis task 状态保留 in_progress 待未来获批归档，不表示仍有核心阻断，亦无提交/生产/激活授权。

## Handoff and stop conditions

交接唯一字段/接口、结果枚举、上下文与回执规范、迁移报告样例、锁顺序和验证日志。若合法历史掌握丢失、已有状态被回填覆盖、并发结果依顺序不同、缺 PostgreSQL 证明或回滚会丢数据，停止，不启动后续子任务。生产迁移、提交、部署须另行授权。
