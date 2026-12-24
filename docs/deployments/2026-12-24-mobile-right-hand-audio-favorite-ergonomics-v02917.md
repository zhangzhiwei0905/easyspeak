# v0.29.17 - Mobile Right-Hand Playback & Favorite Controls Ergonomics - 20261224-190035

Date: 2026-12-24 19:00:35 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.16"}`
- Version: **0.29.16 -> 0.29.17** (`PATCH` bump)
- Work commit: `62be153` (`feat(ui): move mobile playback and favorite controls to right-hand thumb zone across app`)
- Release commit: `c123b6c` (`feat(release): ship v0.29.17 mobile right-hand playback and favorite ergonomics`)
- Web release identity: `20261224-190035`; changelog label `2026-12-24 19:00:35` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-24T11:05:55.885887935Z` (`2026-12-24 19:05:55` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.17"}`

## Shipped changes

1. **每日学习页（`LearnSession.tsx`, `experience.css`）**：
   - 曝光、回忆翻卡、拼写提示的主词条播放/收藏统一移至 `.learn-card__actions`（移动端右对齐，桌面端居中），短语/单词例句移至 `.learn-card__ex-actions`（右下方固定），统一采用 **`[收藏] [播放]`** 顺序（最高频播放靠最右侧拇指边缘）。
   - 移动端（`< 768px`）放大为 `36px × 36px` 触控按钮（`inset: -4px` 保持 44px 热区且 `gap: 12px` 不重叠）；课后薄弱项 `.learn-weak-row__example` 改为顶部对齐并拉开至 `gap: 10px`。
2. **全站移动端一致性收拢**：
   - **AI 对话原文页（`ConversationHistory.tsx`, `ConversationHistory.css`）**：消息操作栏改为 `justify-self: end; gap: 10px`，顺序改为 `[收藏] [播放]`。
   - **打卡营（`RoleplayStep.tsx`, `camp.css`, `CampPhrasebook.tsx`, `CampReport.tsx`, `CampOnboarding.tsx`, `ExpressionStep.tsx`, `ReviewStep.tsx`, `SpeakStep.tsx`, `CheckinStep.tsx`）**：随身句卡三栏、结营成绩单复练表达、入营 6 句救命句、每日高频回应、主动回忆翻卡、角色扮演 AI 气泡重播与收藏全部收拢至右侧；移动端 `.camp-bubble--ai` 设置 `min-width: 84%`，确保短回复（如 `"Hi!"`）的 `[收藏] [重播]` 同样落入右手区。
   - **收藏夹、测验结果与单词卡（`Vocab.tsx`, `QuizResultBoard.tsx`, `WordRow.tsx`, `VocabularyCard.tsx`, `experience.css`）**：收藏夹列表行改为 `.vocab-list-row__actions`（`[收藏] [播放]` 防误删）；`VocabularyCard` 将 `metadata` 移为 `.vocabulary-card__head` 内全宽第二行（保留顶层 DOM 结构兼容），使 `.word-row__accents`（英/美音）紧贴卡片最右缘；相邻按钮间距统一放宽至 `>= 10px`。

## Guarded Web + Backend deployment

Deployed via `deploy/release_v02917.py` (`umask 022`, `PATCH_FILES = ("app/config.py",)`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261224-190035`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261224-110309` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261224-110309`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261224-190035` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261224-190035`
- Previous image: `sha256:22177d22c5e9de29ea3dec4b9d409487692d27e2caf6334223ac04967c65013f`
- Candidate image: `sha256:58e7cec9a715cacc4f4adaa9bfb52d1ac8fbd80278b92900b42a12dba36cc5ee` (`easyspeak-api:achievements-20261224-190035`)
- Rollback image: `easyspeak-api:rollback-20261224-190035`
- Database backup: `9772750` bytes, SHA-256 `bc8dd81c9411a8a2e7ad66791486618eb904318420d3c707b4e21e39f4e21f8f`
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored symlink `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.
- Isolated `--network none` smoke (`v02917_release_smoke.py`): `SMOKE_OK v0.29.17` passed locally and on server.

## Artifact hashes

- `backend-patch.tar.gz` (`4383` bytes): `5d9ac18509738dee26315a1e9f73e1d777707e4a9245274036e0aece2625f1fc`
- `web.tar.gz` (`4691948` bytes): `7d1599cfe52fcf39a0211d7e924ab88b83da161f9510e3e2d7caac3fa29db886`
- `manifest.json` (`23212` bytes): `405373295a284c5e03695b12f6ddbedd433ad3419533b85d087cf50a7c25bd0a`
- `index.html` (`2994` bytes): `85653cc0683f54d1fdf42146b85c9d2fdc7cfc9d69ca392b56769f1d16d6a8a6`
- `sw.js` (`16469` bytes): `b2fae68591b38194f1b5d941a21bf3a268d690ad1baeebe99cb09ce554c2e752`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.17.zip` (`HTTP 200 OK`)
- Size: `4728048` bytes
- SHA-256: `7eaf63bd5dcc2506f45828cb5b6aa365ececa436f6ec0c8c356e274970d6708d`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes auto-prefilled from `web/src/lib/changelog.ts` (`324` chars).
- Live `ota` preserved untouched at **`0.29.16`** (`GET /api/v1/app/release-notes` -> `current_version = "0.29.16"`).
- Restored local `web/dist` to Web/PWA build (`web/dist/sw.js`, `16469` bytes).

## Verification

- `npm --prefix web run lint && npm --prefix web run build` -> exit `0` (only pre-existing lint warnings in unrelated files).
- Playwright E2E (`390×844` and `360×800` viewports + regressions):
  - `tests/mobile-right-hand-controls.spec.ts` -> `6/6 passed`
  - `tests/camp.spec.ts` -> `16/16 passed`
  - `tests/vocabulary-cards.spec.ts` -> `12/12 passed`
  - `tests/phrase-lookup.spec.ts`, `tests/sentence-favorites.spec.ts`, `tests/result-debrief.spec.ts` -> all passed in regression run (`33/33`)
  - `tests/changelog.spec.ts` -> `101/101 passed`
- Local & remote smoke (`v02917_release_smoke.py`) -> `SMOKE_OK v0.29.17`.
- Live checks: `GET /api/v1/health` -> `{"status":"ok","version":"0.29.17"}`; `GET /api/v1/app/release-notes` -> `current_version: "0.29.16"`; `HEAD .../easyspeak-ota-0.29.17.zip` -> `200 OK` (`4728048` bytes).
