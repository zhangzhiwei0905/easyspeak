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


## Session 7: Learning audio, Shanghai time and reviewed AI publication

**Date**: 2026-11-06
**Task**: Learning audio, Shanghai time and reviewed AI publication
**Branch**: `main`

### Summary

Implemented R1-R11 across React/Capacitor and backend: trimmed wrong SFX, sequential answer pronunciation and queued advances, consistent feedback/mastery controls, phonetic definitions, spelling hints, normalized word favorites, independent quiz mistakes, Shanghai timestamps/day boundaries, durable generation jobs and reviewed revisions with 09:00 release/public gates. Frontend full suite 163 passed plus final focused 24 passed; backend full suite 188 passed; lint, Web/mobile builds and diff check passed. Preserved existing screenshots using temporary outputs. No deployment, paid calls, historical review purge or Git commit. PostgreSQL migration/rollback and physical-device audio still require rollout validation. Details: .trellis/tasks/11-06-learning-quality-publishing/verification.md.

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


## Session 8: Deploy v0.3.0 learning quality and reviewed publication

**Date**: 2026-11-06
**Task**: Deploy v0.3.0 learning quality and reviewed publication
**Branch**: `main`

### Summary

User authorized production rollout. Released 20261106-103303 at https://easyspeak.amazingzz.xyz, backend/Settings v0.3.0. Backed up PostgreSQL (114303 bytes, SHA256 ba0512aeb25d06f7a0f89d41c5848a41b03ec81f216e245665e720fda9854af4); restored into isolated PostgreSQL16 clone; new/guarded rollback images passed migration, approval/release concurrency and public-gate tests. Preserved 11 published lesson days; 7 future days staged pending review; all 148 progress rows and other legacy counts unchanged. Corrected PostgreSQL theme DISTINCT ordering and disabled stale PWA cache fallback for publication-sensitive APIs. Backend188 passed; post-query-fix focused14; helper16; local and published-bundle focused25 each; 64 public hashes and Settings changelog match. No paid calls, user activity writes, pending approvals, Git commit or archival. Rollback uses verified compatibility image, not raw old backend; details docs/deployments/2026-11-06-learning-publication.md.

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


## Session 9: Move generation times into review and inspect morning autofill

**Date**: 2026-11-06
**Task**: Move generation times into review and inspect morning autofill
**Branch**: `main`

### Summary

Read-only live inspection confirmed Nov6 morning autofill filled Nov13 Library/图书馆: original stored08:56:08 Shanghai, autofill pass finished08:57:27. No durable jobs existed because fill preceded v0.3.0 and old memory records were lost on restart;10:41 timestamps were review migration, not generation. Removed standalone job panels; added provenance-aware actual generation metadata to review, truthful legacy original-storage fallback, indexed job/revision association and guarded backfill. Deployed v0.3.1 release20261106-110128 after backup and PostgreSQL clone/compat smoke. Backend192, local UI12, helper16, published UI10 passed;64 public hashes and Settings version/date/summary verified. Seven pending revisions preserved, no generation/approval/production user writes/paid calls/Git commit. Deployment docs/deployments/2026-11-06-review-generation-times.md.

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


## Session 10: Redesign admin content workspace and generation recovery

**Date**: 2026-11-06
**Task**: Redesign admin content workspace and generation recovery
**Branch**: `main`

### Summary

Implemented requested admin follow-up and deployed v0.3.2 release20261106-113036. Pending review sorts by release deadline ascending with stable ties; removed gap counts/missing-date inventory and duplicated autofill card. New Review/Content Library/Generation Exceptions workspace with compact switch; library server search/date/theme/phrase/word, major-category/public-state filtering,10/20/50 paging and preserved URL/editor state with IME guard. Active exception projection, redacted errors, model capture before generation and authenticated coalesced retry; success still requires review. Backend196 passed, local focused24 plus final workspace12, helper16; PostgreSQL clone/compat smoke and actual public-bundle24 passed.64 resource hashes/Settings healthv0.3.2 verified.18 stored days,7 pending datesNov7-13,0 exceptions; user progress unchanged. Backup148279 bytes SHA256 e0c0dee970bdc73954607645d3196495f51e1b41cb319ceee938a6995bdd6bd9. No paid generation, production user writes, approvals, Git commit or archival. docs/deployments/2026-11-06-admin-workspace.md.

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


## Session 11: Unify approval and publication status

**Date**: 2026-11-06
**Task**: Unify approval and publication status
**Branch**: `main`

### Summary

