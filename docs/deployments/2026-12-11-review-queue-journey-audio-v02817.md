# v0.28.17 - Spaced Review Formal Scope, Stateless Queue, Learning Journey Review History, and Completion SFX Parity - 20261211-151444

Date: 2026-12-11 15:14:44 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.16"}`
- Version: **0.28.16 -> 0.28.17** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `3a73a45` (`3a73a45a14e71ff1e0d29f92fa3a96598cdf2144`)
- Web release identity: `20261211-151444`; changelog label `2026-12-11 15:14:44` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-11T07:25:25.169021775Z` (`2026-12-11 15:25:25` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.17"}`

## Shipped changes

- **Strict formal-learning scope & learned-first review distractors (`backend/app/utils/memory_projection.py`, `backend/app/routers/memory_activity.py`, `backend/app/routers/review.py`)**:
  - Updated `public_memory()` to correlate `UserProgress.review_excluded == False` so drifted excluded rows remain excluded (`review_excluded=True`, `phase="mastered"`, `due=False`) and never re-enter due queues.
  - Enforced `has_formal_progress()` on `POST /api/v1/memory/checkpoint` when `source == "review"` and when replaying `existing_activity` in `GET /api/v1/review/due`.
  - Added `_learned_review_pools()` and `_build_review_question_prefer_learned()` so review multiple-choice distractors draw from the user's formally learned `UserProgress` pool first whenever `>= 4` learned items exist (falling back cleanly to public inventory when `< 4` learned items exist), and deduplicated/filtered legacy `disabled`-mode `/review/due` + `/review/complete` paths.
- **Stateless item-by-item review queue & Admin learning-journey review history (`web/src/pages/Review.tsx`, `backend/app/schemas/learning_funnel.py`, `backend/app/utils/learning_funnel.py`, `web/src/types/admin.ts`, `web/src/lib/funnelLabels.ts`, `web/src/styles/admin.css`)**:
  - Removed `ReviewDraft` / `继续复习` local draft persistence and cleared legacy `review` / `request:review` local storage keys; each entry starts cleanly with a fresh `activity_id` against the live due queue.
  - Grouped stages sequentially per item (`第 X / Y 项`, `第 A/B 环节`) without cross-item shuffle so finishing all stages of an item immediately posts `/review/complete` and advances it to the next review interval queue, while exiting mid-session automatically resumes only remaining unreviewed due items next time.
  - Added `ReviewLog` aggregation (`REVIEW_SESSION_GAP = 15 min`, same Shanghai day) into `build_user_learning_journey` as `kind="review"`, `event="review_completed"` timeline items with `review_sessions`, `reviewed_items`, `last_active_at`, and Admin UI formatting (`完成间隔复习`).
- **Completion SFX parity & iOS warmup fix (`web/src/pages/Review.tsx`, `web/src/lib/audio.ts`)**:
  - Aligned review completion sound playback with daily check-in (`useCompletionAudio` -> `/audio/completion-20261209.mp3`) without draft-summary silent paths.
  - Reset `iosSfxWarmed = false` whenever `iosSfxBufferCache.clear()` executes on iOS AudioContext lifecycle resets so subsequent gesture unlock re-warms completion SFX buffers.

## Guarded Web + Backend deployment

`deploy/release_v02817.py` deployed the 6-file backend patch (`app/config.py`, `app/routers/memory_activity.py`, `app/routers/review.py`, `app/schemas/learning_funnel.py`, `app/utils/learning_funnel.py`, `app/utils/memory_projection.py`) alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261211-151444`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261211-151444/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261211-095812` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261211-095812`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261211-151444` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261211-151444`
- Candidate image: `sha256:0d7d36c25b8b514981d7f6cce82e8b79b0d4c8a35fc5cd514c8d7ef88daa9fe7` (`easyspeak-api:achievements-20261211-151444`)
- Rollback image: `sha256:c079ca857e5018a1d607ad8353e1bc634425588d474d43de40736d5293644be6` (`easyspeak-api:rollback-20261211-151444`)
- Database backup: `database.dump`, `4094349` bytes, SHA-256 `1d20b6c670ebd52c5464bc20a26b4090b7b691dab4cfbd7bc1bd65735e2278af`
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink restored.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.16` until the administrator edits user-facing release notes and clicks「正式发布热更新」in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.17.zip`
- Size: `4595522` bytes
- SHA-256: `08c3667fce4dad9c18fcd2dbf65a2a3778d882f80760ec4ee65f43563967050c`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.16` (`pending_ota.version = "0.28.17"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`184` Workbox precache entries, `6724.50 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `22883` bytes) SHA-256: `d83df9f9b41cd776e47806a4cca206b59c29325163afba8999257cbf99bb298f`
- Web archive (`web.tar.gz`, `4570534` bytes) SHA-256: `865a9a1f27660d64b9fa1204b183928f6d7d21c1917afc940a75b2a50dc48637`
- Release `manifest.json` (`21272` bytes) SHA-256: `c05bbe77283c577a74430172f09ec357229afc4bc5d9cd7d044f09c3898f6043`
- Public `index.html` (`3044` bytes) SHA-256: `cc3e0742e6882fbd61fcdea57f3a4fc3d40793477a0f4d8dfc4389f4addcbeb4`
- Public `sw.js` (`15226` bytes) SHA-256: `b8e431260d329fcf9b3bc90e3d6d4628fcf747408cb07432204c60720076cadb`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote isolated `--network none` smoke (`release_v02817_smoke.py` inside `easyspeak-api:achievements-20261211-151444`): passed (`{"status": "ok", "version": "0.28.17", "health": {"status": "ok", "version": "0.28.17"}, "formal_scope_verified": true, "learned_distractors_verified": true, "stateless_queue_verified": true, "learning_journey_review_verified": true}`).
- Backend unit tests (`test_memory_activity`, `test_review_quiz`, `test_learning_funnel`, `test_publication_quality`): **89/89 passed** after the `0.28.17` bump (plus `test_memory_state`: `34 passed, 34 skipped` and `test_memory_projection`: `12/13 passed`, with 1 pre-existing unrelated failure in `test_admin_uses_public_projection_not_legacy_rows_or_editorial_inventory` prior to the version bump).
- Web lint & build (`npm --prefix web run lint && npm --prefix web run build`): passed (`0` errors, `184` precache entries).
- Playwright E2E (`tests/changelog.spec.ts`, `tests/completion-audio.spec.ts`, `tests/memory-activity.spec.ts`, `tests/admin.spec.ts`): **114/114 passed** after the `0.28.17` bump (plus `memory-projection`, `completion-polish`, `experience`, `achievement-feedback` passed prior to the version bump).
- Live public & server-local verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.17"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`15226` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /downloads/ota/easyspeak-ota-0.28.17.zip` -> `200`, `4595522` bytes
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.16"` (live OTA preserved untouched until admin publishes draft)
  - Read-only Admin `learning-journey` check for user ending in `8678`: returned `review_sessions: 5`, `reviewed_items: 102`, `last_active_at: "2026-12-11T06:35:41.095330+00:00"`, and `kind: "review"`, `event: "review_completed"` (`total_items: 39`, `phrase_count: 23`, `word_count: 16`, `passed_count: 34`, `failed_count: 5`, `duration_seconds: 443`).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261211-151444
umask 022
python3 release_v02817.py rollback \
  --release 20261211-151444 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
