# v0.28.10 - Nano Banana 3 Achievement Icons & ElevenLabs SFX v3 Check-In Audio - 20261209-140835

Date: 2026-12-09 14:08:35 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.9"}`
- Version: **0.28.9 -> 0.28.10** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `ea5ccb4` (`ea5ccb4a7b4fadbff7de13afb74c5e86de112ad3`)
- Web release identity: `20261209-140835`; changelog label `2026-12-09 14:08:35` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-09T06:13:12.958340824Z` (`2026-12-09 14:13:12` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.10"}`

## Shipped changes

- **Nano Banana 3 achievement icons (`web/public/achievements/banana3-20261209/*.webp`, `web/src/lib/achievementTiers.ts`, `web/src/components/{AchievementTierVisuals,Achievements}.css`, `design/achievement-redesign/banana3-20261209/`)**:
  - Replaced all 18 production achievements and the `comeback` badge with 19 normalized `512×512` transparent RGBA WebP Playful Geometric die-cut stickers (`562.0 KB` total) generated via Nano Banana 3, preserving white sticker outlines and hard lilac offset shadows on both light and dark surfaces.
  - Removed legacy `mix-blend-mode: multiply` overrides so white sticker edges stay crisp on light `#E9FFF5` cards.
  - Retained legacy `/achievements/concept-20261106/` assets on disk for cached PWA clients and rollbacks.
- **ElevenLabs SFX v3 check-in completion audio (`web/public/audio/completion-20261209.mp3`, `web/src/lib/audio.ts`, `web/vite.config.ts`, `design/achievement-redesign/completion-sfx-demo-20261209/`)**:
  - Generated 10 SFX v3 (`eleven_text_to_sound_v3`) candidates and published `v3-01-morning-triumph`（晨光满格打卡, `1.379s`, `-16.0 dB` mean / `-1.7 dB` peak, `23031` bytes）as `/audio/completion-20261209.mp3`, keeping `SFX_CLIP_GAIN.completion = 0.38`.
  - Added `audio/completion-20261209.mp3` to Workbox `includeAssets` while retaining legacy `/audio/completion-20261110.mp3`, `correct*`, and `error*` URLs.
- **Version & changelog (`backend/app/config.py`, `web/src/lib/changelog.ts`, `web/tests/changelog.spec.ts`, `.trellis/spec/frontend/{web-experience,learning-feedback}.md`)**:
  - Bumped `Settings.APP_VERSION` to `"0.28.10"`, prepended the `v0.28.10` changelog entry, and updated frontend specs and regression tests.

## Guarded Web + Backend deployment

`deploy/release_web_progress.py` deployed the `app/config.py` version-bump patch alongside the rebuilt Web/PWA bundle (`umask 022`).

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261209-140835`
- Release state: `/home/zhangzhiwei/apps/easyspeak/releases/achievement-20261209-140835/state.json`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261209-103906` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261209-103906`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261209-140835` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261209-140835`
- Candidate image: `sha256:459d0ab75f9d551b556022db211142c1079b81f464f4a64cf266fd289d36f8fb` (`easyspeak-api:achievements-20261209-140835`)
- Rollback image: `sha256:8a868eef830963b12c73e2bb1373a5e3934cd90d9c37ea022378891bc0a4b830` (`easyspeak-api:rollback-20261209-140835`)
- Database backup: `database.dump`, `3329343` bytes, SHA-256 `c9af47c83e275b581cc753440a71ae694f384f24fb5ef0cf8d7d09d72e6a071a`
- Verified staged Web permissions (`find ... ! -perm -0001` / `! -perm -0004` empty) and `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads` symlink intact.

## Mobile OTA draft staging (`pending_ota` only)

No native iOS/Android rebuild is required because only Web assets and frontend JS/CSS changed. Per `.trellis/spec/backend/release-versioning.md`, the rebuilt Capacitor mobile bundle was uploaded, HTTPS SHA-256 verified, and staged into `pending_ota` **without** `--publish-now` (live OTA remains `0.28.9` until the administrator edits release notes and clicks「正式发布热更新」in Admin「系统设置 → 热更新发布」):

- Staged OTA bundle: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.10.zip`
- Size: `4363357` bytes
- SHA-256: `9d20f80ea113537941b446d782b3e75f4cc27bf027a458730bde6ef17b428fee`
- Compatibility baseline: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`
- Live OTA preserved untouched: `0.28.9` (`pending_ota.version = "0.28.10"`, `published_at = null`)
- Restored local `web/dist` to Web/PWA build via `npm --prefix web run build` (`183` Workbox precache entries).

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `dd562d802a89cf48627dad45214c840cd8a51e3124b289f6e0506837bf42a2ad`
- Web archive (`web.tar.gz`) SHA-256: `2a9af3caf0b34e2175922a9b79bd771383c06a27dad0c98d4001ff65c50d0e6b`
- Release `manifest.json` SHA-256: `9ecd8a238560e3063baa0ae54a4ca4a9d97cb26282e8223c25c0d8a9f60ec1cc`
- Public `index.html` (`3044` bytes) SHA-256: `204f9092588d254a42f9b08823719d20e2b4de63cab7e798c5896dc6d2cfde1c`
- Public `sw.js` (`15172` bytes) SHA-256: `e76a97e1bfaf0b77124e257d52df9c5c9b659884dda3718e64a5ac5639367830`
- Public `achievements/banana3-20261209/ultimate.webp` (`36002` bytes) SHA-256: `75a2709ec08e4b604ef1748ff2b42023d7dee64e0a38cfda597e0269e50d25a2`
- Public `audio/completion-20261209.mp3` (`23031` bytes) SHA-256: `31068f1261a430798ad519c849f3941cf4c00ca74a75c81ee8587286a5f5c00e`

## Verification

- Release unit suite (`python3 -m unittest discover -s deploy -p 'test_release_*.py' -v`): **99/99 passed**.
- Remote isolated `--network none` smoke (`checkin_release_smoke.py` inside `easyspeak-api:achievements-20261209-140835`): passed.
- Web lint (`npm --prefix web run lint`, 0 errors) & Web/Mobile builds passed.
- Playwright E2E (mocked API context):
  - `tests/changelog.spec.ts` (post-bump `v0.28.10`): **56/56 passed**.
  - Achievement & demo suites (`achievement-vector-assets`, `achievement-tiers`, `ultimate-achievement`, `achievement-feedback`, `achievements`, `experience-optimization-demo`): **65/65 passed**.
  - Audio & learning suites (`completion-audio`, `learning-quality`, `answer-audio-assets` passed; `audio-email-difficulty` had 1 unrelated pre-existing admin `.admin-review__row` selector failure): **49/50 passed**.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.10"}`
  - `GET /` (`3044` bytes), `GET /sw.js` (`15172` bytes), `GET /achievements/banana3-20261209/ultimate.webp` (`36002` bytes), and `GET /audio/completion-20261209.mp3` (`23031` bytes) -> `200`, SHA-256 matched `manifest.json`.
  - Retained legacy URLs `GET /achievements/concept-20261106/ultimate.svg` (`69308` bytes) and `GET /audio/completion-20261110.mp3` (`25121` bytes) -> `200`.
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.28.9"` (live OTA preserved untouched until admin publishes draft).

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261209-140835
umask 022
python3 release_web_progress.py rollback \
  --release 20261209-140835 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
