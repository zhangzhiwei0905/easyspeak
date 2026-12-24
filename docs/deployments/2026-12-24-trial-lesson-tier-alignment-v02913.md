# v0.29.13 - Trial Lesson Phrase Tier Alignment - 20261224-090026

Date: 2026-12-24 09:00:26 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.12"}`
- Version: **0.29.12 -> 0.29.13** (`PATCH` bump)
- Work commit: `26a8d2e` (`feat(trial): align intermediate and advanced trial lesson phrases with onboarding tiers`)
- Release commit: `e8a9e01` (`feat(release): ship v0.29.13 trial lesson phrase tier alignment`)
- Web release identity: `20261224-090026`; changelog label `2026-12-24 09:00:26` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-24T01:05:57.418441271Z` (`2026-12-24 09:05:57` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.13"}`

## Shipped changes

1. **新用户「新手体验课」中高级内容与注册难度评估对齐 (`web/src/lib/trialData.ts`, `web/tests/trial-lesson.spec.ts`)**:
   - 初级（A1–A2）保留 `How much is it?`、`Can I get…?`、`I'm just looking.`。
   - 中级（B1–B2）将与评估页重复的 `catch up` 替换为 `call it a day`（今天就到这儿；收工），与 `grab a coffee`、`run late` 组成完整日常场景。
   - 高级（C1–C2）将偏中级的 `touch base` 和已归入评估页中级的 `on the same page` 升级为 `cut to the chase`（直奔主题；少绕弯子）与 `bite the bullet`（硬着头皮去做；咬牙面对），与 `a ballpark figure` 保持统一 C1–C2 梯度且全档位与评估页零重复。
   - 补充 `trial-lesson.spec.ts` 对三档体验课目标短语及拼写词块池有效性的校验测试。

## Guarded Web + Config-only Backend deployment

Deployed via `deploy/release_web_progress.py` (`umask 022`, `PATCH_FILES = ("app/config.py",)`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261224-090026`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261223-233739` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261223-233739`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261224-090026` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261224-090026`
- Previous image: `sha256:959fa18eefc06f6bd1aa5b683083ed74bcc48cf6128dba4c435f7810398f3118`
- Candidate image: `sha256:35a8327573c5bc6981fd6d9deb419535c98fa919748c3cdf638e2d7b0219f028` (`easyspeak-api:achievements-20261224-090026`)
- Rollback image: `easyspeak-api:rollback-20261224-090026`
- Database backup: `9493431` bytes, SHA-256 `9b439de941acd5ba922d5a92f726841b182567dfb640be372aaea61ae4f7705c`
- Isolated `--network none` smoke (`checkin_release_smoke.py`): passed locally and in candidate container (`"checkin_table": true`, `"production_database_touched": false`).
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Artifact hashes

- `backend-patch.tar.gz` (`4382` bytes): `eab3310da24cca2e8e3574bf5615baba8c190fbbaf3574f6985eb30cda0fb2b6`
- `web.tar.gz` (`4689396` bytes): `91106d22311f565bfc405791ab64abfc558af2eeca011845f0f860adb5f90380`
- `manifest.json` (`23112` bytes): `6cddd14272cf9252872b3be7ac2e1503a3b6de28f847865d5db35b0b4e726490`
- `index.html` (`2994` bytes): `3546bd168738a8ac56fd2390ef672bc42fd59f0a218ca05682657109e68d64bb`
- `sw.js` (`16422` bytes): `e761372f5a0ff97a56d4888c1d31e5769ecf3ec286a661cf7d66fc263bfc80f9`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.13.zip`
- Size: `4724540` bytes
- SHA-256: `78d0c58cbac4815c78c2ce371f7c34506e13e5b8fc336c1568a06dc369eaa753`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes source: **`changelog_auto`** (automatically pre-filled from `web/src/lib/changelog.ts`).
- Live `ota` preserved untouched at **`0.29.11`** (`GET /api/v1/app/release-notes` -> `current_version = "0.29.11"`).
- Restored local `web/dist` to Web/PWA build.

## Verification

- Pre-release gates:
  - `cd web && npm run lint && npm run build` -> passed (0 errors; `183ms` lint, `414ms` build).
  - Deploy unit suite (`test_release_*.py` & `test_publish_ota.py`) -> `99/99 + 6/6 passed`.
  - Local & remote isolated smoke (`checkin_release_smoke.py`) -> passed.
  - Playwright E2E (`tests/changelog.spec.ts`, `tests/trial-lesson.spec.ts`, `tests/audio-email-difficulty.spec.ts`) -> `105/105 passed (16.9s)`.
- Live production checks:
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.13"}`.
  - `GET /` (`2994` bytes) and `GET /sw.js` (`16422` bytes) -> `200`, SHA-256 matched `manifest.json`.
  - `HEAD https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk` -> `200` (`9401090` bytes).
  - `GET https://easyspeak.amazingzz.xyz/api/v1/app/release-notes` -> `200`, `current_version = "0.29.11"` (live OTA untouched).

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，核对/修改自动预填的 `0.29.13` 更新说明（本次包也已包含 `0.29.12` 的注册评估内容优化）、预览弹窗并点击「**正式发布热更新**」，推送给移动端 App 用户。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261224-090026
umask 022
python3 release_web_progress.py rollback \
  --release 20261224-090026 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