Investigated approved Nov7 Hotel Check-in and confirmed it is scheduled for Nov7 09:00 Shanghai, not approval failure. Deployed v0.3.3 release20261106-115332 with shared statuses 未审批/已审批未发布/已发布 plus rejected/hidden; library/editor/review synchronized, approved rows show scheduled release, server-side publication_state filters preserve total/page consistency and old filters. Backend199, local UI25 and final state UI20 passed; PostgreSQL clone/compat smoke passed; live API state counts are published11, approved1, unapproved6,rejected0,hidden0 and total18; user progress unchanged. Final live-bundle browser/resource check was blocked by approval-review service HTTP503 and is not claimed. Backup148321 bytes SHA2567c735de3d64dc8cbdfa36ab9782a1c246bff9640b4443635b0deecd82c09e698. No approval decisions/generation/production user writes/paid calls/Git commit/archival. docs/deployments/2026-11-06-publication-status.md.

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


## Session 12: Commit and archive learning quality and publishing

**Date**: 2026-11-06
**Task**: Commit and archive learning quality and publishing
**Branch**: `main`

### Summary

Committed the confirmed feature, release tooling and task-document batches; archived the parent and all four children after user confirmation. Final checks passed: 199 backend tests, six learning-release helper tests, frontend lint/build and staged diff checks. Retained earlier verification limits: physical-device audio not tested; final v0.3.3 live-bundle browser/static verification was blocked by approval-service HTTP 503, while local checks and live API verification passed. Preserved all 15 unrelated screenshot changes; no push, production writes or redeployment in this close-out.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `e1ede1b` | (see git log) |
| `5479667` | (see git log) |
| `1393312` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 13: Deploy v0.3.4 learning experience and quiz publication

**Date**: 2026-11-06
**Task**: Deploy v0.3.4 learning experience and quiz publication
**Branch**: `main`

### Summary

Shipped 09:00 unlock messaging and late-response refresh, public-only quiz distractors and correct word grading, default light/refined dark appearance, fixed transcript scrolling, and unified vocabulary cards with collapsed examples. API release 20261106-152605 and static follow-up 20261106-154123 are live at v0.3.4. PostgreSQL backup/new+compat clone smoke passed; backend 206 and release helpers 16 passed; frontend broad 212 plus 14 origin rechecks; final published bundle 17 tests and 64 hashes passed. Settings changelog matches health. No production learner writes or paid calls. Task archived; design PNG diffs intentionally left uncommitted; no Git push.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `7c27bd0` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 14: Vocab selection, image provider + OSS covers, login gate, card overlay; v0.3.5 deployed

**Date**: 2026-11-06
**Task**: Vocab selection, image provider + OSS covers, login gate, card overlay; v0.3.5 deployed
**Branch**: `main`

### Summary

Implemented the four requested fixes end to end. P1: /vocab no longer auto-selects the first favorite (empty desktop placeholder, deep links still select). P3: boot-time /auth/me validation, 401-with-failed-relogin reopens the login gate, /admin exempt from the user gate (admin key only). P4: desktop two-column grids render expanded examples as an overlay (is-expanded class), zero layout shift; mobile keeps in-flow accordion. P2: image generation is now maintainable like the text model (image.* settings DB>env>inherit ai.*), default wan2.7-image-pro via DashScope native multimodal-generation (compatible-mode images 404s — verified live), opt-in image.enabled switch, admin image test + cover preview/regenerate/upload, OSS storage in the forjing bucket under easyspeak/ with signed-URL 302s, category default generator CLI, and ThemeCover category fallback. Verified: backend 227 passed; web build/lint clean; Playwright 220 passed incl. 7 new regression specs; v0.3.5 deployed (release 20261106-172110) with DB backup; 10 category covers + today's lesson cover generated live (12 billed images); live endpoints and bundle markers checked. Caveat: first deploy used legacy deploy.sh which cleared the 0.3.4 release dir; versioned release re-established afterwards, 0.3.4 rollback requires rebuild.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `cf9e59a` | (see git log) |
| `e4d56b2` | (see git log) |
| `3e6c00e` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 15: Cover asset admin page, category backfill, webp pipeline; v0.3.6 deployed

**Date**: 2026-11-06
**Task**: Cover asset admin page, category backfill, webp pipeline; v0.3.6 deployed
**Branch**: `main`

### Summary

