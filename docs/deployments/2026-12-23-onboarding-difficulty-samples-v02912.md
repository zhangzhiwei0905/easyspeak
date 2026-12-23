# v0.29.12 - Onboarding Difficulty Assessment Samples - 20261223-233739

Date: 2026-12-23 23:37:39 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.11"}`
- Version: **0.29.11 -> 0.29.12** (`PATCH` bump)
- Work commit: `dba801a` (`feat(onboarding): simplify and stratify registration difficulty assessment samples`)
- Release commit: `81dc43d` (`feat(release): ship v0.29.12 onboarding difficulty assessment samples`)
- Web release identity: `20261223-233739`; changelog label `2026-12-23 23:37:39` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-23T15:42:00.469376817Z` (`2026-12-23 23:42:00` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.12"}`

## Shipped changes

1. **新用户注册难度评估内容重构 (`web/src/components/OnboardingModal.tsx`, `web/tests/audio-email-difficulty.spec.ts`)**:
   - 将第 2 步默认试读主题由 `drama`（「追剧聊剧情」）切换为 `daily`（「日常生活」），保留 `work`（「职场会议」），贴近最高频日常沟通场景，降低新用户初次测评的门槛与劝退感。
   - 重写两个主题下 `A1–A2` 初级、`B1–B2` 中级、`C1–C2` 高级三档的全部短语、例句与参考词汇，使句长、词汇与地道度清晰逐级递增，修正此前初级偏难（如原初级出现 `on the same page` / 长从句）与中高级难度倒挂（如原中级 `suspend disbelief` 难于高级 `live up to the hype`）问题。
   - 补充 `audio-email-difficulty.spec.ts` 对默认「日常生活」标签及两个主题新例句的 E2E 校验。

## Guarded Web + Config-only Backend deployment

Deployed via `deploy/release_web_progress.py` (`umask 022`, `PATCH_FILES = ("app/config.py",)`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261223-233739`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261223-231346` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261223-231346`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261223-233739` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261223-233739`
- Previous image: `sha256:bef234380d843c16e82b39b67e8297acc6e483a2c175b5f7497d56d1e605649a`
- Candidate image: `sha256:959fa18eefc06f6bd1aa5b683083ed74bcc48cf6128dba4c435f7810398f3118` (`easyspeak-api:achievements-20261223-233739`)
- Rollback image: `easyspeak-api:rollback-20261223-233739`
- Database backup: `9411201` bytes, SHA-256 `81a7a8e8187508800a9c6ba6cf73cbdbae304df5a46d0b9d99c8c21d481193a7`
- Isolated `--network none` smoke (`checkin_release_smoke.py`): passed locally and in candidate container (`"checkin_table": true`, `"production_database_touched": false`).
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Artifact hashes

- `backend-patch.tar.gz` (`4381` bytes): `139c63b0241afc4e4635a02c6edd9f86ce16c085f5e224576a621d7c3834b9ab`
- `web.tar.gz` (`4689116` bytes): `d3df3cfb72feec636b2fc9d442c885a2fdfd310bee69cdbadd06b7edcfb7e6c1`
- `manifest.json` (`23112` bytes): `c6d87643a81f54618f3dcf4431225a8d10277df8082dc1ee7164b4691a49abf2`
- `index.html` (`2994` bytes): `874976555f8d394fd7c4aa7e93370f6a699e3b7167e02bafc8a6209bf510d9db`
- `sw.js` (`16422` bytes): `52d21a729bb617d6588eee7a7a847e64320c8772c13be1e62fb1ebe04f810ed1`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.12.zip`
- Size: `4724374` bytes
- SHA-256: `800b1058b771d0580e9494a7340abf7f3c88d6db68867a6dc6e79963dec59020`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes source: **`changelog_auto`** (automatically pre-filled from `web/src/lib/changelog.ts`).
- Live `ota` preserved untouched at **`0.29.11`** (`GET /api/v1/app/release-notes` -> `current_version = "0.29.11"`).
- Restored local `web/dist` to Web/PWA build.

## Verification

- Pre-release gates:
  - `cd web && npm run lint && npm run build` -> passed (0 errors; `173ms` lint, `352ms` build).
  - Deploy unit suite (`test_release_*.py` & `test_publish_ota.py`) -> `99/99 + 6/6 passed`.
  - Local & remote isolated smoke (`checkin_release_smoke.py`) -> passed.
  - Playwright E2E (`tests/changelog.spec.ts`, `tests/audio-email-difficulty.spec.ts`, `tests/trial-lesson.spec.ts`) -> `103/103 passed (16.5s)`.
- Live production checks:
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.12"}`.
  - `GET /` (`2994` bytes) and `GET /sw.js` (`16422` bytes) -> `200`, SHA-256 matched `manifest.json`.
  - `HEAD https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk` -> `200` (`9401090` bytes).
  - `GET https://easyspeak.amazingzz.xyz/api/v1/app/release-notes` -> `200`, `current_version = "0.29.11"` (live OTA untouched).

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，核对/修改自动预填的 `0.29.12` 更新说明、预览弹窗并点击「**正式发布热更新**」，推送给移动端 App 用户。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261223-233739
umask 022
python3 release_web_progress.py rollback \
  --release 20261223-233739 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
