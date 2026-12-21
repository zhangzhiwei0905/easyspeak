# v0.28.37 - Camp Listening Autoplay, Instant Voice Recording & AI Progress - 20261221-094045

Date: 2026-12-21 09:40:45 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.28.36"}`
- Version: **0.28.36 -> 0.28.37** (`PATCH +1` under `.trellis/spec/backend/release-versioning.md`)
- Work commit: `afb9e90` (`feat(camp): autoplay listening with pause toggle, instant voice recording & AI progress`)
- Release commit: `691aa80` (`feat(release): ship v0.28.37 camp listening autoplay, instant recording & AI progress`)
- Web release identity: `20261221-094045`; changelog label `2026-12-21 09:40:45` Asia/Shanghai
- API container activation (`easyspeak-api-1`): `2026-12-21T01:51:07.733331243Z` (`2026-12-21 09:51:07` Asia/Shanghai)
- Public health after activation: `{"status":"ok","version":"0.28.37"}`

## Shipped changes

- **Listening Autoplay & Pause Toggle (`web/src/lib/audio.ts`, `web/src/lib/camp.ts`, `web/src/components/camp/ExpressionStep.tsx`, `web/src/components/camp/ListeningStep.tsx`)**:
  - Added `playbackRate` tracking to `AudioState` and silent autoplay support (`{ silentAutoplay, onBlocked }`) to `speak()`.
  - Entering or advancing in `ListeningStep` auto-plays normal-speed audio by default, prefetches the next question's audio, warms iOS audio context when exiting `ExpressionStep`, switches active buttons to `Pause` with expanding ripple and 3-bar wave indicator, stops audio on answer/advance/unmount, and ensures pausing slow replay does not increment the `-2` replay penalty.
- **Instant Voice Recording & Warm Stream Reuse (`web/src/hooks/useSpeakingRecorder.ts`, `web/src/components/camp/CampVoiceRecorder.tsx`, `web/src/styles/camp.css`)**:
  - Added opt-in `instant` and `keepWarm` modes (default `false` so `/practice/speaking` remains unchanged).
  - Camp recorders skip the legacy `2.5–3s` silence/first-chunk readiness gate for immediate recording start, reuse live tracks on non-iOS devices across consecutive turns (`90s` idle timeout + cleanup on text-mode switch, step end, `visibilitychange`, and unmount), add `data-voice-capture-start="true"` for iOS, replace button-scaling pulse with a non-interactive `::after` ring, and add a `取消` button to discard mistaken recordings without API calls.
- **Staged AI Analysis Progress (`web/src/components/camp/CampAIProgress.tsx`, `SpeakStep.tsx`, `RoleplayStep.tsx`, `CheckinStep.tsx`)**:
  - Added a unified progress card displaying estimated duration, live elapsed seconds, stage pills (done/active/pending), gradient progress bar, and contextual step descriptions (with a gentler message after `12s`) across Speak, Roleplay turn/finish (compact inline + full card), and Check-in evaluation.
- **Verification**:
  - `npm --prefix web run lint`: 0 errors (19 pre-existing warnings; 4 warnings in new/updated files resolved).
  - `npm --prefix web run build` (`tsc -b && vite build`) & `npm run build:mobile`: passed cleanly.
  - Playwright E2E: `tests/camp.spec.ts`, `tests/speaking.spec.ts`, `tests/ios-conversation-audio.spec.ts` (22/22 passed); `tests/changelog.spec.ts`, `tests/camp.spec.ts` (96/96 passed).

## Guarded Web + Backend deployment

Deployed via `deploy/release_web_progress.py` (`app/config.py` patch + rebuilt Web/PWA bundle, `umask 022`):

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261221-094045`
- Previous backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261218-163721` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261218-163721`
- Current backend/Web: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261221-094045` / `/home/zhangzhiwei/apps/easyspeak/releases/web-20261221-094045`
- Previous image: `sha256:958d654bcb36362b3c457d33803a941789ceb8608e0072d724633a631738a769`
- Candidate image: `sha256:e3c539e73bed40b457227d754533600200e676ee1224c0a9b260a77bca33f0b9` (`easyspeak-api:achievements-20261221-094045`)
- Rollback image: `easyspeak-api:rollback-20261221-094045`
- Database backup: `7717496` bytes, SHA-256 `0b989e8307bad16a664e333dbde3a7ac62c47f32d70c01fcff50d1c052f381d5`
- Isolated `--network none` smoke (`checkin_release_smoke.py`): passed (`production_database_touched: false`).
- Static permission audit (`PREPARE_AND_PERMS_OK`) passed; restored `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Mobile OTA draft staging (`pending_ota` only)

Live mobile OTA remains at `0.28.36` (`published_at: 2026-12-18T08:49:36.939707+00:00`); `0.28.37` is staged in `pending_ota` awaiting Admin note entry and manual publication:

- Staged zip: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.28.37.zip`
- Size: `4695466` bytes
- SHA-256: `8fd05437adbb095f41532e6ff95525745eff500b55d1e653c4d9bcf5ff5af1c8`
- Compatibility: `min_native_version = "0.28.2"`, `min_native_build = 8`, `mandatory = false`, `published_at = null`
- Restored local `web/dist` to Web/PWA build after staging.

## Live production verification

- Backend health: `GET /api/v1/health` -> `200 {"status":"ok","version":"0.28.37"}`.
- Public PWA verification: `GET /` (`3046` bytes, SHA-256 `5277d128ad303feca304e5ba63f58e00e0f28f95bff6f11470bd430f174cd7d6`) and `GET /sw.js` (`16358` bytes, SHA-256 `547135e29ded2243533e38034ebdc3d88bf45071e32f75da22205b3c17b556f2`) match `manifest.json`.
- Public release notes: `GET /api/v1/app/release-notes` -> `current_version = "0.28.36"` (`42` items) untouched until admin publishes draft.

## Artifact hashes

- `backend-patch.tar.gz` (`3779` bytes): `f90e36b3103f34d1a8e5c3563d6a47c3ae6ff8435e908dcd5f80989a5289174a`
- `web.tar.gz` (`4662299` bytes): `715c0fda0f320eb6d70d6c879eb2841470576a242539f2648e1fceb983652a9a`
- `manifest.json` (`22998` bytes): `c5afeb753222fb7c26e085f33dcd166d6281b03767014ab40da479c4f080c12c`

## Follow-up Admin Console action

Open **Admin → 系统设置 → 热更新发布** (`https://easyspeak.amazingzz.xyz/admin`), fill user-facing release notes for `0.28.37`, preview the update dialog, and click **正式发布热更新** so mobile App users receive the update.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261221-094045
umask 022
python3 release_web_progress.py rollback \
  --release 20261221-094045 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
