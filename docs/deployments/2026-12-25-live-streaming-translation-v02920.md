# v0.29.20 - Live Streaming Conversation Translation (Plan B) - 20261225-151602

Date: 2026-12-25 15:16:02 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.19"}`
- Version: **0.29.19 -> 0.29.20** (`PATCH` bump)
- Work commit: `a29a399` (`feat(conversation): add relay sentence-level prefetch and streaming live translation`)
- Release commit: `e030a01` (`feat(release): ship v0.29.20 live streaming conversation translation`)
- Web release identity: `20261225-151602`; changelog label `2026-12-25 15:16:02` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-25T07:20:34.622511674Z` (`2026-12-25 15:20:34` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.20"}`
- Database schema migrations: None (reuses existing `conversation_translations` and `user_conversation_preferences` tables).

## Shipped changes

1. **后端新增按句抢跑与纯文本流式翻译管道（`backend/app/utils/conversation_translations.py`, `backend/app/utils/conversation_live_translation.py`, `backend/tests/test_live_translation.py`）**：
   - 新增 `STREAM_SYSTEM_PROMPT`、`MIN_PREFETCH_CHARS = 18`、`join_zh_segments`、`extract_prefetch_segment`（跳过 `Mr.`/`Dr.`/`e.g.`/小数与首字母缩写，兼容中英文句末标点）及 `stream_translate_segment`（经 `chat_completion_stream` 纯文本流式输出，`scene="conversation_translation"`），同时保留既有 `translate_items` 与 JSON REST 接口兼容。
   - 新增 `LiveTranslationPipeline`：在 AI 说话期间按句抢跑翻译前序完整句，回合收尾仅携带 `[Previous context]` 补翻尾部；流式输出按 `45ms / 6 字符` 节流，复用 `ConversationTranslation` 数据库缓存，内置 `Semaphore(2)`、用户级限流、单会话 120 段上限与全异常隔离，绝不阻塞或中断语音中继。
2. **三大语音中继接入实时译文推送与偏好同步（`backend/app/utils/gemini_duplex_relay.py`, `backend/app/utils/gemini_relay.py`, `backend/app/utils/qwen_relay.py`）**：
   - 连接时读取 `UserConversationPreference.translation_enabled` 初始状态（仅当 `admin_test is None` 时启用 `LiveTranslationPipeline`）。
   - `ready` 事件声明 `"live_translation": live_translator is not None`，支持 `translation_pref` 控制帧实时启停。
   - 挂载 `on_agent_delta`（`gemini_duplex_relay` 仅消费 `tr_type != "interim"` 的已定稿 `entry["final_text"]`）与 `on_agent_final`；通过非阻塞 `try_emit_translation`（`samples=0`，高水位优先丢弃中间 `streaming` 增量）下发译文事件，并在 `finally` 中 `await live_translator.close()`。
3. **前端流式渲染、自动兜底与开关回填（`web/src/lib/conversationTranslations.ts`, `web/src/lib/qwenConversation.ts`, `web/src/lib/conversation.ts`, `web/src/pages/Conversation.tsx`, `web/src/pages/Conversation.css`, `web/tests/live-translation-streaming.spec.ts`）**：
   - `TranslationEntry.status` 新增 `'streaming'`，对话气泡支持实时渐进展示与闪烁光标（兼容 `prefers-reduced-motion: reduce`）。
   - `qwenConversation` 与 `conversation` 透传 `onReadyMeta`、`onTranslation`、`supportsLiveTranslation` 与 `setTranslationEnabled`（仅在明确切换且 `supportsLiveTranslation && ready` 时发送 `translation_pref`，不在连接时自动下发）。
   - 对 WS 实时译文回合跳过重复 REST 调用并提供 `1800ms` 自动 REST 兜底；中途开启译文时同步发送 `translation_pref` 并立即通过 REST 回填历史已定稿气泡。

## Guarded Web + Backend deployment

