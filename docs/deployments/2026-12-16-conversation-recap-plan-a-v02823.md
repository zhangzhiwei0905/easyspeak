# v0.28.23 - Dual-Layer Conversation Recap, Spoken Upgrades, and Poster Fixes - 20261216-193759

Date: 2026-12-16 19:37:59 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.22"}`
- Version: **0.28.22 -> 0.28.23** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `d99caad` (`d99caad6673afefee080a087f4cd9f18c43359ff`)
- Web release identity: `20261216-193759`; changelog label `2026-12-16 19:37:59` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-16T11:55:02.995830106Z` (`2026-12-16 19:55:02` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.23"}`

## Shipped changes

- **Plan A dual-layer recap backend & v2 auto-upgrade (`backend/app/models/conversation_experience.py`, `backend/app/utils/conversation_recap.py`, `backend/tests/test_conversation_experience.py`)**:
  - Bumped `RECAP_PAYLOAD_VERSION` / `ConversationRecap.payload_version` default to `2`.
  - Updated recap generation (`SYSTEM_PROMPT`, `messages[-96:]`, `16_000` char transcript cap, `max_tokens=1800`, `timeout=25.0`), single-turn subsequence `_locate_user_span`, relaxed `validate_model_payload` (supporting `summary_zh`, `headline`, up to `6` `upgrades[]`, `2–4` `vocab[]`, `next_try`, and legacy `coach`/`light` compatibility), and non-null `build_open_mic_payload` (`headline`, `summary_zh`, `vocab`, `next_try`).
  - Updated `recap_state` compatibility to `(1, 2)` and extended `create_missing_recaps()` to automatically re-queue up to `10` existing `ready` rows with `payload_version < 2` back to `pending` ordered by `ended_at.desc()`.
- **Plan A inline structured debrief & `1080×1350` essence poster (`web/src/types/api.ts`, `web/src/lib/recapCard/{model,draw}.ts`, `web/src/components/ConversationRecapEntry.{tsx,css}`, `web/src/pages/Conversation.{tsx,css}`, `web/tests/conversation-experience-upgrade.spec.ts`)**:
  - Replaced auto-popped post-call modal interruption with an inline expandable Plan A debrief panel showing `话题脉络总结` (`summary_zh`), expandable `你的原话 → 地道升级` pairs with `SpeakButton`, `本场实用词汇 / 追问词` (`vocab[]`), `下次进阶复述` (`next_try`), and the manual `查看今日复盘卡` CTA opening the `1080×1350` essence poster (`Top 2` strikethrough -> natural expression cards + vocabulary ribbon).
  - Fixed `open_mic` legacy `headline: null` crashes and `{en, zh}` `topic` theme `[object Object]` rendering via `formatRecapTheme` and `resolveRecapHeadline`.
