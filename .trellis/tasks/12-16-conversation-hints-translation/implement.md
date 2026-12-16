# 提示与 AI 译文执行计划

## Order

1. 后端提示 API、默认供应商调用、严格校验与兜底
2. 客户端预取/缓存/取消与提示弹层
3. 译文缓存/API 与偏好开关
4. 对话页与历史页译文 UI
5. 性能、失败与无污染回归

## Checklist

- [x] 新建提示 schema/HintSet 校验与 `POST /conversation/sessions/{id}/hints`；限制 owner、active/刚结束窗口、消息数/字符数、exclude 与限频。
- [x] 使用 `resolve_provider(db)` + `chat_completion(...)` 实现提示生成；4s 超时，非法输出直接转 fallback；不记录转录/提示内容。
- [x] 在会话 bootstrap 或场景预览中提供安全的 `hint_fallback`（不暴露内部提示词）；覆盖自由对话和场景实战。
- [x] 新增 `conversationHints.ts`：AI final 触发 200ms 预取、6 锚点 LRU、in-flight 去重、AbortController、会话切换/挂断清理；确保点击同步读缓存。
- [x] 在 `Conversation.tsx` 接入“提示”按钮和 `ConversationHintSheet`，实现即时兜底、后台替换、换一个、可访问性与小屏布局（360px 已测）；验证不会结束通话或修改转录。
- [x] 新增 `conversation_translations` 迁移与翻译 API；限制每次 ≤8 条、单条 >1200 字符返回 `status="too_long"`、owner 校验、缓存唯一键、默认文本供应商批量调用、严格解析与稳定失败状态。
- [x] 对话页右上角增加 AI 译文 switch（与历史按钮共存），接入现有偏好 API 的 `translation_enabled`/`show_translation_toggle`；开启批量翻译当前 AI 最终行，新 final 自动排队，关闭隐藏并停止新请求。
- [x] `ConversationHistory.tsx` 详情页接入同一翻译开关与按需批量翻译可见 AI 消息；处理历史切页/卸载取消与重试。
- [x] UI：AI 最终消息下方展示译文、加载与失败重试；不显示在用户消息、不朗读、不写入转录或复盘。
- [x] 补测试（`backend/tests/test_conversation_experience.py` 与 `web/tests/conversation-experience-upgrade.spec.ts`）：提示 <100ms 打开、200ms 预取/换一个/不污染上下文；翻译开关持久化/缓存/批量/超长/部分失败/历史页；360px 布局断言。
- [x] 在 mocked E2E 与后端单测断言网络请求与界面转录均不包含提示词、不写入语音上游、不调用额外语音供应商。

## Validation

```bash
backend/.venv/bin/python -B -m unittest backend.tests.test_conversation backend.tests.test_conversation_preferences backend.tests.test_conversation_hints_translation -v
cd web && npm run lint
cd web && npm run build
cd web && npx playwright test conversation.spec.ts conversation-topic.spec.ts conversation-hints-translation.spec.ts
```

## Review gates

- **Latency gate**：用 mocked 3s 延迟模型测试“点击后首帧有内容”，不得出现 spinner 阻塞或等待模型后才打开弹层。
- **Isolation gate**：断言提示与译文不会改变 `transcript`、请求体中的语音会话上下文、复盘输入或额度。
- **Provider gate**：确认只通过 `resolve_provider(db)` 获取文本模型；没有写死厂商/模型密钥；失败不走语音供应商。
- **Cost gate**：预取只在 AI 最终问题后触发，翻译只在开关开启且消息最终可见时触发，重复访问命中缓存；达到限频时有兜底。

## Rollback

- 提示功能可用服务端配置关闭，关闭后客户端仍渲染本地 `hint_fallback`，不影响对话。
- 翻译入口可按偏好显示开关关闭/隐藏；后端缓存表可保留，回滚不删数据。
- 任意文本接口故障都不修改现有会话与计费状态。

## Verification Record (2026-12-16)

- 后端定向单测：`122 passed`（含 `test_hints_cache_refresh_and_fallback`、`test_translations_batch_cache_too_long_and_partial_failure`）。
- 前端校验与构建：`oxlint` 0 errors、`tsc -b` + `vite build` 通过，生成 `web/dist/sw.js`。
- Playwright E2E：`conversation-experience-upgrade.spec.ts` 验证 `<100ms` 打开提示、200ms 防抖预取、换一个、`360x800` 视口无遮挡、`AI 译文` 仅翻译 AI 最终行及历史详情翻译全部通过。
