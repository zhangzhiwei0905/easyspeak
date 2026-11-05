# Release 20261031-144249 — 双击查词 + 单词例句播放

## Deployment

- Date: 2026-10-31, Asia/Shanghai.
- Git commits: `48ba1d8` (feature) + `9e421fc` (Youdao jsonapi parser fix).
- **Backend + web both redeployed.**

### Backend

- New `/api/v1/dict/lookup` proxies Youdao's `dict.youdao.com/jsonapi`
  server-side (same relay pattern as the TTS router) and caches every hit in
  the new `dict_words` table — each word hits upstream at most once. Parsing
  targets the real response shape: `ec.word[0].trs` first, `web_trans`
  fallback. 404 = not in dictionary, 502 = upstream unavailable, 422 = not a
  single word.
- Favorites gain dictionary words: `favorites.dict_word_id` column (manual
  migration applied: `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` + partial
  unique index `uq_favorite_dict_word`), `POST/DELETE /favorites/dict?word=`,
  `type=word` listing merges dict entries (tagged `source="dict"`), `/ids`
  returns `dict_words` word texts. Dict favorites are keyed by word text —
  their numeric ids can collide with content words.
- Code synced to `~/apps/easyspeak/backend` (`.env` preserved), container
  rebuilt, migration applied after startup (`dict_words` auto-created by
  `create_all`).

### Web

- Release `releases/web-20261031-144249`, atomic symlink swap, previous
  release's unique hashed assets merged in (8 files) so already-open clients
  keep working. Rollback symlink: `releases/web-backup-20261031-144249`.
- Learn session: double-click any English word → `DictPopup` near the tap
  point (phonetic, meanings, pronunciation, add-to-vocab); word exposure and
  recall cards now play example sentences.

## Verification

- Local: backend 73/73 tests, web 32/32 Playwright tests (new dblclick →
  lookup → save → vocab-list case), lint warning-free.
- Live: `barista` / `serendipity` / `latte` lookups return phonetic +
  Chinese meanings through the public domain; favorite cycle verified with a
  real token (add → ids → merged list with `source=dict` → lookup
  `favorited=true` → delete → clean); nonsense word 404, multi-word 422.
- Live index serves the new bundle, JS byte-hash matches local, new assets
  200, all historical hashed assets (both previous releases) still 200, SW
  untouched, public API 200.

## Rollback

Web: point `web` at `releases/web-backup-20261031-144249` and atomic-swap.
Backend: re-sync previous code and rebuild. The `favorites.dict_word_id`
column and `dict_words` table can stay (unused by old code).