- **Release metadata & guarded deploy tooling (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `deploy/release_v02823.py`, `deploy/release_v02823_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.23`, prepended `0.28.23` release notes to `APP_CHANGELOG` and `changelog.spec.ts`, and added the 3-file guarded patch script (`app/config.py`, `app/models/conversation_experience.py`, `app/utils/conversation_recap.py`) and `--network none` offline SQLite smoke check.

## Guarded Web + Backend deployment

`deploy/release_v02823.py` deployed the 3-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving server `.env`, database data, and unrelated local files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261216-193759`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261216-184913` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261216-184913`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261216-193759` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261216-193759`
- Candidate image: `sha256:1996f865de55702db5b80a97d65ee6a2979267be1b00d98bcc83d6e407c66b81` (`easyspeak-api:achievements-20261216-193759`)
- Rollback image: `sha256:70da6467338c141431021602609d53519446ffd606f8eacadc2d526d550369b9` (`easyspeak-api:rollback-20261216-193759`)
- Database backup: `5501613` bytes, SHA-256 `85d2c2ac7ec4db0bfae10c6a6c474f6b9137c6c64c8171830f11255363b4ffc5`
- Verified staged Web permissions (`BAD_DIRS=0`, `BAD_FILES=0`) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Live PostgreSQL `v2` auto-upgrade verification

Verified inside `easyspeak-api-1` after container activation (`11:55:02Z`):

- Background `recap_loop` queued existing `v1` recaps at `2026-12-16T11:55:06.189773` and regenerated session `5ed31f85-e3fc-4694-9ed0-3cbe7df0c72f` (user tail `8678`) at `2026-12-16T11:56:44.414261`:
  - `status = "ready"`, `payload_version = 2`, `variant = "full"`, `error_code = null`, `model = "gpt-6.2-sol"`
  - `summary_zh` populated, `upgrades_count = 6`, `vocab_count = 4`, non-empty `headline` and `next_try`.
- Observed `conversation_recaps` group counts at `11:56:48Z`: `[(1, 'pending', 'open_mic', 6), (1, 'pending', 'light', 2), (1, 'pending', 'full', 5), (1, 'ready', 'light', 3), (1, 'ready', 'open_mic', 8), (1, 'ready', 'full', 5), (2, 'ready', 'open_mic', 5), (2, 'ready', 'full', 2)]` while remaining `v1` rows continued upgrading asynchronously.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.21` until the administrator fills user-facing release notes and publishes in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.23.zip`
- Remote upload via `deploy/publish_ota.py ota --version 0.28.23 --min-native-version 0.28.2 --min-native-build 8 --skip-build`
- Size: `4628713` bytes
- SHA-256: `9700c894043080623c87214c1b816c885eac97cb39dab6608ee82d071d3265a1`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.21` (`pending_ota.version = "0.28.23"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`187` precache entries, `6840.19 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `13928` bytes) SHA-256: `870876593d2de012e52f4467ba6b6d93e76769b766ea4875bf865ee9e0598f13`
- Web archive (`web.tar.gz`, `4604456` bytes) SHA-256: `5403e8e91d1acf423979fe694d91bc4c8b5b5c3c80781ccb472be9d25ead429f`
- Release `manifest.json` (`21335` bytes) SHA-256: `120073a6457b2c6289746b3f68740815ec8a713b8a0ec7113ed5982f5ef15809`
- Public `index.html` (`3052` bytes) SHA-256: `7f32c167be5de99c89fca75a1dd0976b7170403661057332a063dc545dff93eb`
- Public `sw.js` (`15429` bytes) SHA-256: `3afbc4a2dd8a94e420b0d9a105e5792f1a30bf9f70b6654788e2fbff4c417201`
- Staged OTA archive (`easyspeak-ota-0.28.23.zip`, `4628713` bytes) SHA-256: `9700c894043080623c87214c1b816c885eac97cb39dab6608ee82d071d3265a1`

## Verification

- Backend conversation suite (`test_conversation`, `test_conversation_scenario`, `test_quota`, `test_qwen_realtime`, `test_gemini_live`, `test_fish_audio`, `test_conversation_experience`): **122 passed** (`32.304s`).
- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99 passed** (`1.994s`).
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02823_smoke.py`): passed (`{"status": "ok", "version": "0.28.23", "health": {"status": "ok", "version": "0.28.23"}, "v2_open_mic_non_null_headline": true, "v2_auto_upgrade_scheduled": true, "v2_plan_a_validated": true, "production_database_touched": false}`).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): passed (`0` errors, `7` pre-existing warnings; `187` Workbox precache entries, `6840.19 KiB`).
- Playwright E2E (`tests/conversation.spec.ts`, `tests/conversation-experience-upgrade.spec.ts`, `tests/changelog.spec.ts`): **107 passed** (`51.2s`, `0` failed; `late token cannot start a session after navigate` also verified isolated `1 passed` in `2.6s`).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.23"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`15429` bytes) -> `200`, SHA-256 matched local `web/dist`
  - `GET /downloads/ota/easyspeak-ota-0.28.23.zip` -> `200`, `4628713` bytes, SHA-256 `9700c894043080623c87214c1b816c885eac97cb39dab6608ee82d071d3265a1` matched `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.21"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

1. Verify Web behavior on `https://easyspeak.amazingzz.xyz` (`/settings`, `/conversation`, `/conversation/history`), including user `8678`'s upgraded `v2` debrief panel and `1080×1350` essence poster.
2. When ready to roll out to mobile users, open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), enter user-facing release notes for `0.28.23`, preview the update dialog, and click **正式发布热更新**.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261216-193759
umask 022
python3 release_v02823.py rollback \
  --release 20261216-193759 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
