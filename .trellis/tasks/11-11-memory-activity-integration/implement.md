# Activity integration checklist

## Gate and dependency

完整规划已获本地实施批准。2026-11-11 核心 state/migration 独立复审 PASS，冻结 P1 已清除，现启动本子任务（in_progress）；必须遵循其状态/回执/事务冻结合同。无 Git 提交、生产或发布授权。

## Ordered work

- [x] 列出三个入口、历史写入、全部旧调度调用、草稿字段与相应公开权限测试。
- [x] 与 state 服务冻结版本化 payload/context/response，定义真实必要题集合与 first-response 证据。
- [x] 新增后端/shared TS 类型和兼容响应；前端先保存 stable activity ID 与 envelope 再发送。
- [x] 学习阶段首错、重试、拼写/二选一自评接入；保留 progress/report 分别确认与旧草稿恢复。
- [x] Quiz 按真实题目服务端判分、同词聚合、引用之前回执并保留逐题分数；错题来源切到统一待巩固队列。
- [x] Review 改为全部必要首答通过，不再让 accuracy→mastery 控制日期；固定 1..3 题实际集合。
- [x] 处理第一失败提前保存、未完成正题、退出/刷新/离线 pending、午夜旧订正及较新状态冲突。
- [x] 每次请求内历史/回执/状态/成就事务一致；最终报告引用已保存结果，不双计或误播完成声。
- [x] v1 正证据保守处理、已知失败接入同一服务；检查不存在旧公式旁路和静默丢草稿。
- [x] 明确升级 `.trellis/spec/backend/publication.md` 的 Quiz 隔离合同，替换原测试并保留可见性/用户隔离负例；扩查新 memory 引用保护。
- [x] 后端、浏览器跨活动/持久化/音频回归通过；2026-11-11 独立恢复复审 PASS (`/tmp/easyspeak-memory-activity-review.1073b0c2.md`)，已可交接 experience。399 后端通过/34 PG 跳过、201 浏览器通过；间歇 SIGBUS 历史保留，不宣称根因修复。

## Validation

```bash
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v
npm --prefix web run lint
npm --prefix web run build
npm --prefix web run test
```

未来新用例纳入现有发现目录；测试不读生产、不调用 AI/TTS 付费服务，Mock 所有业务 API/provider。冻结真正的上海/publication 时钟。生成截图移出业务提交，原截图不得不加区分全量覆盖。

## Handoff

交接最终 schema/context/回执、旧草稿兼容说明、保存状态图、跨来源检查日志和 intentional spec/test changes。任一入口仍独立排期、旧订正能升级、重复历史、保存前播放胜利声或真实学习日被 Quiz 膨胀时不得交付。


## Candidate checkpoint (2026-11-11)

Implementation and intentional spec/test upgrade are present; see `handoff.md` and
`verification.md` for exact schema/URLs/transactions, intermediate failures and
validation evidence. This candidate checkpoint predates the accepted recovery recheck below. Final combined validation/independent acceptance passed on 2026-11-11. Task stays in_progress pending future authorized archival; policy stays disabled.


### Recovery review follow-up
- [x] F1 authoritative Learn owner-scoped storage and A→B actual-page recovery tests.
- [x] F2 immutable Quiz first-response/history reconciliation, dual-store fault/reload and malformed prior final recovery tests.
- [x] F3 local/checkpoint/final exit copy.
- [x] Actual three-adapter/midnight and v2 Learn/Review recovery coverage.
- [x] Shared scope helper safe in Node discovery; browser201pass/lint/build.
- [x] Final full-backend execution gate: parent inspected native crash (`libsqlite3.dylib sqlite3WalkExprNN`, SIGBUS), confirmed no overlapping unittest process, then ran one same-venv diagnostic full suite with faulthandler and unique disposable SQLite. Exit 0; 433 collected, 399 passed/34 opt-in PG skipped (48.879s), `/tmp/easyspeak-parent-recovery-backend-diagnostic.log`. No source/dependency/runtime change. Original worker Bus error exit138 retained; intermittent fixture/runtime stability is NOT claimed fixed.
- [x] Independent recovery recheck/combined acceptance PASS (source + supplied actual logs, no reviewer reruns): F1/F2/F3 fixed, no new findings; `/tmp/easyspeak-memory-activity-review.1073b0c2.md`. Does not authorize activation, commits, production or archival.