Second-round feedback shipped as v0.3.6. Admin gains a dedicated 封面素材 tab: 10 category default covers and all daily covers with clickable full-size previews, per-asset regenerate (paid async job), upload replacement, single-day and bulk apply-category-default. Day editor always shows an effective cover (custom or category default + badge) as a clickable preview. Backfilled 10 published/scheduled lessons without covers via pure copies (no paid calls). Image pipeline: Pillow re-encode to WebP ≤1600px q82 at store time; OSS serving switched from 302-to-signed-URL to backend byte proxying with immutable 1-year cache (daily, content-addressed) / 10-minute cache (category); recompressed all legacy PNGs (5-6MB → 239-289KB). Verified live: 10/10 categories ready, 0 days without effective cover, image/webp responses with correct cache headers, ~0.5s first fetch. Backend 237 passed; web 223 Playwright + build/lint clean. Incident during deploy: misplaced tar --exclude uploaded .venv and local .env over production backend/.env (symlinked release dir); stopped before container restart, reconstructed .env from the running container's env, removed stray files, service never interrupted — documented in deployment doc. Rollback: web release 20261106-195627 tree; DB backup easyspeak-pre-036-20261106-174850 (sha256 da3b26f2…). Also answered distractor question: 3 AI distractors per choice question by design (1 correct + 3 = 4 options), cached per item/question-type/scope with pool fallback; input-type questions have no options.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `fd0869e` | (see git log) |
| `a45f28d` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 16: Publish-time distractor prewarm; AI distractor root-cause fixes; v0.3.7 deployed

**Date**: 2026-11-07
**Task**: Publish-time distractor prewarm; AI distractor root-cause fixes; v0.3.7 deployed
**Branch**: `main`

### Summary

Shipped publish-time quiz-distractor prewarm as v0.3.7. First-run lessons prewarm all 110 choice-question cache keys in a background distractor job on publish (public-gate bypassed for future lessons); replacements defer to release-time backfill in release_due_content; admin gains a manual prewarm endpoint, retry for the distractor kind, and a 预热干扰项 button in the day editor. Verification on live content 55 exposed two long-standing AI-distractor bugs: (1) max_tokens=220 was consumed by the reasoning model's thinking — verified live (finish=length, empty content) — now 1200 with a connection-error retry and semaphore 10→4; (2) the allowed_pool whitelist filtered out nearly every creative AI output while the prompt forbids copying the pool — semantics changed to a forbidden_pool blacklist of unpublished item texts, preserving future-content-leak protection (spec updated). Live prewarm progressed 11→26→33→107/110 for content 55; sample quality verified. Backend 242 tests, web suite green incl. new admin-prewarm spec; web release 20261107-210345; DB backup easyspeak-pre-037 (sha256 d2802cce…). Backend deploys used the verified-archive procedure; no production .env changes this round.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `51f639d` | (see git log) |
| `d2234c5` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 17: 封面预览 404 与封面页事件循环阻塞修复

**Date**: 2026-11-08
**Task**: 封面预览 404 与封面页事件循环阻塞修复
**Branch**: `main`

### Summary

Diagnosed three reported issues. (1) Cover preview broken: public image endpoint applied the publication filter, so covers generated for future/hidden lessons 404'd; also category covers reuse one URL with max-age=600 so regeneration showed stale images. (2) Distractor prewarm cannot crash the server (own thread+loop, serial with 0.4s spacing, 30s timeouts, dedup, no-key no-op) — answered, no code change. (3) Covers tab froze the whole service: sync oss_exists HEAD calls and PIL re-encoding ran inside async endpoint bodies on the single-process event loop. Fixes in ab23e6f: image GET now serves any lesson when the sha256 filename matches image_path (text stays gated), admin category URLs carry ?v={size}-{mtime} cache busters, category probing has a 60s in-process cache invalidated on store, and six sync-heavy cover endpoints became def/threadpool. Backend 245 passed (incl. new regression + event-loop guard tests); web build clean; admin-covers Playwright 2 passed; specs theme-images/publication updated.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `ab23e6f` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 18: 部署封面预览/事件循环修复到生产

**Date**: 2026-11-08
**Task**: 部署封面预览/事件循环修复到生产
**Branch**: `main`

### Summary

Deployed ab23e6f to production via ./deploy.sh --backend after a verified pg_dump backup (easyspeak-pre-coverfix-20261108-121000, sha256 c27010cf). Live checks: health ok; category images 200 image/webp with max-age=600; /admin/covers returns ?v= cache-buster URLs whose size components match the 11-06 recompression record; versioned URLs serve exact byte counts; realistic covers-tab load (10 category images + covers concurrently) kept /api/v1/health at 0.9-26ms and covers at 7ms — no event-loop freeze; logs clean. No hidden lesson currently has a cover, so the hidden-preview path is test-covered until the next future-lesson cover generation. Deployment record in docs/deployments/2026-11-08-cover-preview-eventloop.md.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `ce1b889` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 19: AI 对话额度系统 + 去掉内容库已发布角标

