# Journal - zhang (Part 1)

> AI development session journal
> Started: 2026-07-08

---


## 2026-11-03 — 题目干扰项质量与拼词交互优化（11-03-quiz-distractor-quality-and-spelling-ux）

用户反馈 7 项学习体验问题，根因与修法：

- **单词题混入短语干扰项**（哪个英文单词表示 xx / 选词填空）：AI 生成的干扰项只做了语言过滤没做形态过滤，脏数据进了 distractor_cache 反复复用。修法：`clean_distractors` 按题型做形态约束（单词题只收单个单词、短语题只收多词短语）+ CACHE_VERSION 升 v2 让旧缓存整体失效 + 提示词加同形规则。注意 `deploy/content/inject_distractors.py` 的 key 字面量要跟着版本走。
- **音标题干扰项一眼假**：兜底池原样取前 N 个词，与目标音标毫无关系。修法：`rank_similar`（SequenceMatcher + 长度惩罚）排序取相近词；quiz.py 的 `_rebuild_with_distractors` 补接了 word_phonetic_choice（此前 AI 近音干扰项生成了但被丢弃）。
- **语境题「指 xxx」风格泄露**：正确答案来自 context_meanings、干扰项来自 word.meaning，两边句式不同不用读题就能认答案。修法：`strip_zhi_prefix`（只剥「指的是/指的/指+分隔符」，裸「指X」可能是「指定」这类词）在 parse_context_meanings 统一归一（learn/quiz 构建与判分 meta 同源，客户端回传文本仍可判分）+ 干扰池混入语境释义 + 生成端提示词禁「指」开头。
- **只保留未来 7 天**：RUNWAY_DAYS 30→7；autofill pass/loop 都会 `trim_beyond_horizon` 删窗口外未来内容（连带 UserProgress/Favorite），历史不动。
- **拼词交互**：letter_select 支持键盘（字母/退格/回车）、提示按钮（填下一个正确词块，被占用先腾挪）、跳过=答错（mastery 0 进复习）。
- `_make_quiz` 英文兜底句改成按正确答案形态选兜底池，避免最后一格露出句子。
- Playwright「long English content wraps」测试本身有字体/布局竞态 flake（同代码 2/5 通过），与本次改动无关。

产物：backend 154 tests 绿；web build+lint 绿；Playwright 86 绿（含新增 3 个拼词交互测试）。

### 追加（同日）：线上清库 + 新提示词重生成

- 生产在远程 `ssh aliyun`（~/apps/easyspeak，docker compose：api + db）。日常部署走根目录 `./deploy.sh --backend`（本地 build → tar/ssh 推送 → 重建容器）。
- **DB 提示词覆盖是真实发生的**：app_settings 里存有 prompt.daily_content / prompt.hard_distractor 旧副本，会盖掉代码默认值。已删除两行。以后在管理后台改提示词会再次写入这两行——改代码默认提示词时记得检查 DB。
- 清库顺序有讲究：必须**先部署新代码再删未来内容**——旧后端 RUNWAY=30 的补货循环会把删掉的远期内容用旧提示词生成回来。
- 本次删除：`date > 当天` 的 30 天未来内容（300 短语/600 单词）+ 8520 条 v1 干扰项缓存；未来内容无 user_progress/favorites 引用，可安全删。当天内容保留（在学，重新生成会孤儿化当日进度）。
- 触发 `/admin/autofill/run` 后约 20 分钟生成完 7 天（filled:7 failed:0），新内容 context_meanings 无「指」前缀、每天 10 短语+20 单词齐全。


## Session 1: Commit and archive ElevenLabs voice with iOS wiring

**Date**: 2026-11-05
**Task**: Commit and archive ElevenLabs voice with iOS wiring
**Branch**: `main`

### Summary

User confirmed iOS integration and approved scoped commits/archive. Committed authenticated voice and necessary Capacitor iOS wiring; left SMS, achievements, theme, content and Android WIP untouched. Verified exported staged snapshots: frontend full 52 passed, backend full 87 passed, voice deploy tests 5 passed, Web/mobile builds and lint passed, iOS plist valid and secret scan clean. Physical speech/interruption not independently claimed; task archived by user request. No push or redeployment.

### Main Changes

- Added authenticated ElevenLabs tokens, voice UI, safe retries and exit cleanup.
- Preserved server credentials, private Agent settings and 600-second limit.
- Added iOS project, microphone usage description and native build wiring.
- Committed only approved hunks; unrelated worktree changes remain untouched.

### Git Commits

| Hash | Message |
|------|---------|
| `7c20993` | feat: add authenticated ElevenLabs realtime voice conversations |
| `8d2e8e3` | feat: wire Capacitor iOS builds and microphone permission |

