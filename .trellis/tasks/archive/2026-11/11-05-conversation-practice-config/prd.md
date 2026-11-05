# 口语转写与智能体配置

## Goal

让自由口语练习中的用户转写清楚可见，并形成可直接粘贴到 ElevenLabs
Agent 的系统提示词。

## Requirements

- 保持用户和 AI 消息的角色、更新和顺序。
- Agent 允许开放式日常英语闲聊，主动追问但不把对话变成考试。
- 纠错采用轻量方式：优先保证交流，再给一句自然表达和简短说明。
- 记录保存和会话上限按现有项目设置执行，不在前端承诺供应商留存策略。

## Acceptance Criteria

- [x] 已有转写测试继续通过，并覆盖用户消息展示。
- [x] 系统提示词包含角色、语言、纠错、话题和结束行为。
- [x] 明确需要在 ElevenLabs 控制台配置的 Agent 选项。

## Verification

- `web/tests/conversation.spec.ts` passed, including 360–1920px layouts.
- User and agent messages with the same numeric event ID remain separate.
- Operator prompt: `docs/elevenlabs-conversation-prompt.md`.
- No changes to the live Agent or paid microphone session were made. Physical
  speech recognition, interruption and native audio still require device QA.
