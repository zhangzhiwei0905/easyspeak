# v0.29.5 - Full Admin Voice Prompt Manager & Duplex Brevity Defaults - 20261222-153714

Date: 2026-12-22 15:37:14 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.4"}`
- Version: **0.29.4 -> 0.29.5** (`PATCH` bump)
- Work commit: `3dd8bab` (`feat(voice,admin): expose all duplex/live prompts in admin UI and tighten brevity defaults`)
- Release commit: `0358767` (`feat(release): ship v0.29.5 admin voice prompt manager and duplex brevity defaults`)
- Web release identity: `20261222-153714`; changelog label `2026-12-22 15:37:14` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-22T07:54:03.462906743Z` (`2026-12-22 15:54:03` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.5"}`

## Shipped changes

1. **全量语音对话提示词集中管理与独立全双工提示词 (`conversation_prompts.py`, `conversation_provider.py`, `conversation_policy.py`, `conversation_scenario.py`, `conversation.py`, `gemini_relay.py`, `gemini_duplex_relay.py`, `admin.py`)**:
   - 抽离 15 项可配置对话提示词（核心模型 `gemini_duplex_system_prompt` / `gemini_system_prompt`、篇幅与对话规则 `output_rules` / `coach_rules` / `immersive_rules` / `roleplay_rules` / `hint_rules` / `wrap_rules`、三级难度适配与 4 项开场白模板）。
   - 将全双工 `gemini-live-duplex-1` 基础提示词与 `gemini-live-1` 拆分独立配置；新增原子校验保存接口 `PUT /api/v1/admin/conversation/prompts`，并保持原有 `PUT /api/v1/admin/conversation/gemini-prompt` 与 `gemini_system_prompt*` 字段兼容。
   - `opening_topic` 使用安全 `.replace()` 替换 `{theme_en}` 与 `{cefr}`，避免管理员编辑花括号导致异常；全双工在线试测默认读取 `gemini_duplex_system_prompt`。
2. **后台「语音对话」全量提示词管理界面 (`ConversationSettingsPanel.tsx`, `admin.css`, `types/api.ts`)**:
   - 在「系统设置 → 语音对话」置顶高亮 `Gemini Live Duplex 1（全双工）基础提示词`，支持分组筛选、单条/批量保存与还原默认、字符数校验。
   - 新增「完整拼接效果预览」，可切换模型 / 对话模式 / 纠错模式 / 用户水平实时预览包含未保存草稿的完整 `system_instruction` 与长度；全双工在线试测自动透传全双工提示词草稿。
3. **默认提示词篇幅收紧与稳定性修复 (`conversation_prompts.py`, `gemini_relay.py`)**:
   - 严格限制单轮口语回复为 1–2 句短句、≤25–30 英文词（约 5–8 秒），简短回应 + 单个短问题后立即停止；用户要求少说时立即压至 1 句 ≤15 词。
   - 补充静音防脑补规则（无清晰语音时保持沉默等待，禁止自问自答）。
   - 强化中英文切换规则（用户说 `"in English"` 时必须从第一个词切回英文）。

## Guarded Web + Backend deployment

Deployed via `deploy/release_voice_prompts_v0295.py` (`umask 022`, 9-file `PATCH_FILES` allowlist):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261222-153714`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261222-104939` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261222-104939`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261222-153714` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261222-153714`
- Previous image: `sha256:b8888201ba5bb86272c6877649ed5dd5bb5cbc5119dfe29448aed9ecea126bbe`
- Candidate image: `sha256:e6aa072f996c4c8bc134b17622ea27c6d1cbf6dcbd67596e08f6fdadb6227837` (`easyspeak-api:achievements-20261222-153714`)
- Rollback image: `easyspeak-api:rollback-20261222-153714`
- Database backup: `8566342` bytes, SHA-256 `8ebdc6263339946807321815daca4043657d70954626838ef3a2316612709687`
- Isolated `--network none` smoke (`voice_prompts_v0295_release_smoke.py`): `SMOKE_OK v0.29.5` passed (local and remote container).
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Artifact hashes

- `backend-patch.tar.gz` (`81254` bytes): `41c2e8c3da7f2ce8d83c57e0dfe0e0e33838daea68a90b7e5cd4419900f2e9e6`
- `web.tar.gz` (`4674395` bytes): `b9f4d8d8c76e2e93fea9781e9f7a9a8e7851a6bde8b586e56ba3312a7a3f9104`
- `manifest.json` (`23847` bytes): `4797c22dfb22a88240e6439ee7f0007af9286614991cb341b1d268b1e1594eb9`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.5.zip`
- Size: `4710920` bytes
- SHA-256: `16a4d718cc0baaad8810e52ef3880c050fa95dcf680f99221bfd16d8560c6266`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live `ota` preserved at **`0.29.4`** (`GET /api/v1/app/release-notes` -> `200`, `current_version = "0.29.4"`).
- Restored local `web/dist` to Web/PWA build (`205` precache entries, `7115.08 KiB`).

## Verification

- Pre-release gates:
  - Local isolated smoke (`voice_prompts_v0295_release_smoke.py`) -> `SMOKE_OK v0.29.5`.
  - Backend pytest (`test_admin_voice_test.py`, `test_gemini_duplex_and_routing.py`, `test_gemini_live.py`, `test_conversation_experience.py`) -> `23 passed`.
  - Note: `tests/test_qwen_realtime.py::test_provider_policy_enforces_admin_active_provider_only` has a pre-existing assertion mismatch (`full_duplex` / `is_override` added earlier), unrelated to this release.
  - `cd web && npm run lint && npm run build` -> passed (0 errors, `402ms`).
  - `cd web && npx playwright test tests/changelog.spec.ts tests/gemini-conversation.spec.ts` -> `93 passed (10.3s)`.
- Live production checks:
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.5"}`.
  - `GET /` (`2986` bytes, SHA-256 `af6dd85ad85bf26036c1397857ebcb938336ce7b198b65d759b549a512bf5a80`) and `GET /sw.js` (`16363` bytes, SHA-256 `fb8c3750c824b9fad3dfe73117fb957a3c77cf5226c8e452d58b715715eef8b6`) matched `manifest.json`.
  - `GET http://127.0.0.1:8000/api/v1/admin/conversation/config` -> `provider: "gemini"`, `prompt_count: 15`, `first_key: "gemini_duplex_system_prompt"`, `duplex_custom: false`, `gemini_ready: true`, `duplex_ready: true`.
  - `GET https://easyspeak.amazingzz.xyz/api/v1/app/release-notes` -> `current_version = "0.29.4"` (live OTA untouched).

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，填写 `0.29.5` 面向用户的更新说明、预览弹窗并点击「**正式发布热更新**」，推送给移动端用户。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261222-153714
umask 022
python3 release_voice_prompts_v0295.py rollback \
  --release 20261222-153714 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