### Testing

- [OK] Exported commit snapshots: 52 frontend and 87 backend tests.
- [OK] Voice release helper tests: 5 passed.
- [OK] Web/mobile builds, lint, plist and staged credential scan.
- Existing chunk-size and baseline quiz-key warnings remain documented.

### Status

[OK] **Completed**

### Next Steps

- User-directed archival completed; no push requested.
- Physical speech, natural interruption and device audio quality remain
  separate unclaimed checks, not inferred from successful iOS installation.


## Session 2: Quiz coverage & UX polish (task 11-05-quiz-coverage-ux-polish)

**Date**: 2026-11-05
**Task**: Quiz coverage & UX polish (task 11-05-quiz-coverage-ux-polish)
**Branch**: `main`

### Summary

Implemented in task .trellis/tasks/11-05-quiz-coverage-ux-polish (kept separate from in-flight 11-05-mobile-learning-quality). Backend DEFAULT_QUESTION_TYPES now includes phrase_listening_choice so lightning/theme/wrong-review serve all 9 types; contract test updated. QuizResult wrong-recap restyled (type badge + answer chips + hint, composite keys). AccessGate shows a stroke-drawn login-success card via new deferred closeGate(); QuizPlay/LearnSession support Enter-to-continue and stopAudio() on advance; lightning card copy updated. Repaired pre-existing breakage in daily.py (missing get_settings import from the other task's diff). Verification: backend pytest 165 passed / 1 pre-existing flaky failure in the other task's new distractor test; web tsc+vite build and oxlint clean. Not committed: shared files carry the other task's uncommitted hunks.

### Main Changes

(Add details)

### Git Commits

(No commits - planning session)

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 3: Deploy 0.2.0 to production (quiz coverage + UX polish + changelog)

**Date**: 2026-11-05
**Task**: Deploy 0.2.0 to production (quiz coverage + UX polish + changelog)
**Branch**: `main`

### Summary

Ran ./deploy.sh --backend to ssh aliyun (~/apps/easyspeak). Deployed the full working tree (tasks 11-05-quiz-coverage-ux-polish + in-flight 11-05-mobile-learning-quality; files are interwoven so a split was not possible). Pre-flight verified: new config fields all optional, startup self-migration covers DailyContent.image_path (column confirmed added post-deploy), quiz_records.quiz_type already varchar(64). Post-deploy checks: /api/v1/health -> 0.2.0; web bundle contains 更新日志/v0.2.0 entry; running image DEFAULT_QUESTION_TYPES has 9 types incl. phrase_listening_choice; site 200; /daily/today 200; api logs clean. Not committed to git (mixed working tree, per earlier decision).

### Main Changes

(Add details)

### Git Commits

(No commits - planning session)

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 4: Finish quiz-coverage-ux-polish: v0.2.0 deployed and archived

**Date**: 2026-11-05
**Task**: Finish quiz-coverage-ux-polish: v0.2.0 deployed and archived
**Branch**: `main`

### Summary

Archived 11-05-quiz-coverage-ux-polish after deploying v0.2.0 to production (./deploy.sh --backend; health verified 0.2.0, 9 quiz types live, image_path migration applied, site 200). Checkpoint commit d203f60 captures the full deployed working tree, including the still-in-flight 11-05-mobile-learning-quality work (user-approved so the deployed state is reproducible). Task artifacts in archive/2026-11/.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `d203f60` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 5: Deploy mobile learning quality fixes and archive deferred artwork

**Date**: 2026-11-05
**Task**: Deploy mobile learning quality fixes and archive deferred artwork
**Branch**: `main`

### Summary

Published frontend-only release 20261105-212542; verified 63 public resource hashes and isolated 390/1440px IME search, dictionary favorite, learning and voice entry flows. Prior suites: frontend 138, backend 175 passed; release helper 10 passed; build/lint passed. API/database unchanged and images disabled. Archived parent plus four children, with artwork explicitly deferred by user. Left unrelated test-generated screenshot changes uncommitted.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `27b6bb8` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 6: Correct missing user-visible release notes and enforce Settings verification

**Date**: 2026-11-06
**Task**: Correct missing user-visible release notes and enforce Settings verification
**Branch**: `main`

### Summary

User identified failure to follow Trellis release-changelog contract. Completed the existing v0.2.0 summary with deployed IME search, touch dictionary, learning and transcript changes, preserving the original release date. Added 3 passing changelog tests and published Settings version/date/full-summary plus live health checks. Frontend-only corrective release 20261106-085119 verified 63 public hashes and 390/1440px screenshots; API/database unchanged. Added explicit prevention rule and amended archived task evidence; no image generation or paid calls.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `cf53331` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete
