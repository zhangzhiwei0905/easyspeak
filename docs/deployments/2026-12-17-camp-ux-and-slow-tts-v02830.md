# v0.28.30 - Camp Content/UX Fixes & Slow TTS Playback - 20261217-162609

Date: 2026-12-17 16:26:09 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.29"}`
- Version: **0.28.29 -> 0.28.30** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `a4e341a` (`fix(camp): replace Zhang with Jack, fix slow TTS, shuffle listening options, fix back nav, add undecided destination`)
- Release commit: `79e57cf` (`fix(release): ship v0.28.30 slow TTS, camp nav, listening shuffle, Jack & undecided destination`)
- Web release identity: `20261217-162609`; changelog label `2026-12-17 16:26:09` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-17T08:32:58.968538044Z` (`2026-12-17 16:32:58` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.30"}`

## Shipped changes

- **Curriculum wording, listening shuffle, & "undecided" destination (`backend/app/camp/travel_content.py`, `app/schemas/camp.py`, `app/routers/camp.py`, `web/src/components/camp/ListeningStep.tsx`, `web/src/components/AdminCampPanel.tsx`, `CampEntryCard.tsx`, `CheckinStep.tsx`, `CampOnboarding.tsx`, `CampHome.tsx`)**:
  - Replaced all remaining `Zhang` references in Day 0/Day 3 curriculum (expressions, speaking prompts, roleplay, check-in task) with `Jack` (`Jack` / `Alex` / `Emma` slot options).
  - Rebalanced static listening `options_zh` / `answer` distributions (`0/1/2` per 6-question group) and added per-mount seeded Fisher-Yates option shuffling in `ListeningStep`.
  - Added `"undecided"` (`还没确定`) to `TRAVEL_CAMP["destinations"]` and `CampOnboardingRequest.destination`; curriculum prompts and roleplay fall back to `"London"`, certificates display `还没确定`, and phrasebook headers display `出国旅行`.
  - Default feature gate remains unchanged: `camp.travel.enabled = true`, `camp.travel.public = false`, `camp.travel.allowlist = "8678"`.
- **Slow TTS playback & full-screen back navigation fixes (`web/src/lib/audio.ts`, `web/src/lib/camp.ts`, `web/src/lib/navigation.ts`, `web/src/pages/Camp*.tsx`, `web/src/styles/camp.css`)**:
  - Threaded `playbackRate` directly into `speak()`, applying `defaultPlaybackRate`/`playbackRate` (and `preservesPitch`) before `load()` and on `loadedmetadata`/`playing` for HTML5 `<audio>`, and setting `AudioBufferSourceNode.playbackRate.value` + duration-scaled timeout on iOS Web Audio (using `0.72` for slow camp playback).
  - Switched all camp secondary pages (`CampOnboarding`, `CampHome`, `CampLanding`, `CampDay`, `CampPhrasebook`, `CampReport`, `CampUnavailable`) to `backTo` navigation with `shouldAvoidPopTarget` guard against `/camp/travel/day/*` loops, and increased `.camp-page` / `.camp-day-head` top safe-area inset spacing.
- **Release metadata & guarded deploy tooling (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `deploy/release_v02830.py`, `deploy/release_v02830_smoke.py`)**:
  - Bumped `APP_VERSION` to `0.28.30`, updated changelog/spec with neutral notes, and added the 4-file guarded release wrapper and isolated SQLite smoke script.

## Guarded Web + Backend deployment

`deploy/release_v02830.py` deployed the 4-file backend patch alongside the rebuilt Web/PWA bundle (`umask 022`), preserving live `.env`, database data, and unrelated runtime files.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261217-162609`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-151056` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-151056`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261217-162609` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261217-162609`
- Candidate image: `sha256:e0abf320c7177817e01df79385f7a20fa86a7f4cef063cac3c15cf3e0e0ddd36` (`easyspeak-api:achievements-20261217-162609`)
- Rollback image: `sha256:c9089fba2b9f2a5ae6e554f0645f19f6478658ae9404c944d0d756b29111d78b` (`easyspeak-api:rollback-20261217-162609`)
- Database backup: `6076045` bytes, SHA-256 `00a791e0a9630e14a23e1b632686bf41e7979f11fc86c6215f362ac81fb4f136`
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` immediately after `activate-web`.

## Mobile OTA draft staging (`pending_ota` only)

Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** publishing live (live OTA remains `0.28.29`, published at `2026-12-17T07:40:30.486696+00:00`, until the administrator fills user-facing release notes and publishes `0.28.30` in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.30.zip`
- Upload via `EASYSPEAK_ADMIN_KEY=... python3 deploy/publish_ota.py ota --version 0.28.30 --min-native-version 0.28.2 --min-native-build 8`
- Size: `4675075` bytes
- SHA-256: `acc8b2c23e099c0851021d6dbf86c2bd0aca967d5a57fc990c3dec1db7000c6e`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.29` (`pending_ota.version = "0.28.30"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`204` precache entries, `6980.18 KiB`).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`, `43962` bytes) SHA-256: `85c6a5e234caad82818947c9ffd7f1f2b792e3a5241caa18352d1d08c8138fc0`
- Web archive (`web.tar.gz`, `4641232` bytes) SHA-256: `9131a3e5d78fc6def8f682d7623e8cfe46921a26060856c85a0760875f8f8236`
- Release `manifest.json` (`23193` bytes) SHA-256: `23a50fbf313f4e55851be490adc27e78603ab1cfec5bdb8a1a89173da39765a3`
- Public `index.html` (`3052` bytes) SHA-256: `16471796d54b8af6fffce3c0995e23ab0b1537b31925bbbad00d4f7f913da036`
- Public `sw.js` (`16314` bytes) SHA-256: `38540f1e8886b0f86d78b629d3b6e25b7104de108ff0357faa97c6d4dfc02342`
- Staged OTA archive (`easyspeak-ota-0.28.30.zip`, `4675075` bytes) SHA-256: `acc8b2c23e099c0851021d6dbf86c2bd0aca967d5a57fc990c3dec1db7000c6e`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -q`): **99 passed** (`1.521s`).
- Local & remote Docker isolated `--network none` smoke (`deploy/release_v02830_smoke.py`): passed (`{"status": "ok", "version": "0.28.30", "camp_gate": "allowlist-8678", "production_database_touched": false}`).
- Pre-release backend unit tests (`tests.test_camp`, `tests.test_quota`, `tests.test_learning_funnel`): **40 passed** (`3.686s`, `0` failed).
- Pre-release frontend lint & build (`npm --prefix web run lint`, `npm --prefix web run build`): **0 errors** (9 warnings); built in `389ms` (`204` precache entries, `6980.18 KiB`).
- Playwright E2E (`tests/changelog.spec.ts`, `tests/camp.spec.ts`): **81 passed** (`14.0s`, `0` failed; `tests/camp.spec.ts` + `tests/feedback-and-nav.spec.ts` also passed **15 passed** in `34.5s` on `a4e341a`).
- Live public verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.30"}`
  - `GET /` (`3052` bytes) and `GET /sw.js` (`16314` bytes) -> `200`, SHA-256 matched local `web/dist`
  - `GET /api/v1/camp/me` -> `422` without `Authorization` header, `401` with invalid Bearer token (`Bearer invalid`).
  - `GET /downloads/ota/easyspeak-ota-0.28.30.zip` -> `200`, `4675075` bytes, SHA-256 `acc8b2c23e099c0851021d6dbf86c2bd0aca967d5a57fc990c3dec1db7000c6e` verified in `pending_ota`.
  - `GET /api/v1/app/release-notes` -> `200`, `current_version = "0.28.29"` preserved untouched until admin publishes draft.

## Follow-up Admin Console action

Open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), fill user-facing release notes for `0.28.30`, preview the update dialog, and click **正式发布热更新** so mobile App users receive the slow TTS playback and navigation fixes.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261217-162609
umask 022
python3 release_v02830.py rollback \
  --release 20261217-162609 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