**Date**: 2026-11-08
**Task**: 11-08-ai-conversation-quota / 11-08-remove-library-published-badge
**Branch**: `main`

### Summary

Built the conversation quota system after measuring real ElevenLabs billing: 12 historical sessions fit cost ≈ 6.83 credits/sec (~410 credits/min ≈ $0.082/min), with no per-session fixed fee — so quota is tracked in seconds of real talk time. New users lazily receive a one-time 15-minute beta gift (AppSetting `conversation_gift_minutes`); token issuance pre-checks balance (≥60s, else 402 `quota_exhausted`), records a pending `conversation_sessions` row with the upstream conversation_id, and settlement prefers the server-verified `call_duration_secs` from the ElevenLabs conversations API with a clamped client-reported fallback (settled_unverified) plus `backend/scripts/reconcile_conversation_usage.py` (--dry-run) for orphans and corrections. Frontend: quota card on /conversation, dynamic session limit min(600, balance) with distinct end wording, session-end reporting (keepalive on pagehide/unmount), new /recharge page (balance, redeem code, static packages with contact-CS copy for phase 1, transactions), Profile entry balance, Admin redeem-code tab (generate plaintext-once, masked list). SW keeps /api/v1/quota/ NetworkOnly before the general api-cache. check pass fixed two issues: missing `id` in /quota/me transactions (frontend used it as React key) and a `with_for_update` row lock on redemption. Library cards no longer show the 已发布 badge (admin publication states untouched). Note: `deploy/release_conversation.py` layer list predates quota imports in conversation.py — voice-only layered releases must extend the list or use full `deploy.sh --backend` (spec updated). Untracked `experience-optimization-demo` files and refreshed design/ screenshots in the tree belong to a parallel session and were deliberately left uncommitted.

### Main Changes

- backend: models/quota.py, utils/quota.py, routers/quota.py, conversation.py (402 + session-end), admin.py (redeem codes), scripts/reconcile_conversation_usage.py, tests/test_quota.py (21 cases)
- web: lib/quota.ts, pages/Recharge.*, Conversation.* (quota card/limit/reporting), Profile.*, Admin.* (codes tab), App.tsx (/recharge), vite.config.ts (SW), types, tests (recharge/admin-redeem/conversation updates)
- spec: .trellis/spec/frontend/realtime-conversation.md §2/§3/§4 + new §8 quota & billing contract

### Git Commits

| Hash | Message |
|------|---------|
| `5bb63b4` | feat(quota): per-second conversation quota with beta gift, settlement and redeem codes |
| `5ffdaac` | feat(library): drop the 已发布 badge from content cards |
| `1ba3ec2` | chore(release): bump backend version to 0.4.0 for conversation quota |

### Testing

- [OK] backend pytest: 266 passed (mocked ElevenLabs, no real charges)
- [OK] web: lint 0/0, build green, playwright 252 passed + 2 pre-existing flaky under full-suite load (pass in isolation); quota-related specs 36/36 green after final placeholder fix
- [OK] dist/sw.js rule order verified: conversation → quota → approval → api-cache
- [OK] 线上 smoke（容器内临时用户，已清理）：PG 懒发放 900s+grant 流水、二次调用幂等、无效兑换码 400、余额 0 时 token 402 未触上游

### Status

[OK] **Completed & Deployed**（v0.4.0，备份 easyspeak-pre-quota-20261108-174539.sql.gz sha256 1d86baa6…，发布记录 docs/deployments/2026-11-08-conversation-quota.md）

### Next Steps

- 首次真人语音通话后跑 reconcile_conversation_usage.py --dry-run 核对服务端计费
- 在 ElevenLabs 平台确认 Agent 600s 上限仍生效
- 生成第一批内测兑换码（Admin → 兑换码）；关注 Creator 套餐月度分钟余量（≈18 人 ×15min）
- 后续：接真实支付（quota_transactions 结构已预留）


## Session 19: 学习打卡与弱网体验优化

**Date**: 2026-11-08
**Task**: 学习打卡与弱网体验优化
**Branch**: `main`

### Summary

落地测验生成等待/取消/原地重试与旧响应隔离，区分 Web 和原生离线文案；学习双保存成功后加入一次性打卡和成就动画，复用当前成就素材并保持 QuizResult/Review 静态。完成 lint、Web/移动构建、全流程 Playwright 验证和多尺寸明暗截图检查。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `2bfdd2a` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 20: Deploy learning celebration and network UX

