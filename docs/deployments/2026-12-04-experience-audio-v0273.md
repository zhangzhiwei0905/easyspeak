# v0.27.3 - Feedback dialogue, performance, independent tabs & mobile audio fix - 20261204-143042

Date: 2026-12-04 14:30:42 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.2"}`.
- Version: **0.27.2 -> 0.27.3** (PATCH +1 under default-PATCH versioning contract in `.trellis/spec/backend/release-versioning.md`).
- Work commit: `f7afc04`.
- Release metadata commit: `c6caba6`.
- Web release identity: `20261204-143042`; changelog label `2026-12-04 14:30:42` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-04 14:34:33` Asia/Shanghai (`2026-12-04T06:34:33.473626791Z`).
- Public health after activation: `{"status":"ok","version":"0.27.3"}`.

## Shipped changes

- **Multi-turn user feedback, images, unread notifications & custom reward (`backend/app/models/feedback.py`, `backend/app/routers/feedback.py`, `web/src/components/UserFeedbackSheet.tsx`, `FeedbackReplyBanner.tsx`, `AdminFeedbackPanel.tsx`)**:
  - Added `user_feedback_messages` table and conversation tracking columns (`image_paths`, `user_unread_count`, `admin_unread_count`, `last_sender_role`, `last_message_at`), enabling continuous multi-turn messages between users and admins until resolved.
  - Added image upload (`<= 5 MB`, up to 3 images/message, normalized via Pillow and stored locally/OSS) and serving endpoints.
  - Added lightweight unread polling banner (`FeedbackReplyBanner.tsx`) and tab/menu unread badges on app open; admins can accept feedback with customizable AI conversation reward minutes (default 10 min).
- **Full-stack & rendering performance optimization**:
  - Converted pure-sync endpoints & dependencies to FastAPI threadpool `def`, added a 30s lock-free probe cache on `release_due_content` (`publication.py`), eliminated N+1 queries across core routers (`daily`, `review`, `quiz`, `speaking`, `admin_speaking`, `favorites`, `achievements`, `admin`), and created composite DB indexes (`idx_user_progress_openid_next_review`, `idx_user_progress_openid_word`, `idx_user_progress_openid_phrase`, `idx_quiz_records_openid_answered`, `idx_speaking_attempts_openid_status_prompt`).
  - Applied route-level `React.lazy()` code splitting in `web/src/App.tsx` (initial `index-*.js` entry bundle reduced to `84.87 kB` / `27.93 kB` gzip).
- **Independent bottom tabs & bounded back navigation (`web/src/lib/navigation.ts`, `TabBar.tsx`, `PracticeTabs.tsx`)**:
  - Top-level tab switches and sub-tab switches navigate with `replace: true` so browsing across tabs does not build long history chains; secondary pages share `safeBack()` to return cleanly to their parent tab.
- **Mobile audio no-sound & quiz transition stall fix (`web/src/lib/audio.ts`, `web/src/lib/nativeAudio.ts`, `ios/App/App/AppDelegate.swift`, `SceneDelegate.swift`)**:
  - Fixed Capacitor iOS `WebViewAssetHandler` `.mp3` fetch failures (`status === 0` `URLResponse` accepted with non-empty buffer check).
  - Stopped calling native `NativeAudio.setAmbientSession()` on every tap (reserved strictly for WebRTC voice call teardown in `Conversation.tsx`).
  - Handled iOS `AudioContext` `'interrupted'`, `'suspended'`, and `'closed'` states, replaced one-shot `touchend` unlock (previously consumed by scroll) with capture-phase gesture + 1-sample silent buffer wake + foreground resume hooks, and added a 400ms frozen-clock watchdog with context recycle and user-tap `HTMLAudioElement` fallback.
  - Hardened native `AVAudioSession` in `AppDelegate.swift` and `SceneDelegate.swift` to avoid interrupting WKWebView when `.ambient` is already active (shipping in next native build; Web + OTA fixes existing iOS `0.26.1` installs immediately).

## Guarded Web + Backend deployment

`deploy/release_experience_audio_v0273.py` deployed the scoped 20-file backend patch alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261204-143042`
- Release state: `releases/achievement-20261204-143042/state.json`
- Previous backend/Web: `backend-20261204-114550` / `web-20261204-114550`
- Current backend/Web: `backend-20261204-143042` / `web-20261204-143042`
- Linked shared `/downloads` directory: `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`
- Candidate image: `sha256:fd0600948c5d16d12e0d78899224a26072bf60642f03781b844dc591fb9fcabe` (`easyspeak-api:achievements-20261204-143042`)
- Previous/rollback image: `sha256:7d8e8937f783337ee258e12dcf397123edf3fc609fb2408660312100447e5636` (`easyspeak-api:rollback-20261204-143042`)
- Database backup: `database.dump`, `1283084` bytes, SHA-256 `431a1a1e252677a00562b17ad011e1eb8a3706b1e1593a63cbd5b9bf2b564dec`

