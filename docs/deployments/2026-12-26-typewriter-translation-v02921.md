# v0.29.21 - Adaptive Typewriter Live Translation & Fast Prefetch - 20261226-000528

Date: 2026-12-26 00:05:28 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.20"}`
- Version: **0.29.20 -> 0.29.21** (`PATCH` bump)
- Work commit: `a706c40` (`feat(conversation): add adaptive typewriter translation and fast final-sentence prefetch`)
- Release commit: `29f9ff8` (`feat(release): ship v0.29.21 adaptive typewriter live translation`)
- Web release identity: `20261226-000528`; changelog label `2026-12-26 00:05:28` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-25T23:43:37.802844485Z` (`2026-12-26 07:43:37` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.21"}`
- Database schema migrations: None (reuses existing `conversation_translations` and `user_conversation_preferences` tables).

## Shipped changes

1. **前端自适应逐字打字机与首字占位（`web/src/components/LiveTranslationText.tsx`, `web/src/pages/Conversation.tsx`, `web/src/pages/Conversation.css`, `web/tests/live-translation-streaming.spec.ts`）**：
   - 新增 `LiveTranslationText` 组件：按待吐字数动态调整吐字节奏（`<=8` 字 `28ms`、`<=20` 字 `20ms`、`<=40` 字 `13ms`、`>40` 字平滑加速追赶），按 Unicode 码点切片并在重译分叉时即时回退到最长公共前缀；兼容 `prefers-reduced-motion` 与后台标签页直显。
   - `ready` 到达时若打字机仍有余字未吐完，继续平滑播完再隐藏光标；实时译文可用且通话未结束时，AI 英文气泡出现即挂载译文光标占位（`.conversation-line__translation` 增加 `min-height: 1.5em` 防高度跳动）。
   - 对已 `final` 但仍停在 `streaming` 状态的译文行增加 `4500ms` REST 兜底定时器。
2. **后端无空格句末抢跑、安全子句切分与终稿去重（`backend/app/utils/conversation_translations.py`, `backend/app/utils/conversation_live_translation.py`, `backend/tests/test_live_translation.py`）**：
   - `MIN_PREFETCH_CHARS` 从 `18` 调整至 `12`，短尾问句也能抢跑；新增无尾随空格句末检测，问号/感叹号等结尾即时抢跑，不再空等尾部空格或回合结束事件。
   - 新增 `has_pending_unspaced_period` 及小数/缩写防误切保护（如 `"It costs 3."`、`"I met Dr."`），对无尾随空格句号增加 `120ms` 微防抖后抢跑；长句（`>=42` 字符）支持安全意群子句提前切分与 `join_zh_segments` 中文逗号智能去重衔接。
   - 流式推送默认节流收紧为 `25ms / 3 字符` 且首片立发；回合收尾时若尾部为空或仅剩标点，零重复 LLM 调用秒回 `ready` 并写库缓存。
3. **三大语音中继连接池预热（`backend/app/utils/provider.py`, `backend/app/utils/gemini_duplex_relay.py`, `backend/app/utils/gemini_relay.py`, `backend/app/utils/qwen_relay.py`）**：
   - 新增 `prewarm_provider_connection`（跳过 `localhost`/`127.0.0.1`/`testserver`/`.invalid`/`.test`，不写 `AICallLog`，异常完全隔离），在三大中继 `ready` 且译文开启（或中途开启 `set_enabled(True)`）时异步预热翻译供应商 HTTP/TLS 连接池，消除首句冷启动毛刺。

## Guarded Web + Backend deployment