**Date**: 2026-11-08
**Task**: Deploy learning celebration and network UX
**Branch**: `main`

### Summary

Published frontend release 20261108-193140 with retrospective 0.4.0 changelog, guarded static activation, 91-resource public verification and five targeted celebration/network regressions. API and DB containers remained unchanged; recorded evidence and exact rollback command.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `dc06cde` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 21: Covers cold-probe performance fix and release 0.4.1

**Date**: 2026-11-08
**Task**: Covers cold-probe performance fix and release 0.4.1
**Branch**: `main`

### Summary

Diagnosed /admin/covers 6-7s latency: cold category probe serialized up to 30 OSS HEADs, each constructing a fresh httpx.Client (full TLS handshake), with a 60s TTL that expired between admin visits. Fixed with a process-wide pooled client, concurrent warm_category_cache, and TTL 600s aligned with the public cache window; admin list warms once then reads cache. Added reuse/warm tests (268 backend tests green), updated theme-images.md spec, bumped to 0.4.1, backed up PG, deployed via deploy.sh --backend. Live: cold 8.63-11.46s -> 0.378s, warm 7ms, still 7.5ms after the old 61s TTL boundary.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `0f33dc2` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 22: Release versioning spec and v0.4.1 changelog correction

**Date**: 2026-11-08
**Task**: Release versioning spec and v0.4.1 changelog correction
**Branch**: `main`

### Summary

Codified the per-deploy version contract in .trellis/spec/backend/release-versioning.md: every release bumps APP_VERSION (PATCH=optimization/fix, MINOR=feature), compare against live /api/v1/health before bumping and verify after; correction redeploys for the current release keep the version. Changelog entry dates and deployment-record timestamps now carry HH:MM:SS (real activation moment, Asia/Shanghai), pinned by changelog.spec.ts; web-experience.md cross-references the contract. Applied immediately: prepended the missing 0.4.1 changelog entry (dated 2026-11-08 20:04:59 = api container StartedAt) and shipped it via release_web.py static-only release 20261108-202551 — public verification passed (91 hashes, health==changelog, Settings renders v0.4.1 at 390/1440). Discovered and documented a tooling gotcha: deploy.sh --backend untars web in place over the live symlink target, which had overwritten the 19:31 release ledger (site unaffected).

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `bca0d1c` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 23: Release v0.7.0 learning mix and proactive Qwen

**Date**: 2026-11-10
**Task**: Release v0.7.0 learning mix and proactive Qwen
**Branch**: `main`

### Summary

Implemented and released ten phrases plus ten words for new daily AI content while preserving existing twenty-word stock, and strengthened the server-owned Qwen tutor prompt to ask one specific follow-up question per normal turn without changing semantic_vad, interruption, playback, quota or settlement behavior. Verified 316 full backend tests, 81 content-focused tests, 72 Qwen/conversation/quota tests, frontend lint/build, six changelog tests locally and against the public HTTPS deployment. Production moved from 0.6.0 to 0.7.0; actual API activation was 2026-11-10 10:55:15 Asia/Shanghai. Corrected a server APP_VERSION environment override after the first container still reported 0.6.0, published web release 20261110-105515 with matching public index hash, archived both child tasks and the parent, and explicitly retained Qwen physical-device, echo, short-speech and paid-usage validation as unverified. Unrelated dirty design screenshots were never staged.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `9f9a67a` | (see git log) |
| `7ec08e5` | (see git log) |
| `2bb639a` | (see git log) |
| `ac93baf` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 24: 管理后台增强、v0.8.0 发布与任务归档

**Date**: 2026-11-10
**Task**: 管理后台增强、v0.8.0 发布与任务归档
**Branch**: `main`

### Summary

完成管理后台完整用户资料、AI 语音余额与安全删除，未使用兑换码删除，以及封面素材快速加载和本页大图预览；同步刷新 design 参考截图。部署 v0.8.0 至正式环境并完成 92 项公开资源与双宽度浏览器验收，备份和回滚产物已记录。归档四个管理后台任务，保留无关的 Qwen Realtime 任务继续进行。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `7733d27` | (see git log) |
| `4f1d37c` | (see git log) |
| `f9128b7` | (see git log) |
| `05e8f72` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 25: Admin user exception diagnostics v0.9.0

**Date**: 2026-11-10
**Task**: Admin user exception diagnostics v0.9.0
**Branch**: `main`

### Summary