## Self-hosted Mobile OTA (`v0.27.3`)

- Built via `npm run build:mobile` and published after live Web/API verification:
  - Bundle URL: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.3.zip`
  - Bundle size: `3695231` bytes
  - Bundle SHA-256: `668a4a591e1f2a16644efeb325bd3decc304098ed97c212aff592cd688742111`
  - Gate: `min_native_version = 0.26.1`, `min_native_build = 4`
  - Published timestamp: `2026-12-04T06:36:23.569886+00:00`

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `0808fb29321ed8b369204c388d95963e3e769fb89b30db101e4e23d86573e6cd`
- Web archive (`web.tar.gz`) SHA-256: `2ca16cd4a1cd9a5f319d9e7b78eb3ca984760ea05ee2067e39663a2035df2653`
- Public `index.html` SHA-256: `0b46d05add8c539932975ce3841bad4fed21474f06c2059fbf540521b227decb`
- Public `sw.js` SHA-256: `c8cd052e08c6fe908c026fb3586e5dfbf4b582576f9c26297d5e2b911179dab9`
- Public main JS (`assets/index-BYBmF9Eh.js`) SHA-256: `afb2c025935a08e170c9ea7dbab4cabd7b1b2b6524c64a7756b39bdd90cbe20c`
- Public main CSS (`assets/index-CccV_SPb.css`) SHA-256: `7ab737411ad81c530e779c6f81d0a33e046546e5d931ea5e9259103ee9e3b05b`

## Verification

- Backend tests: `test_feedback`, `test_performance_guards`, and targeted regression suites passed (48/48); isolated candidate-image smoke (`experience_audio_v0273_release_smoke.py`) passed on server (`{"status": "ok", "version": "0.27.3"}`).
- Web lint/build (`cd web && npm run lint && npm run build`): 0 lint errors, clean build.
- Playwright audio/nav/feedback/changelog suites:
  - `ios-audio-recovery.spec.ts`, `answer-audio-assets.spec.ts`, `completion-audio.spec.ts`, `audio-email-difficulty.spec.ts`, `user-exception-reporter.spec.ts`, `feedback-and-nav.spec.ts`: 33/33 passed.
  - `changelog.spec.ts`: 33/33 passed.
- PostgreSQL startup schema & indexes verified on `easyspeak-db-1`: `user_feedback_messages` table, new `user_feedbacks` columns/indexes, and all 5 `idx_*` performance indexes created.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.3"}`.
  - Public `/`, `/sw.js`, `/assets/index-BYBmF9Eh.js`, and `/assets/index-CccV_SPb.css` returned `200` and matched manifest SHA-256 byte-for-byte.
  - `GET /downloads/ota/easyspeak-ota-0.27.3.zip` -> `200` matching SHA-256 `668a4a591e1f2a16644efeb325bd3decc304098ed97c212aff592cd688742111`.
  - `GET /api/v1/app/update-check?platform=ios&native_version=0.26.1&native_build=5` -> `200` returning `action: "ota_update"` for `version: "0.27.3"`.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261204-143042
umask 022
python3 release_experience_audio_v0273.py rollback \
  --release 20261204-143042 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
