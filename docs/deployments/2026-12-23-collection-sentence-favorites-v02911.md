# v0.29.11 - Collection Rename & Sentence Favorites - 20261223-231346

Date: 2026-12-23 23:13:46 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.29.10"}`
- Version: **0.29.10 -> 0.29.11** (`PATCH` bump)
- Work commit: `ae68455` (`feat(favorites): rename 生词本 to 收藏夹 and add full sentence/expression favorites across learning, speaking, camp, and conversation`)
- Release commit: `2b4bab6` (`feat(release): ship v0.29.11 collection rename and sentence favorites`)
- Web release identity: `20261223-231346`; changelog label `2026-12-23 23:13:46` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-23T15:22:09.767000438Z` (`2026-12-23 23:22:09` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.29.11"}`

## Shipped changes

1. **「生词本」更名为「收藏夹」并扩展为三标签页 (`web/src/pages/Vocab.tsx`, `TabBar.tsx`, `FavoriteStar.tsx`, `DictFavoriteStar.tsx`, `DictPopup.tsx`, `SentenceCard.tsx`, `demo/playful/App.tsx`)**:
   - 更新页面标题为「收藏夹」、副标题为「这里放着你收藏的单词、短语和常用表述，随时翻看与跟读。」，保留 `/vocab` 路由兼容。
   - 标签页升级为「短语 / 单词 / 常用表述」（`?type=sentence`），「常用表述」支持多来源筛选、全文检索、`SentenceCard` 详情卡（双击查词、常速/0.72x 慢速跟读、复制、取消收藏、来源徽章与收藏时间）。
2. **后端 `favorite_sentences` 表与接口 (`backend/app/models/favorite.py`, `models/__init__.py`, `main.py`, `routers/favorites.py`, `routers/admin.py`)**:
   - 新增 `FavoriteSentence` 模型与 `(openid, normalized_hash)` 唯一约束，启动时由 `Base.metadata.create_all` 自动建表并在 `_ensure_performance_indexes` 建立 `(openid, created_at)` 索引。
   - 在通配 `DELETE /{item_type}/{item_id}` 之前注册 `POST /api/v1/favorites/sentences`（规范化幂等去重与补全空元数据）、`DELETE /api/v1/favorites/sentences?text=...` 与 `DELETE /api/v1/favorites/sentences/{sentence_id}`。
   - `GET /api/v1/favorites/ids` 增量返回 `sentences`；`GET /api/v1/favorites?type=sentence` 分页返回；`admin.delete_user` 纳入 `FavoriteSentence` 级联删除。
3. **全站句级收藏星标接入 (`SentenceFavoriteStar.tsx`、`favorites.ts`、`useFavorite.ts`)**:
   - 覆盖学习与词卡例句（`VocabularyExample`、`PhraseCard`、`WordRow`、`LearnSession`）、口语翻译 AI 结果（最小修改/最自然表达/替代表达/辨析例句）、打卡营全流程（`SpeakStep`、`CheckinStep`、`RoleplayStep`、`ExpressionStep`、`ListeningStep`、`ReviewStep`、`CampPhrasebook`、`CampReport`）、AI 实时对话与复盘（`ConversationRecapEntry`、`ConversationHintSheet`、`ConversationHistory`），以及测验与复习结果页（`QuizResultBoard` 多词表述）。

## Guarded Web + Backend deployment

Deployed via `deploy/release_v02911.py` (`umask 022`, 6-file `PATCH_FILES` allowlist):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261223-231346`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261223-180228` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261223-180228`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261223-231346` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261223-231346`
- Previous image: `sha256:f12b73f0d578f188778a010884e96bca330ccc652b230efae7fcc3c0ff68ae74`
- Candidate image: `sha256:bef234380d843c16e82b39b67e8297acc6e483a2c175b5f7497d56d1e605649a` (`easyspeak-api:achievements-20261223-231346`)
- Rollback image: `easyspeak-api:rollback-20261223-231346`
- Database backup: `9402794` bytes, SHA-256 `71713d750ffad16d46ee2f7ca0e7e8d0e395e12593f20b4ebc34c183a8c58244`
- Isolated `--network none` smoke (`v02911_release_smoke.py`): `SMOKE_OK v0.29.11` passed (local and remote container).
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Artifact hashes

- `backend-patch.tar.gz` (`52718` bytes): `29e50884216f006ec52d6025e9daf54694ec9f2a4b6f3ab7658f33376f01e618`
- `web.tar.gz` (`4688073` bytes): `80e5d21a7d7c54ab7f730cf98d00849215f0bb8c169c855284d2a4b00b0f2f21`
- `manifest.json` (`23591` bytes): `1789b4eb804dd52db2a4a96d43f74d2d945e576c8ddcb52104f6d6a4b15bd070`
- `index.html` (`2994` bytes): `bc278d6d12ac959ae350750056049b8109744f4b8044f465eadabd78e7aba970`
- `sw.js` (`16422` bytes): `5d2f0fdcef410d71a546cba98f973b60a3202f8fda9a839ae3241fc78591799e`

## Mobile OTA Draft (`pending_ota` only)

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.29.11.zip`
- Size: `4724375` bytes
- SHA-256: `5b3eb07de40ed28870286f05869a2b4f2153cc77be742a49936897570c2fb053`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Notes source: **`changelog_auto`** (automatically pre-filled from `web/src/lib/changelog.ts`).
- Live `ota` preserved untouched at **`0.29.10`** (`GET /api/v1/app/release-notes` -> `current_version = "0.29.10"`).
- Restored local `web/dist` to Web/PWA build.

## Verification

- Pre-release gates:
  - Local & remote isolated smoke (`v02911_release_smoke.py`) -> `SMOKE_OK v0.29.11`.
  - Deploy unit suite (`test_release_*.py`) -> `99 passed (1.292s)`.
  - Backend unit tests (`test_favorites.py`, `test_dictionary.py`, `test_admin_users.py`, `test_publication_quality.py`) -> `72 passed (6.507s)`.
  - `npm run lint && npm run build` -> passed (0 errors).
  - Playwright E2E: `tests/changelog.spec.ts` -> `95 passed (4.6s)`; `tests/sentence-favorites.spec.ts` -> `10 passed (8.7s)`; earlier regression sweep -> `157 passed` (3 pre-existing trailing-period assertions in `learning-quality.spec.ts`).
- Live production checks:
  - `GET https://easyspeak.amazingzz.xyz/api/v1/health` -> `200 {"status":"ok","version":"0.29.11"}`.
  - `GET /` (`2994` bytes) and `GET /sw.js` (`16422` bytes) -> `200`, SHA-256 matched `manifest.json`.
  - `HEAD https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk` -> `200 OK`.
  - PostgreSQL schema check inside `easyspeak-api-1`: `has_table: True`, indexes `['idx_favorite_sentences_openid_created', 'ix_favorite_sentences_normalized_hash', 'ix_favorite_sentences_openid', 'uq_favorite_sentence_user_hash']`.
  - `GET https://easyspeak.amazingzz.xyz/api/v1/app/release-notes` -> `200`, `current_version = "0.29.10"` (live OTA untouched).

## Follow-up actions

1. **OTA 正式发布**：登录 **Admin → 系统设置 → 热更新发布**，核对/修改自动预填的 `0.29.11` 更新说明、预览弹窗并点击「**正式发布热更新**」，推送给移动端 App 用户。

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261223-231346
umask 022
python3 release_v02911.py rollback \
  --release 20261223-231346 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