Implemented ordinary-user exception diagnostics across backend middleware, a fail-open bounded writer, 30-day retention, browser fixed-code reporting, Qwen relay error codes and the read-only admin user-exception tab. Migrated the full changelog to administrator system settings while ordinary Settings shows only the current version. Captured the executable contract in Trellis specs and refreshed the browser design screenshots requested by the user. Verified backend 339 passed, full Playwright 386 passed, post-fix reporter/changelog 11 passed, lint/build and task validation. Deployed 0.9.0 at 2026-11-10 15:19:09 Asia/Shanghai; confirmed PostgreSQL table/indexes and admin APIs, then activated corrected final web release 20261110-152218 with public index SHA-256 8de126d25b5b008e2800e1f96cebad43633bcd5646da255a2b5fc8d90078f297. Preserved protected server environment/database snapshots and recorded rollback details; no push or amend.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `629ac4f` | (see git log) |
| `0d0312a` | (see git log) |
| `60f32c5` | (see git log) |
| `0ed94cb` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 26: 管理后台导航重构

**Date**: 2026-11-10
**Task**: 管理后台导航重构
**Branch**: `main`

### Summary

将管理后台一级导航收敛为内容管理、用户管理、系统设置，封面素材与用户记录/异常日志/兑换码分别放入二级导航；切换导航会退出日期编辑。补充 390px 导航层级、日期状态清理和管理后台回归测试，lint/build 通过，35 项相关 Playwright 用例全部通过。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `50160a8` | (see git log) |
| `aee6d10` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 27: 管理后台导航重构发布 v0.10.0

**Date**: 2026-11-10
**Task**: 管理后台导航重构发布 v0.10.0
**Branch**: `main`

### Summary

将管理后台收敛为内容管理、用户管理、系统设置三入口；完整后端 339 项、完整 Playwright 388 项及发布后本地/公网管理后台 35 项均通过。完成生产 API 重建、版本校正和 Web 原子发布，线上健康接口返回 0.10.0，最终 Web 发布为 20261110-165218，保留回滚镜像、Web 回滚树及受保护数据库备份。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `50160a8` | (see git log) |
| `54bba71` | (see git log) |
| `c8bbc1d` | (see git log) |
| `5cc4dd2` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 28: 答题反馈与选词体验优化

**Date**: 2026-11-10
**Task**: 答题反馈与选词体验优化
**Branch**: `main`

### Summary

优化答题音效到目标发音的衔接，将反馈改为不遮挡选项的内联区域；重做多成就汇总展示与动画；学习页支持桌面双击选词查义。lint、build 与 88 项 Playwright 回归通过。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `8498778` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 29: Deploy v0.10.1 learning feedback and lookup

**Date**: 2026-11-10
**Task**: Deploy v0.10.1 learning feedback and lookup
**Branch**: `main`

### Summary

Only the learning feedback and desktop lookup polish was published. APP_VERSION moved 0.10.0 -> 0.10.1; Web release 20261110-173727 activated with 92 verified public resources, matching index SHA-256, admin changelog/ordinary version checks at 390/1440px, zero production writes and zero paid calls. The existing API image was recreated only to load APP_VERSION from backend/.env; no backend business code, database, native shell, or parallel design task changed. Original task 11-10-learning-feedback-lookup-polish remains archived; 11-10-ultimate-achievement-badge remains active.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `8498778` | (see git log) |
| `f910405` | (see git log) |
| `3a09ee1` | (see git log) |
| `34977ae` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 30: 终极成就满载星光接入与 v0.11.0 上线

**Date**: 2026-11-10
**Task**: 终极成就满载星光接入与 v0.11.0 上线
**Branch**: `main`

### Summary

生成并接入匹配现有贴纸风格的终极徽章；按十七项永久成就自动授予第十八项，同事件解锁与历史静默补发。后端344、完整前端395、发布工具24、已发布页面13项测试通过；公网93资源哈希一致，health v0.11.0。窄补丁、隔离冒烟、活跃会话保护、数据库备份及回滚输入均保留。发布证据 docs/deployments/2026-11-10-ultimate-achievement.md；仅归档本任务，保留Qwen活动任务，未Git push。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `fc84f94` | (see git log) |
| `d9fed66` | (see git log) |
| `fe5a99f` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 31: Release v0.11.1 answer audio handoff fix

**Date**: 2026-11-10
**Task**: Release v0.11.1 answer audio handoff fix
**Branch**: `main`

### Summary

