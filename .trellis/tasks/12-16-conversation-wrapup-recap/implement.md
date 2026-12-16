# 十分钟收尾与复盘执行计划

## Order

1. 隐藏可见计时器与统一最终转录
2. 服务端隐藏时间线、收尾 cue 与供应商适配
3. 透明内容分级与结构化 payload
4. 后台生成任务、重试与恢复
5. 挂断/历史 UI 与问答入口
6. 自动化与场景验证

## Checklist

- [x] 从 `Conversation.tsx` 实时状态移除可见倒计时/进度条；保留开始前额度说明，并加测试确保实时/挂断状态不显示 `.conversation-status__timer`。
- [x] 把 `conversation_transcripts.py` 的输出统一为带 `id/sequence/final/transcript_revision` 的最终消息；兼容读取 v1；过滤提示、译文与合成 wrap cue；迟到同步更新 revision。
- [x] `conversation_recaps` 新表及增量迁移；字段包含 status/variant/tier/payload/transcript_revision/attempts/next_attempt_at/error_code；加 `ConversationSession.voice_connected_at`、`wrap_cue_sent_at` 增量列。
- [x] 定义隐藏时间线与收尾提前量 `60s/30s/15s`；Qwen/Gemini 在 ready 后服务端触发并幂等注入收尾控制；Fish/ElevenLabs 实现 `/connected`、客户端隐藏 timer、`/wrap-cue` 与适配器注入。
- [x] 合成控制文本按前缀/标记过滤，测试确认不误删真实用户相似句子且过滤 `EASYESPEAK_WRAP_CUE`；失败时降级不伪造。
- [x] 实现确定性证据分类（填充词归一、non_filler_tokens、substantive_turns → full/light/open_mic；coach 只在 coach + full 且存在真实用户消息时启用）。
- [x] 定义 Pydantic Recap schema、证据校验（`_locate_user_span` 校验 coach.you_said / light.based_on 必须是真实转录连续片段；长度/HTML/Markdown 限制）和四种内容的确定性降级模板。
- [x] 实现默认文本供应商复盘生成（`app.utils.activity._shanghai_date` 与 bounded prompt）；20s 超时、限频、不扣语音额度；`open_mic` 不调用模型。
- [x] 实现 DB 幂等任务与周期扫描（`recap_loop` + `schedule_recap_row` + `drain_recap_tasks`）：结束中继/`apply_fish_detail`/ElevenLabs 转录同步完成可触发，启动后能补齐遗留任务，迟到转录重评估，删除转录后级联失效。
- [x] 实现 `GET /sessions/{id}/recap`、`POST /recap/retry`、`/connected`、`/wrap-cue` 的 owner/no-store/校验和限频；历史列表摘要增加 `recap_status`/`recap_variant`/`correction_mode`。
- [x] `Conversation.tsx` 结束态自动显示整理中并在 ready 后展示卡片入口；支持关闭稍后看、刷新后从历史找到同一结果；不阻塞挂断。
- [x] 自动化测试（`test_conversation_experience.py` 与 `conversation-experience-upgrade.spec.ts`）：隐藏时间线、低余额 lead、Qwen/Gemini 服务端收尾幂等、ElevenLabs `/connected` 与 wrap 过滤、挂断后异步生成、四类分级、上海时区日期、引用校验、重试与删除级联。
- [ ] 真实 10 分钟 live provider 通话人工验收与四类真机夹具核对（自动化测试已用可注入时钟/mock 验证逻辑）。

## Validation

```bash
backend/.venv/bin/python -B -m unittest backend.tests.test_conversation backend.tests.test_conversation_transcripts backend.tests.test_conversation_recap backend.tests.test_quota backend.tests.test_qwen_realtime backend.tests.test_gemini_live backend.tests.test_fish_audio -v
cd web && npm run lint
cd web && npm run build
cd web && npx playwright test conversation.spec.ts conversation-wrapup-recap.spec.ts qwen-conversation.spec.ts gemini-conversation.spec.ts fish-audio-conversation.spec.ts
```

时间相关测试用可注入时钟/缩短窗口，不实际等待 10 分钟；真实 10 分钟会话作为人工验收项记录。

## Review gates

- **No-countdown gate**：搜索 `Conversation.tsx` 与相关 CSS/测试，确认没有恢复可见 `timer`/倒计时文案/进度环。
- **Evidence gate**：对四类夹具逐个断言 payload 引用能在最终转录/场景中找到；任何虚构原句直接阻断。
- **Isolation gate**：结束接口响应时间不依赖文本模型；结算、租约释放、账户终止结果与无复盘功能时一致；重复事件不扣两次费。
- **Privacy gate**：复盘与日志不包含提示、译文或合成控制文本；删除文字后无法再取回复盘。

## Rollback

- 新表/列只增不删；可关闭自动复盘生成，保留手动重试或返回确定性的场景开麦卡。
- 收尾 cue 可单独按供应商关闭，但硬上限、挂断和复盘继续工作。
- 不改变额度/结算主逻辑，回滚无需迁移回退。

## Verification Record (2026-12-16)

- 后端定向单测：`122 passed`（含 `test_wrap_lead_connected_wrap_cue_and_filter`、`test_recap_tiers_shanghai_date_quote_verification_retry_and_delete_cascade` 及现有对话/配额/中继回归）。
- 前端校验与构建：`oxlint` 0 errors、`tsc -b` + `vite build` 通过，生成 `web/dist/sw.js`。
- Playwright E2E：9 个对话 spec 共 86 个用例全部通过，验证隐藏倒计时、240s wrap cue 触发与过滤、非阻塞挂断结算文案及异步 `pending -> ready` 自动展开卡片。
