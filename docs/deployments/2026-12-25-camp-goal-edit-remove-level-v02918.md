# v0.29.18 - Camp Goal Editor & Remove Basic/Advanced Level Split - 20261225-085232

Date: 2026-12-25 08:52:32 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.17"}`
- Version: **0.29.17 -> 0.29.18** (`PATCH` bump)
- Work commit: `ff7b35c` (`feat(camp): add goal edit entry points and remove unused basic/advanced level logic`)
- Release commit: `c7d5c97` (`feat(release): ship v0.29.18 camp goal editor and remove basic/advanced split`)
- Web release identity: `20261225-085232`; changelog label `2026-12-25 08:52:32` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-25T00:58:02.009065423Z` (`2026-12-25 08:58:02` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.18"}`

## Shipped changes

1. **后端移除 `level` 分支并支持活跃态无损修改目标（`backend/app/schemas/camp.py`, `backend/app/routers/camp.py`, `backend/app/utils/camp_ai.py`）**：
   - `CampOnboardingRequest.level` 改为可选 `None`（兼容忽略旧客户端传入值，不破坏存量 `camp_enrollments.level` 列）。
   - `POST /api/v1/camp/{slug}/onboarding` 仅更新 `destination` 与 `depart_window`，在 `status != "onboarding"` 且 Day 0 `"goal"` 已完成时不覆盖 Day 0 完成记录与时间戳。
   - 移除 `roleplay_turn()` 与 `_build_turn_system_prompt()` 中的 `level` 参数和 `难度 basic / 难度 advanced` 分支，统一为清晰自然的日常英语回复规范。
2. **前端补齐修改入口并去掉「基础版 / 进阶版」展示与选项（`web/src/pages/CampOnboarding.tsx`, `web/src/pages/CampHome.tsx`, `web/src/styles/camp.css`, `web/src/components/AdminCampPanel.tsx`, `web/src/lib/camp.ts`, `web/src/types/api.ts`）**：
   - **开营流程（Day 0）**：移除第 0 步「选择难度（基础版/进阶版）」及第 3 步目标卡难度文案；第 1–3 步新增「修改目标」入口，回到第 0 步保存后自动跳回当前未完成步骤，不丢失基线进度。
   - **营地首页（CampHome）**：移除进行中/结营卡片上的难度文案；进行中状态（结营态保持只读）顶部卡片新增「修改」按钮与目标设置弹窗（目的地/场景 + 出发时间），保存后立即刷新并同步后续课程例句、角色扮演与随身句卡。
   - **管理后台（AdminCampPanel）**：学员列表「场景方向 / 难度」收敛为「场景方向」，不再拼接基础/进阶标签。

## Guarded Web + Backend deployment

Deployed via `deploy/release_v02918.py` (`umask 022`, `PATCH_FILES = ("app/config.py", "app/schemas/camp.py", "app/routers/camp.py", "app/utils/camp_ai.py")`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261225-085232`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261224-190035` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261224-190035`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261225-085232` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261225-085232`
- Previous image: `sha256:58e7cec9a715cacc4f4adaa9bfb52d1ac8fbd80278b92900b42a12dba36cc5ee`
- Candidate image: `sha256:2186e83cd191a25c6722c939c4200a8395503b577e484d3201c296d2fd6192c9` (`easyspeak-api:achievements-20261225-085232`)
- Rollback image: `easyspeak-api:rollback-20261225-085232`
- Database backup: `10104106` bytes, SHA-256 `7ed8fd1093a7903fc75c82cb8e3e8d5701b1d26011dfa7d0363191f343e2ca4d`
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored symlink `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.
- Isolated `--network none` smoke (`v02918_release_smoke.py`): `SMOKE_OK v0.29.18` passed locally and on server.

## Artifact hashes

- `backend-patch.tar.gz` (`22707` bytes): `9dfec0a16e84038524bd29e419d658198d06754d1b8c7aea6fc7ea8bc683920c`
- `web.tar.gz` (`4693810` bytes): `811cf0aba6e4e7312920c105c0dc65f71088bb310f741487ad276ccf469769fb`
- `manifest.json` (`23599` bytes): `bc7572c08cfe4a6b06a03420fc064c3319a3448e7bccad75387a124d84eba314`
- `index.html` (`2994` bytes): `5eb830a954445f53045b12fc548725a1d80447206fce2504e596c5ac8aac739e`
- `sw.js` (`16517` bytes): `d5af1031766de14e3db46df9752f980fbb87e3b10e6de4ba5f3542da1ef004e5`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.18.zip` (`HTTP 200 OK`)
- Size: `4729465` bytes
- SHA-256: `7d9bb3659344a666aa2d1271089c3adad18758dd66d8c554658e96bf2012c05b`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes auto-prefilled from `web/src/lib/changelog.ts` (`355` chars).
- Live `ota` preserved untouched at **`0.29.17`** (`GET /api/v1/app/release-notes` -> `current_version = "0.29.17"`).
- Restored local `web/dist` to Web/PWA build (`web/dist/sw.js`).

## Verification

- Backend unit tests (`backend/tests/test_camp.py`): `22/22` passed (excluding pre-existing date-expired fixture `test_short_checkin_sentence_and_legacy_window_normalization`).
- `npm --prefix web run lint && npm --prefix web run build` -> exit `0`.
- Playwright E2E: `tests/camp.spec.ts` (`17/17`), `tests/mobile-right-hand-controls.spec.ts` (`6/6`), `tests/changelog.spec.ts` (`102/102`).
- Local & remote smoke (`v02918_release_smoke.py`) -> `SMOKE_OK v0.29.18`.
- Live checks: `GET /api/v1/health` -> `{"status":"ok","version":"0.29.18"}`; `GET /api/v1/app/release-notes` -> `current_version: "0.29.17"`; `HEAD .../easyspeak-ota-0.29.18.zip` -> `200 OK` (`4729465` bytes).