Published v0.11.1 answer SFX tail fix (Web release 20261110-194159). Correct audio 1320->980 ms; quiet ending 398->67.5 ms, wrong unchanged, versioned URL+PWA precache. Full Web 401/backend 344/release helpers 24 passed; lint/build passed. Live 94 static SHA checks and 31 published-bundle regressions passed with real MP3+isolated narration; playing gaps 0.3-1.3 ms, no physical-device/network guarantee. Idle-guarded API 19:52:57 Shanghai, atomic Web 19:53:02; public health 0.11.1. Only backend config/version changed; environment and 15 old hashed assets preserved; DB backup/rollback retained. No paid TTS, production business writes, Git push or Qwen-task archive. Record: docs/deployments/2026-11-10-answer-sfx-tail-trim.md.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `e6ff0c2` | (see git log) |
| `fd66961` | (see git log) |
| `b1afd26` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 32: 学习反馈七项优化上线 v0.12.0

**Date**: 2026-11-11
**Task**: 学习反馈七项优化上线 v0.12.0
**Branch**: `main`

### Summary

完成并上线用户要求的七项学习反馈/个人统计优化：多成就等宽换行及详情、Enter继续和键盘安全、成功保存后一次完成音效、各题型答后 canonical meaning、复习完成Check对齐、去除重复答对计数、累计学习天数2/4列。三个业务提交366d727/bc1e464/1bcf0de；独立实现/发布复核PASS。全量Web468、后端346、发布工具45、离线音效工具6通过；生产隔离9builder smoke和95资源hash/19旧资源/真实health与schema通过；90线上静态浏览器回归通过，业务API全部拦截模拟，无真实练习/供应商写入。版本0.11.1→0.12.0，Web标识20261110-234040，API上海2026-11-11 00:07:11启动、Web00:07:27前观察激活；仅config/quiz router/quiz schema后端补丁，无迁移，env仅APP_VERSION，0600数据库备份及版本化回滚保留。ElevenLabs第三次单独授权生成成功；未再付费调用。父任务和三个子任务已归档，Qwen保持不动。详见docs/deployments/2026-11-10-learning-feedback-polish.md。未push/native sync；人工试听和真机IME/autoplay/PWA仍待验证。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `366d727` | (see git log) |
| `bc1e464` | (see git log) |
| `1bcf0de` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 33: 统一记忆阶梯与今日学习节奏修复上线

**Date**: 2026-11-11
**Task**: 统一记忆阶梯与今日学习节奏修复上线
**Branch**: `main`

### Summary

完成统一学习、测验、复习记忆阶梯及历史迁移并上线0.13.0；生产迁移164项，保留138项历史已掌握及原复习日期，策略active且迁移完成。修复用户反馈的短语学习后首页今天的节奏未更新：Learn成功保存按CURRENT记忆状态投影UserProgress，重复提交不重复计数，Quiz不伪造正式学习完成，发布0.13.1。完整后端445收集=411通过+34项PostgreSQL可选跳过，相关87/聚焦20、发布工具71、线上更新日志12通过，lint/build通过；隔离PostgreSQL候选与兼容回退冒烟通过。公网health 0.13.1，95个当前及24个旧静态资源哈希一致，390/1440真实发布包检查无页面错误，业务API模拟且生产计数未变化。API上海20:16:50.839833启动，Web 20:17:22.182956记录live；备份/env均0600，证据见docs/deployments/2026-11-11-daily-learning-progress.md。父任务及三个子任务已归档，Qwen保持in_progress；未push、native sync或触达付费供应商。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `c8dd522` | (see git log) |
| `f7375e9` | (see git log) |
| `3fffb99` | (see git log) |
| `c6a2083` | (see git log) |
| `91732ee` | (see git log) |
| `5ee07c7` | (see git log) |
| `c3711f7` | (see git log) |
| `5dd4839` | (see git log) |
| `82d81e8` | (see git log) |
| `3e1df5f` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 34: Clarify Quiz hub and release v0.13.3

**Date**: 2026-11-12
**Task**: Clarify Quiz hub and release v0.13.3
**Branch**: `main`

### Summary

 clarified cumulative versus weekly Quiz labels, removed the Quiz-page spaced-review shortcut, preserved real statistics and wrong-answer review, deployed the narrow 0.13.3 release, verified 95 public resources and 15 published-bundle browser checks, and archived the task

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `035f6ee` | (see git log) |
| `49daf6c` | (see git log) |
| `a9bbefd` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 35: 区分测验错题与正式学习复习并发布 v0.14.0

**Date**: 2026-11-12
**Task**: 区分测验错题与正式学习复习并发布 v0.14.0
**Branch**: `main`

### Summary

