# 题目干扰项质量与拼词交互优化

## Goal

修复学习/测验题干扰项形态混用（单词题混入短语）、音标题干扰项过易、语境题答案风格泄露；内容只保留未来 7 天；拼词阶段支持键盘输入、提示与跳过。

## 需求（用户 2026-11-03 原始 7 条）

1. 单词学习第二阶段「哪个英文单词表示 xx」：正确答案是单词，干扰项却是短语 —— 干扰项必须与正确答案同形态（单词对单词、短语对短语）。
2. 「音标 xx 对应哪个单词」：干扰项太容易一眼排除 —— 需要发音/拼写相近的干扰项。
3. 内容生成只保留未来 7 天（RUNWAY 30 → 7），历史内容保留；超出窗口的未来内容删除，待提示词稳定后再放宽。
4. 「选择正确的单词填入空白处」：正确选项是单词、干扰项是短语 —— 同第 1 条，形态过滤。
5. 「结合例句判断词义」：正确答案都是「指 xxx」开头，风格泄露 —— 生成端禁止「指」开头 + 展示端归一化 + 干扰项池混入同风格语境释义。
6. 拼出单词（第四阶段）：支持键盘输入（字母键填入、退格删除、回车确认）。
7. 拼词阶段：增加「提示」（填入下一个正确字母/词块）与「跳过」（等同答错：展示正确答案、mastery=0 进复习队列）。

## Acceptance Criteria

- [x] 单词类英文选择题（meaning_to_word_choice / word_phonetic_choice / learn 对应题型）的 4 个选项全部是单个英文单词。
- [x] 短语类英文选择题（meaning_to_phrase_choice / phrase_fill_input / learn 对应题型）的干扰项全部是多词短语。
- [x] 音标题兜底池按拼写相似度（长度 + 公共字符）排序取相近词，不再是随机明显无关词。
- [x] distractor cache 版本升级 v2，旧 v1 脏缓存全部失效；inject_distractors.py 同步 v2。
- [x] word_context_choice / learn_word_context 的正确答案剥掉「指 / 指的是」前缀，且 quiz 构建与判分 meta 用同一归一化函数（客户端回传文本可判分）。
- [x] autofill RUNWAY_DAYS=7；补货 pass 会删除 date > today+7 的未来内容（含 phrases/words 及关联进度），历史不动；daily_fill.py RUNWAY=7。
- [x] 拼词阶段：letter_select 支持键盘输入；有「提示」「跳过」按钮，跳过走答错分支。
- [x] backend 测试全绿（154 passed），web 构建/lint 通过，Playwright 86 passed（含 3 个新增拼词交互测试）。

验证记录（2026-11-03）：backend `pytest tests/` 154 passed；web `npm run build` + `npm run lint` 0 问题；`npx playwright test` 86 passed。已知无关项：experience.spec 的「long English content wraps」测试存在字体/布局竞态 flake（同代码多次运行 2/5 通过），非本次改动引入。

## Notes / 非目标

- 不改 spaced repetition 调度本身；跳过/答错沿用现有 mastery=0 → 复习路径。
- 不清理线上 DB 中已存在的 app_settings 提示词覆盖（服务器侧操作，本次只改代码默认值）。
- 线上如配置过 `prompt.hard_distractor` / `prompt.daily_content` 的 DB 覆盖，需要在管理后台同步更新才能生效。
