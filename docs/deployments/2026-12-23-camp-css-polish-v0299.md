# v0.29.9 - Camp Mobile Ad Layout & Check-in Confetti Layering - 20261223-120229

Date: 2026-12-23 12:02:29 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.8"}`
- Version: **0.29.8 -> 0.29.9** (`PATCH` bump)
- Work commit: `261f566` (`fix(camp,ui): prevent mobile plane/close overlap and layer checkin confetti above cards`)
- Release commit: `56ad927` (`feat(release): ship v0.29.9 camp mobile ad layout and checkin confetti layering`)
- Web release identity: `20261223-120229`; changelog label `2026-12-23 12:02:29` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-23T06:06:13.856110125Z` (`2026-12-23 14:06:13` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.9"}`

## Shipped changes

1. **移动端首页置顶打卡营卡片图标避让 (`web/src/styles/camp.css`)**:
   - 按方案 B 将 `.camp-entry__plane` 从 `right: 16px; top: 18px; font-size: 40px` 调整为 `right: 48px; top: 12px; font-size: 32px; line-height: 1.1`，避免与右上角关闭按钮 `.camp-entry__close` 重叠。
   - 为 `.camp-entry--ad .camp-entry__title` 与 `.camp-entry--ad .camp-eyebrow` 预留 `padding-right: 84px`，并在 `@media (min-width: 768px)` 下重置为 `0` 保持桌面端 flex 布局不变。
2. **打卡营每日打卡成功页彩纸层叠与起点修复 (`web/src/styles/camp.css`)**:
   - 新增 `.camp-checkin-celebrate > .confetti { z-index: 2; }`（与成就弹窗保持一致），解决彩纸渲染在实心卡片背面被遮挡的问题。
   - 新增 `.camp-checkin-celebrate > .confetti i { top: 6px; }`，避免高容器下 `top: 4%` 让彩纸扎堆挡住紫色卡片标题。

## Guarded Web + Config-only Backend deployment

Deployed via `deploy/release_web_progress.py` (`umask 022`, `PATCH_FILES = ("app/config.py",)`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261223-120229`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261223-085601` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261223-085601`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261223-120229` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261223-120229`
- Previous image: `sha256:f3819fcbb9f14402bb3782f7ea7d281ceba17ab583dd4b73821cecb3f64b25b3`
- Candidate image: `sha256:666906d74c7242225e591ed31707d67eaa4ff3110e341103172ce4f8f145cd9b` (`easyspeak-api:achievements-20261223-120229`)
- Rollback image: `easyspeak-api:rollback-20261223-120229`
- Database backup: `9062994` bytes, SHA-256 `965ce4b4ac7bf72ab4bd7b2b63025372e36051d3d5a646eb1098cbf046a7ffae`
- Isolated `--network none` smoke (`checkin_release_smoke.py`): passed (`"checkin_table": true`, `"production_database_touched": false`).
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Artifact hashes

- `backend-patch.tar.gz` (`4382` bytes): `f9ca13cdaf7c364ff66fdb0951d55db0c68afe81e7bf65d02dbeac754109d738`
- `web.tar.gz` (`4676548` bytes): `3f6c75a206118f19e074d4886ec336fb6e2867d6e1f18964e0701182c8eb10a2`
- `manifest.json` (`22902` bytes): `ff5e56698d0b01db28748786b3052dedce22364e8e7029a97eea5297d275e4df`
- `index.html` (`2910` bytes): `220eeb897ec4fdf19a155cb67bb464adaf24190f948ada06ceb4770940cd67ea`
- `sw.js` (`16319` bytes): `3c4c9e62a7c16473f07df8fcc608d2e01ae3604eed7a44642fe195c98802dfa0`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.9.zip`
- Size: `4713654` bytes
- SHA-256: `c7b477e47c5e751c98b40160197496de9305a59ded222b547fc1be51b1c3a9bc`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes: automatically pre-filled from `web/src/lib/changelog.ts` (`157` chars).
- Live `ota` preserved untouched at **`0.29.8`**.
- Restored local `web/dist` to Web/PWA build.

## Verification

- Pre-release gates:
  - `npm --prefix web run lint && npm --prefix web run build` -> passed (0 errors; `140ms` lint, `390ms` build).
  - Deploy unittest (`test_release_*.py` & `test_publish_ota.py`) -> `99/99 + 6/6 passed`.
  - Playwright E2E (`tests/changelog.spec.ts`, `tests/camp.spec.ts`) -> `108/108 passed (35.1s)`.
  - High-resolution visual QA on refreshed `01-home-entry.png` & `15-day1-step6-checkin-done.png` -> `PASS`.
- Live production checks:
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.9"}`.
  - `GET /` (`2910` bytes) and `GET /sw.js` (`16319` bytes) -> `200`, SHA-256 matched `manifest.json`.
  - `HEAD https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk` -> `200`.
  - `GET https://easyspeak.amazingzz.xyz/api/v1/app/release-notes` -> `200`, `current_version = "0.29.8"` (live OTA untouched).

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，核对/修改自动预填的 `0.29.9` 更新说明、预览弹窗并点击「**正式发布热更新**」，推送给移动端 App 用户。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261223-120229
umask 022
python3 release_web_progress.py rollback \
  --release 20261223-120229 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
