# v0.28.18 - Fix Known-Mastery Answer-Audio Reset & Next-Question Button Responsiveness - 20261214-101906

Date: 2026-12-14 10:19:06 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.17"}`
- Version: **0.28.17 -> 0.28.18** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `bbd339e` (`bbd339e9b4032cae97e60d3e6da752f2d6427742`)
- Web release identity: `20261214-101906`; changelog label `2026-12-14 10:19:06` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-14T02:24:39.615455816Z` (`2026-12-14 10:24:39` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.18"}`

## Shipped changes

- **Reset answer-audio state cleanly on cancel and scope cleanup (`web/src/hooks/useAnswerAudio.ts`)**:
  - Updated `cancel()` and the `useEffect([key])` cleanup in `useAnswerAudio` to clear `sequence.current = null` and `advancing.current = false` before aborting the prior controller and stopping audio.
  - Prevents stale `sequence.current` handles from causing `answerAudio.start(...)` to return `false` and silently ignore subsequent `确认` / `确认答案` / `继续` interactions.
- **Item-scoped answer-audio keys and re-entry guards (`web/src/pages/LearnSession.tsx`)**:
  - Scoped `answerAudioKey` to item identity and quiz stage (`quiz:${quizIndex}:${activeQuizEntry?.item.id ?? ''}:${activeQuizEntry?.stage ?? ''}` and `recall:${recallIndex}:${recallItem?.id ?? ''}`, while keeping Stage 1 exposure keyed as `'exposure'`) so in-place queue replacements after clicking「已掌握」or「撤销」at the same `quizIndex` / `recallIndex` reset `useAnswerAudio` cleanly.
  - Added defensive guards (`submitted` in `submitQuiz`, `wordSelectDone` in `checkWordSelect`) and reset `selectedKey` / `submitted` when `advanceExposure` enters `quiz`.
- **Playwright regression coverage (`web/tests/learn-flow-enhancements.spec.ts`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`)**:
  - Added 4 Playwright tests covering post-submit「已掌握」in quiz,「已掌握」→ submit replacement →「撤销」in quiz, recall spelling skip →「已掌握」, and self-recall reveal →「已掌握」→ next spelling item.

## Guarded Web + Backend deployment

`deploy/release_web_progress.py` deployed the config-only backend version bump (`app/config.py`) alongside the rebuilt Web/PWA bundle (`umask 022`), preserving the live backend modules and environment.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261214-101906`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261214-101906/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261211-151444` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261211-151444`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261214-101906` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261214-101906`
- Candidate image: `sha256:c7e1b59ffd474ab9e1f4db80a8dab1f9d86c8a0964d0e08b7b9b522a8c928660` (`easyspeak-api:achievements-20261214-101906`)
- Rollback image: `sha256:0d7d36c25b8b514981d7f6cce82e8b79b0d4c8a35fc5cd514c8d7ef88daa9fe7` (`easyspeak-api:rollback-20261214-101906`)
- Database backup: `database.dump`, `4781323` bytes, SHA-256 `d4b9639b0fca6645bb377ed06f00e3e23d678014d0eb0d0d873eea29ce33ebb5`
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.17` until the administrator edits user-facing release notes and clicks「正式发布热更新」in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.18.zip`
- Remote path: `/home/zhangzhiwei/apps/easyspeak/downloads/ota/easyspeak-ota-0.28.18.zip` (`chmod 644`)
- Size: `4595841` bytes
- SHA-256: `0696afc833c1af49ebe0ba43fb2ec0e9125d1c35f5f60cfaae29c15375ec1289`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.17` (`pending_ota.version = "0.28.18"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`184` Workbox precache entries, `6725.33 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `3628` bytes) SHA-256: `d0f803db9f079b4c37acb234d56d616f74fc9ce69c590ac350bd243fe8c5b4b2`
- Web archive (`web.tar.gz`, `4570563` bytes) SHA-256: `ab97968d947e74d2321ce84ef81029c90d76eb1d512c6c05fb0ea2fbe2bbfadf`
- Release `manifest.json` (`20753` bytes) SHA-256: `57f24970c377bb0a36ee9ad008c38d92365fc82727ca632f17858425f1f7fa92`
- Public `index.html` (`3044` bytes) SHA-256: `6e922ae2214daad28ec65b78299978446b95bb0f0b13e9d819bd1463f3208dfb`
- Public `sw.js` (`15226` bytes) SHA-256: `f48b8930b5440232478c59cfadfc0f26402df6d6e240d2884209e6d174b75018`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99/99 passed**.
- Local & remote isolated `--network none` smoke (`checkin_release_smoke.py`): passed (`{"checkin_table": true, "reward_ladder": 7, "reward_minutes": [5, 6, 7, 8, 9, 10, 15], "idempotent_reward": true, "report_integration": true, "read_only_status": true, "production_database_touched": false}`).
- Backend publication quality tests (`backend/.venv/bin/pytest backend/tests/test_publication_quality.py`): **38/38 passed** (post-bump).
- Web lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): passed (`0` errors, `184` precache entries).
- Playwright E2E (`tests/changelog.spec.ts`, `tests/learn-flow-enhancements.spec.ts`): **75/75 passed** post-bump (plus `tests/learning-quality.spec.ts`: **27/27 passed** after the final `useAnswerAudio.ts` / `LearnSession.tsx` changes).
- Live public & server-local verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.18"}`
  - `GET /` (`3044` bytes) and `GET /sw.js` (`15226` bytes) -> `200`, SHA-256 matched `manifest.json`
  - `GET /downloads/ota/easyspeak-ota-0.28.18.zip` -> `200`, `4595841` bytes, SHA-256 verified against `pending_ota`
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.17"` (live OTA preserved untouched until admin publishes draft)

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261214-101906
umask 022
python3 release_web_progress.py rollback \
  --release 20261214-101906 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