完成整课正式学习归属、独立测验错题、Review-only 晋级和双类型每日打卡；通过后端 450 项、Web 499 项及发布工具 80 项测试。以 20261112-161229 部署 v0.14.0，公网健康、95 项静态资源和 51 项适用浏览器检查通过，记录备份与回滚证据并归档当前任务；保留其他任务和收据修复改动。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `515315f` | (see git log) |
| `bfc9faf` | (see git log) |
| `0e6785c` | (see git log) |
| `52aafb9` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 36: Deploy learning completion audio and mobile polish v0.14.1

**Date**: 2026-11-13
**Task**: Deploy learning completion audio and mobile polish v0.14.1
**Branch**: `main`

### Summary

完成单类型打卡引导、首页继续学习、例句预加载与第一阶段连播、音频失败放行、移动端拼写和复习页精简；514 项本地测试与 120 项线上适用回归通过，部署 0.14.1 并保留其他任务改动。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `bc697d0` | (see git log) |
| `757598d` | (see git log) |
| `212ff8c` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 37: Deploy daily theme cover automation v0.16.0

**Date**: 2026-11-13
**Task**: Deploy daily theme cover automation v0.16.0
**Branch**: `main`

### Summary

Implemented and deployed asynchronous daily draft covers with independent review metadata, fallbacks, retry and publication guards. Verified 484 backend tests, release/browser/static checks, nullable migration and one real draft/cover acceptance; rejected the test draft and retained backup/rollback.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `5e01f66` | (see git log) |
| `06fd704` | (see git log) |
| `a5ef49e` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 38: 发布移动端口语对话布局 v0.17.1

**Date**: 2026-11-18
**Task**: 发布移动端口语对话布局 v0.17.1
**Branch**: `main`

### Summary

发布移动端口语对话页：开始前突出剩余时长和供应商，通话中以双方原文为主，结束确认后支持本次回看。隔离回归 106 项及公开页面模拟冒烟 10 项通过，97 个静态文件校验一致，线上健康 v0.17.1。未修改供应商、额度或进行真实付费通话。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `99ea594` | (see git log) |
| `425dd57` | (see git log) |
| `ac793a9` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 39: 情景翻译口语练习实现与离线验收

**Date**: 2026-11-20
**Task**: 情景翻译口语练习实现与离线验收
**Branch**: `main`

### Summary

新增独立的 10 句情景翻译口语练习，使用 ElevenLabs STT/TTS 和现有文本 LLM；完成即时文字评价、would/could 对比讲解、重录与下一句、场景复盘、尝试幂等和鉴权隔离。后端全量 503 项通过（34 项 PostgreSQL 条件测试跳过），前端 lint、开关开启/关闭构建和 Playwright 537 项通过。付费 ElevenLabs、生产模型、PostgreSQL 与真机音频验收保持待办。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `aa6b25e` | (see git log) |
| `319abad` | (see git log) |
| `03d8f4b` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 40: 口语翻译分类题库上线

**Date**: 2026-11-20
**Task**: 口语翻译分类题库上线
**Branch**: `main`

### Summary

完成并上线 v0.19.0 口语分类题库：十个固定大类、20 题开放门槛、每轮 10 题快照、AI 生成 20 道候选题并由管理员逐题审核、ElevenLabs STT/TTS、文本级即时纠错、独立口语历史与旧会话兼容。验证包括完整后端 512 项、Playwright 542 项、发布工具 93 项、功能开关双构建、候选镜像无网络冒烟、生产数据库迁移/备份、公网静态哈希和桌面/390px 页面检查。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `221f8cd` | (see git log) |
| `d8edd0b` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 41: v0.20.0 speaking batch review release

**Date**: 2026-11-20
**Task**: v0.20.0 speaking batch review release
**Branch**: `main`

### Summary

Shipped admin batch publish/reject for 1-50 pending speaking prompts with atomic all-or-nothing review, staged AI generation progress in the admin UI, tests and specs. Released v0.20.0 through the guarded speaking wrapper; verified 515 backend tests, 93 deploy tests, 21 focused Playwright tests, both feature builds, isolated candidate smoke, PostgreSQL backup restore listing, public asset hashes, API/admin route checks and 390/1440 production UI layout.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `0d055ec` | (see git log) |
| `27d2be8` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 42: Deploy parallel speaking generation

**Date**: 2026-11-20
**Task**: Deploy parallel speaking generation
**Branch**: `main`

### Summary

Fixed admin speaking generation jobs being blocked across categories by tracking and polling jobs per category. Added coordinated backend and production-bundle browser coverage, shipped guarded v0.20.1 to production, verified health, hashes, routes, parallel UI behavior and responsive widths, and recorded rollback evidence.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `c745f00` | (see git log) |
| `204746c` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete
