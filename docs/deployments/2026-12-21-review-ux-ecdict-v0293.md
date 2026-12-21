# v0.29.3 - Review UX, Paced Scheduling & Offline ECDICT - 20261221-201755

Date: 2026-12-21 20:17:55 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.2"}`
- Version: **0.29.2 -> 0.29.3** (`PATCH` bump)
- Work commit: `1986392` (`feat(review,dict,ux): add review/quiz lookup, 30d skip mastery, double-click submit, paced review & offline ECDICT`)
- Release commit: `b8c6f96` (`feat(release): ship v0.29.3 review UX, paced scheduling & offline ECDICT dictionary`)
- Smoke fix commit: `10fc617` (`fix(release): align v0.29.3 smoke script with thread-safe SQLite and MemoryAssessment schema`)
- Web release identity: `20261221-201755`; changelog label `2026-12-21 20:17:55` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-21T12:26:23.037384179Z` (`2026-12-21 20:26:23` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.3"}`

## Shipped changes

1. **全链路划词/双击查词 (`DoubleClickLookupText.tsx`, `DictPopup.tsx`, `SelectionLookupBubble.tsx`, `AnswerDetails.tsx`, `QuizResultBoard.tsx`, `LearnSession.tsx`, `LearnWeakDrillModal.tsx`, `Review.tsx`, `QuizPlay.tsx`)**:
   - 覆盖学习、复习、测验、结算详情页的题干、提交后选项、反馈与解析。
   - 桌面端支持双击单词与 1–6 词划词弹窗查词；弹窗自动 portal 至所在 `<dialog>`，中文纯文本零多余 DOM 包裹。
2. **离线 ECDICT SQLite 词库 (`backend/app/utils/ecdict.py`, `backend/scripts/build_ecdict.py`, `backend/app/routers/dictionary.py`, `backend/app/config.py`)**:
   - 四层查词顺序：`dict_words` 缓存 → 离线 ECDICT（本地只读 `mode=ro&immutable=1`）→ 已发布课程 `Word`/`Phrase` → 有道 `jsonapi` 兜底。
   - 3,211,888 词条紧凑 `WITHOUT ROWID` SQLite，支持连字符/空格回退、音标长度规整与 `exchange` 原形/词形变化提示（如 `原形 board（现在分词）：...`）。
3. **复习「已掌握 · 30天」跳过与 5 秒撤销 (`backend/app/utils/memory.py`, `memory_activity.py`, `routers/review.py`, `schemas/*`, `web/src/pages/Review.tsx`, `lib/memoryActivity.ts`)**:
   - 复习右上角新增 `已掌握 · 30天` 胶囊按钮，立即推进并弹出 5 秒撤销条延迟提交，提交后排入 `step=4`、`review_excluded=False`、25–35 天负载均衡窗口。
4. **桌面端双击选项直接提交 (`LearnSession.tsx`, `LearnWeakDrillModal.tsx`, `Review.tsx`, `QuizPlay.tsx`, `lookupSelection.ts`)**:
   - 仅在 `pointer: fine` 桌面网页端生效，未提交选项双击直接选中并提交；移动端触控保持点选防误触。
5. **间隔复习减负与排期均衡 (`backend/app/utils/memory.py`, `routers/review.py`, `web/src/pages/Review.tsx`, `Home.tsx`, `experience.css`, `motion.css`)**:
   - 未来到期日负载均衡（`step 1: 2–4d`, `step 2: 5–9d`, `step 3: 12–18d`, `step 4: 25–35d`，`step 0` 失败在明日 `>=20` 时溢出至 `+2d`）。
   - 3:1 新鲜/低阶/错题与最新积压混排，默认每轮 20 题并支持持久化切换 `15 / 20 / 30` 题量，柔和化首页与开始页待复习引导。

## Offline ECDICT database & mount

- Host path: `/home/zhangzhiwei/apps/easyspeak/data/dict/ecdict.sqlite` (mode `0644`, parent dirs `0755`, outside versioned `backend/` releases)
- Size: `174747648` bytes (`166.7 MB`, `3,211,888` entries)
- SHA-256: `c20c58f375ab18b123bff89135a4bb06a55d2303f4669aa9a2ea837d0f54e223` (verified identical locally and remotely)
- Remote `deploy/docker-compose.yml` backup: `/home/zhangzhiwei/apps/easyspeak/deploy/docker-compose.yml.bak-20261221-201755`
- Mounted into `easyspeak-api-1`: `../data/dict:/app/data/dict:ro` (`RW: false`) with `ECDICT_DB_PATH: /app/data/dict/ecdict.sqlite`

## Guarded Web + Backend deployment

Deployed via `deploy/release_review_ecdict_v0293.py` (`umask 022`, 8-file `PATCH_FILES` allowlist):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261221-201755`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261221-172600` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261221-172600`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261221-201755` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261221-201755`
- Previous image: `sha256:1dd5193cbabd32dbc70d0b2b20c90dd89ca229e6eeb104a05f01cfe9e03b82b9`
- Candidate image: `sha256:d8f7ff90f201bd31b4af5326889c8b756563265d67fbd2e3f1fa84d5f031d499` (`easyspeak-api:achievements-20261221-201755`)
- Rollback image: `easyspeak-api:rollback-20261221-201755`
- Database backup: `8037869` bytes, SHA-256 `e3dfe17bca4faba8b826b63ee9e84f84a8b558aae353a85cf900f5a0295590a7`
- Isolated `--network none` smoke (`review_ecdict_v0293_release_smoke.py`): `SMOKE_OK v0.29.3` passed (local and remote container).
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Artifact hashes

- `backend-patch.tar.gz` (`32372` bytes): `62d862352c6215acaa01ed9c23fe9c5a32e503f2b25a2eddfabe7c4bca9a6412`
- `web.tar.gz` (`4670473` bytes): `83908ea3b498ce7cd68a2b3facf4a6cd17b409e0dd762ddf06096e34f5b2da06`
- `manifest.json` (`23695` bytes): `b5e2ec74e303fb56e4815110cf5df0d3e5116f8662ae5d7078a62cdc3943cc23`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.3.zip`
- Size: `4705018` bytes
- SHA-256: `448085723bf11015370c4ee40e056f096be73f87b82d661621ebccb1a5ceb11b`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live `ota` preserved at **`0.29.2`** (`GET /api/v1/app/release-notes` -> `200 {"current_version": "0.29.2"}`).
- Restored local `web/dist` to Web/PWA build (`205` precache entries, `7090.11 KiB`).

## Verification

- Pre-release gates:
  - `cd web && npm run lint && npm run build` -> passed (0 errors, `413ms`).
  - `cd backend && .venv/bin/pytest tests/test_dictionary.py tests/test_review_quiz.py tests/test_memory_state.py tests/test_memory_activity.py -q` -> `102 passed, 34 skipped`.
  - `cd web && npx playwright test tests/changelog.spec.ts` -> `87 passed (4.1s)`.
- Live production checks:
  - `docker exec easyspeak-api-1` `ecdict_status()` -> `{'available': True, 'path': '/app/data/dict/ecdict.sqlite', 'entries': 3211888}`; `lookup_ecdict('boarding')` -> **`0.58ms`**.
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.3"}`.
  - `GET https://easyspeak.amazingzz.xyz/api/v1/dict/lookup?word=boarding` -> `200` with phonetic `/'bɒ:diŋ/` and `原形 board（现在分词）：...`.
  - `GET /` (`2965` bytes, SHA-256 `0fa8060848ee921402ad7427be90a81079aba4e07c25daa507e43e1f8128d769`) and `GET /sw.js` (`16363` bytes, SHA-256 `c8dfd949a186b4e2c540cd4fc4af8a3a187abd5cc3232b7fe00ca9cd6bbde2bb`) matched `manifest.json`.

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，填写 `0.29.3` 面向用户的更新说明、预览弹窗并点击「**正式发布热更新**」，推送给移动端用户。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261221-201755
umask 022
python3 release_review_ecdict_v0293.py rollback \
  --release 20261221-201755 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
# 如需同时撤回 compose ECDICT 挂载：
cp ~/apps/easyspeak/deploy/docker-compose.yml.bak-20261221-201755 ~/apps/easyspeak/deploy/docker-compose.yml
```