Deployed via `deploy/release_v02920.py` (`umask 022`, `PATCH_FILES = ("app/config.py", "app/utils/conversation_translations.py", "app/utils/conversation_live_translation.py", "app/utils/gemini_duplex_relay.py", "app/utils/gemini_relay.py", "app/utils/qwen_relay.py")`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261225-151602`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261225-144328` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261225-144328`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261225-151602` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261225-151602`
- Previous image: `sha256:e1f4ae98f042f9b44365a992b111ebb254507c75f9d784146d18d87de7e63d27`
- Candidate image: `sha256:985d14e21440b20bf0c2204fe016a65f0d92252cf1c8c26722c17ab362e27639` (`easyspeak-api:achievements-20261225-151602`)
- Rollback image: `easyspeak-api:rollback-20261225-151602`
- Database backup: `10293634` bytes, SHA-256 `d63c34d8c24c8fe9f7a0fb1a483d4b327423acc13dd66001caba61a80e5026e9`
- Static permission audit (`PERMS_OK`) passed; symlinks verified (`backend -> releases/backend-20261225-151602`, `web -> releases/web-20261225-151602`, `web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`).
- Isolated `--network none` smoke (`v02920_release_smoke.py`): `SMOKE_OK v0.29.20` passed locally and on server.

## Artifact hashes

- `backend-patch.tar.gz` (`34271` bytes): `91c6234812e032a3e592797ff71ce9c77462ef46024b9123f2adef0deb656011`
- `web.tar.gz` (`4701461` bytes): `eaab2683c61e36c226e8db602ea974be0a0bebf05b6c27dc7b41a79e860a01a7`
- `manifest.json` (`23861` bytes): `493f424214119064a9a0981b4a5461031d9c46471eb812dd8824760961723013`
- `index.html` (`2994` bytes): `8009ab16de931ac6bd768b8a7524a68cc7a2cb650bd1643c78d77465c1d07e2a`
- `sw.js` (`16525` bytes): `003df33de32db22f208b5a192af2e88a1f8077bee4df0bd2406a0737665d8b80`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.20.zip` (`HTTP 200 OK`)
- Size: `4738201` bytes
- SHA-256: `b75af43d5a988c22cbbdbda8e90c85b039f11dee6d4946b8fb7707d48b66634c`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes auto-prefilled from `web/src/lib/changelog.ts` (`notes_source = "changelog_auto"`).
- Live `ota` preserved untouched at **`0.29.19`** (`published_at = 2026-12-25T07:15:55.361483+00:00`, confirmed via `GET /api/v1/app/release-notes` -> `current_version = "0.29.19"`).
- Administrator must review/edit release notes in Admin「系统设置 → 热更新发布」, preview the update modal, and click「正式发布热更新」.
- Restored local `web/dist` to Web/PWA build (`dist/sw.js` generated, `precache 208 entries`).

## Verification

- Backend unit tests (`test_live_translation.py`, `test_gemini_duplex_and_routing.py`, `test_conversation_experience.py`, `test_gemini_live.py`): `23/23` passed.
- `npm --prefix web run lint && npm --prefix web run build` -> exit `0` (`0 errors`).
- Playwright E2E: `tests/live-translation-streaming.spec.ts` (`3/3`), `tests/conversation-experience-upgrade.spec.ts` (`4/4`), `gemini-conversation.spec.ts` & `qwen-conversation.spec.ts` (Plan B scope `47/50`; 3 pre-existing copy-drift failures in `account-session-termination.spec.ts` untouched), `tests/changelog.spec.ts` (`104/104`).
- Local & remote smoke (`v02920_release_smoke.py`) -> `SMOKE_OK v0.29.20`.
- Live checks: `GET /api/v1/health` -> `{"status":"ok","version":"0.29.20"}`; `GET /` (`200`, SHA-256 matches `manifest.json`); `GET /sw.js` (`200`, SHA-256 matches `manifest.json`); `GET /api/v1/app/release-notes` -> `current_version: "0.29.19"`; `HEAD .../easyspeak-ota-0.29.20.zip` -> `200 OK` (`4738201` bytes).

## Rollback

```bash
ssh aliyun "python3 /home/zhangzhiwei/apps/easyspeak/release-uploads/20261225-151602/release_v02920.py rollback --release 20261225-151602 --folder /home/zhangzhiwei/apps/easyspeak/release-uploads/20261225-151602 --root /home/zhangzhiwei/apps/easyspeak"
```
