# 口语翻译分类题库重构 - 实施计划

## 1. 实施原则

- 任务为 inline 模式，主代理直接编辑和验证。
- 不触碰当前工作区已有的学习记忆、Android/iOS 或无关样式改动。
- 先完成 schema/API/抽样和测试，再接学习者 UI，最后接管理 UI。
- 每个阶段先跑聚焦测试，再做全量回归和发布检查。
- 任何 AI 生成题目只能进入 pending，不得自动发布。

## 2. 阶段清单

### Phase A. 分类常量和 schema

- [x] 新增共享分类常量模块，复用现有 10 个 quiz/daily 分类。
- [x] 更新 `backend/app/models/speaking.py`：
  - prompt 生命周期、来源、难度、标签、语域、版本和审核字段。
  - 新增 `SpeakingGenerationJob`。
- [x] 重写 `backend/app/utils/speaking_seed.py`：
  - 移除酒店内容 seed。
  - 幂等插入 10 个分类。
  - 逻辑退役旧酒店场景。
  - 为现有数据库补列和索引。
  - 启动恢复 interrupted speaking generation jobs。
- [x] 确认 `backend/app/main.py` 启动顺序和 advisory lock 正常。
- [x] 写迁移/schema 单测，覆盖旧库、空库和重复启动。

主要文件：

- `backend/app/models/speaking.py`
- `backend/app/utils/speaking_seed.py`
- `backend/app/utils/speaking_schema.py`（可选拆分）
- `backend/app/categories.py`
- `backend/app/main.py`

风险点：

- 现有 SQLite 测试和 PostgreSQL 对 `ALTER TABLE` 默认值行为不同。
- 旧 prompt FK 不能被破坏。

### Phase B. 题库服务和抽样

- [x] 新增 `backend/app/utils/speaking_question_bank.py`：
  - 分类统计。
  - 用户 practiced/new count。
  - 每题历史聚合。
  - new/low_score/stale 分桶。
  - diversified sample + exact 10 snapshot。
- [x] 新增 Pydantic schemas：
  - category summary/detail。
  - category progress。
  - start session by category。
  - admin update/review payload。
- [x] 更新 `backend/app/schemas/speaking.py`，兼容旧 `scene_id` 请求。
- [x] 为抽样写纯函数测试和数据库集成测试。

关键规则：

- published >= 20 才 available。
- new 大于等于 10 时全取 new。
- 低分阈值固定 75，取题目最近 session 的最佳 attempt 分数。
- stale 按 last_practiced_at 升序。
- 抽样前检查 eligible >= 10，失败不创建空会话。

### Phase C. 公共 speaking API

- [x] 更新 `backend/app/routers/speaking.py`：
  - `GET /categories`。
  - `POST /sessions` 支持 category_key。
  - `/scenes` 和 scene_id 兼容路径。
  - category snapshot 和 legacy snapshot 双读。
  - 分类 preparing/service unavailable 错误码。
  - attempt/advance/summary/playback 保持 owner/幂等/限流。
  - 新会话快照冻结 10 道题。
- [x] 修改 session response：新增 category，保留 scene 兼容字段。
- [x] 确保 session 读取/完成不被当前题库编辑影响。
- [x] 验证口语路径不引用 memory service。

主要测试：

- 20 道门槛。
- 10 道快照不被编辑影响。
- 新题优先和低分补题。
- 旧 session 继续可用。
- 跨用户 404、no-store、ElevenLabs-only 回归。

### Phase D. 评价 prompt

- [x] 修改 `backend/app/utils/speaking_evaluator.py`：
  - build prompt 支持 category 和 legacy scene。
  - 把参考英文定义为指导而非唯一答案。
  - 强调日常自然口语和根据实际转写纠错。
  - 保持五维分、JSON schema、audio claim 拒绝和 modal contrast。
  - summary 使用通用类别文案。
- [x] 增加替代正确表达不被判错、无需硬改、would/could、日常口语语域测试。
- [x] 增加 legacy hotel snapshot 的 summary 兼容测试。

### Phase E. AI 补题 job 和管理 API

- [x] 新增 `backend/app/utils/speaking_gen_jobs.py`：
  - category/focus/20 道 job。
  - 单分类 coalescing。
  - durable snapshot、重启 interrupt、retry。
  - 严格 Pydantic 校验和一次 JSON repair。
  - 整批事务插入 pending 题。
- [x] 新增 `backend/app/routers/admin_speaking.py`：
  - 分类统计。
  - 题目分页/搜索/筛选。
  - AI 候选题编辑。
  - publish/reject/disable。
  - generate job/status/retry。
- [x] 在 `backend/app/main.py` 注册 admin speaking router。
- [x] 按 20 道完整生成，不用部分成功降低门槛。
- [x] 测试未审核题不可见、发布后可见、编辑 published 回 pending、duplicate 失败。

### Phase F. 学习者前端

- [x] 更新 `web/src/types/api.ts` 的 category/progress/session 类型。
- [x] 重构 `web/src/pages/Speaking.tsx`：
  - 10 个 category rows。
  - preparing/service unavailable。
  - progress/new count。
  - session 使用 category snapshot。
  - summary 继续同分类或返回列表。
  - legacy session 兼容。
- [x] 调整 `web/src/pages/Speaking.css`，保留现有组件和移动端 sticky 规则。
- [x] 清除“场景/SCENARIO”用户可见文案，统一为“口语翻译/分类/本轮”。
- [x] 更新 `web/tests/speaking.spec.ts`，覆盖开始、完成、重练和六宽度布局。

### Phase G. 管理前端

- [x] 新增 `web/src/components/AdminSpeakingWorkspace.tsx`。
- [x] 在 `web/src/pages/Admin.tsx` 的内容管理下新增“口语题库”子视图。
- [x] 新增 `web/src/types/admin.ts` 类型。
- [x] 实现分类概览、题目列表、详情编辑、审核、focus 补题和 job 轮询。
- [x] 不提供整批发布；所有操作使用现有 icon/button/dialog/toast 规范。
- [x] 新增 `web/tests/admin-speaking.spec.ts`，覆盖 preparing、生成、逐题审核和错误重试。

### Phase H. 验证、文档和发布准备

- [x] 运行聚焦 backend tests。
- [x] 运行完整 backend regression。
- [x] 运行 frontend lint 和 speaking build flag 开/关。
- [x] 运行 speaking/admin Playwright 和全量 Playwright。
- [x] 检查没有 Fish fallback 或声学评价文案。
- [x] 更新 `.trellis/spec/backend/speaking-practice.md`。
- [x] 更新 `.trellis/spec/frontend/speaking-practice.md`。
- [x] 更新 release notes 和部署文档。
- [x] 生产前做数据库备份、旧 session 检查、分类 preparing smoke。
- [x] 管理员发布至少一个分类的 20 道题后做真实录音 smoke。

## 3. 验证命令

聚焦后端：

```bash
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p test_speaking.py -v
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -p test_admin_speaking.py -v
```

完整后端：

```bash
backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v
```

前端：

```bash
cd web && npm run lint
cd web && EASYSPEAK_SPEAKING=1 npm run build
cd web && EASYSPEAK_SPEAKING=0 npm run build
```

Playwright：

```bash
cd web && npx playwright test tests/speaking.spec.ts tests/admin-speaking.spec.ts
cd web && npx playwright test
```

## 4. 完成门槛

- [x] 10 个分类同日可见，均能正确显示 preparing/available。
- [x] 每个开放分类至少有 20 道 published 题。
- [x] 每轮严格 10 道、唯一、快照固定、新题优先。
- [x] AI 补题默认 20 道、异步、可重试、逐题审核，无自动发布。
- [x] 评价接受其他正确表达，并能针对实际转写讲清用法差异。
- [x] 旧酒店内容不再进入新题库，新环境无酒店 seed，旧 session 不丢失。
- [x] ElevenLabs-only 和 transcript-only 契约没有回归。
- [x] 口语历史不写统一学习记忆。
- [x] 前后端、六宽度 UI、build flag 和全量回归全部通过。

## 5. 高风险文件和回滚点

高风险：

- `backend/app/utils/speaking_seed.py`：生产增量 schema 和旧数据退役。
- `backend/app/models/speaking.py`：新增列和生成任务表。
- `backend/app/routers/speaking.py`：会话快照、抽样、旧兼容。
- `backend/app/utils/speaking_evaluator.py`：评价 JSON 契约和 prompt 质量。
- `web/src/pages/Speaking.tsx`：录音状态机、播放清理和响应式动作区。
- `web/src/pages/Admin.tsx`：现有内容管理导航和状态不能回归。

回滚：

- 部署前备份数据库。
- schema 只做 additive migration，失败不 drop 新表/列。
- 保留 `/scenes` 和 scene_id 兼容一个版本，支持 Web 回切。
- 内容异常时按题/分类停用，不执行用户历史回滚。
- 若生成任务异常，保留 job 记录和 pending 题，修复后重试，不自动发布。