Deployed via `deploy/release_v02921.py` (`umask 022`, `PATCH_FILES = ("app/config.py", "app/utils/provider.py", "app/utils/conversation_translations.py", "app/utils/conversation_live_translation.py", "app/utils/gemini_duplex_relay.py", "app/utils/gemini_relay.py", "app/utils/qwen_relay.py")`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261226-000528`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261225-151602` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261225-151602`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261226-000528` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261226-000528`
- Previous image: `sha256:985d14e21440b20bf0c2204fe016a65f0d92252cf1c8c26722c17ab362e27639`
- Candidate image: `sha256:2c2f7709252648bb2d45ad1dbcc62bd02a0ff6a83db53376bc04398a41b29b71` (`easyspeak-api:achievements-20261226-000528`)
- Rollback image: `easyspeak-api:rollback-20261226-000528`
- Database backup: `10517850` bytes, SHA-256 `054c241f17168e87ae6f0c722e4400dccf3037dd96524613b6eecf855267f633`
- Static permission audit (`PERMS_OK`) passed; symlinks verified (`backend -> releases/backend-20261226-000528`, `web -> releases/web-20261226-000528`, `web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`).
- Isolated `--network none` smoke (`v02921_release_smoke.py`): `SMOKE_OK v0.29.21` passed locally and on server.

## Artifact hashes

- `backend-patch.tar.gz` (`50475` bytes): `3693869b1d4a14d79427479631143e33edb141c37dfd10d760ea43893b2ce653`
- `web.tar.gz` (`4702747` bytes): `6a4a8f914fa446d2c4227c8b78dbd1d674193cfd2e7d486fe495db5efe5d8bd5`
- `manifest.json` (`23958` bytes): `a5a1fc5c58ec93a6063cc3bdc64ec9c7d4966fa0b47904916a99fe176e2ced80`
- `index.html` (`2994` bytes): `8da620809f4b85891ed5aff6351565d7a11b825d52beb1431e94bb8978ce19da`
- `sw.js` (`16525` bytes): `c391303532dbd1f29368e2bbed861c0c8f91dcd92d579dbef8727f23e2e5e1a1`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.21.zip` (`HTTP 200 OK`)
- Size: `4739206` bytes
- SHA-256: `3afbdc0513dcd624f002468f4a0e8d9cb08eed7481d3c0634982c623ca0fc473`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes auto-prefilled from `web/src/lib/changelog.ts` (`notes_source = "changelog_auto"`).
- Live `ota` preserved untouched at **`0.29.20`** (`published_at = 2026-12-25T07:41:25.130529+00:00`, confirmed via `GET /api/v1/app/release-notes` -> `current_version = "0.29.20"`).
- Administrator must review/edit release notes in Admin「系统设置 → 热更新发布」, preview the update modal, and click「正式发布热更新」.
- Restored local `web/dist` to Web/PWA build (`dist/sw.js` generated, `precache 208 entries`).

## Verification

- Backend unit tests (`test_live_translation.py`, `test_gemini_duplex_and_routing.py`, `test_conversation_experience.py`, `test_gemini_live.py`): `26/26` passed.
- `npm --prefix web run lint && npm --prefix web run build` -> exit `0` (`0 errors`, `sw.js` includes `/api/v1/conversation/` `NetworkOnly` with `cache: "no-store"`).
- Playwright E2E: `tests/live-translation-streaming.spec.ts` (`4/4`), `tests/conversation-experience-upgrade.spec.ts` (`4/4`), `tests/changelog.spec.ts` (`105/105`).
- Local & remote smoke (`v02921_release_smoke.py`) -> `SMOKE_OK v0.29.21`.
- Live checks: `GET /api/v1/health` -> `{"status":"ok","version":"0.29.21"}`; `GET /` (`200`, SHA-256 matches `manifest.json`); `GET /sw.js` (`200`, SHA-256 matches `manifest.json`); `GET /api/v1/app/release-notes` -> `current_version: "0.29.20"`; `HEAD .../easyspeak-ota-0.29.21.zip` -> `200 OK` (`4739206` bytes).

## Rollback

```bash
ssh aliyun "python3 /home/zhangzhiwei/apps/easyspeak/release-uploads/20261226-000528/release_v02921.py rollback --release 20261226-000528 --folder /home/zhangzhiwei/apps/easyspeak/release-uploads/20261226-000528 --root /home/zhangzhiwei"
```
