# v0.25.0 - audio volume/mute control, email OTP auth, 3-tier difficulty content & admin CEFR display - 20261203-192815

Date: 2026-12-03 19:28:15 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.24.0"}`.
- Version: **0.24.0 -> 0.25.0** (MINOR: audio volume & mobile mute switch linkage, SMTP email OTP login/registration, post-onboarding 3-tier difficulty daily content, and Admin CEFR badges).
- Work commit: `848a93c`.
- Release metadata commit: `34c03de`.
- Web release identity: `20261203-192815`; changelog label
  `2026-12-03 19:28:15` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-03 19:32:26` Asia/Shanghai (`2026-12-03T11:32:26.256290861Z`).
- Public health after activation:
  `{"status":"ok","version":"0.25.0"}`.

## Shipped behavior

- **Audio volume & mobile mute switch** (`web/src/lib/audioSettings.ts`, `web/src/lib/audio.ts`, `web/src/lib/nativeAudio.ts`, `web/src/pages/Settings.tsx`, `web/src/pages/Conversation.tsx`, `ios/App/App/AppDelegate.swift`, `ios/App/App/SceneDelegate.swift`, `android/.../NativeAudioPlugin.java`, `MainActivity.java`):
  - Software gain trims equalize SFX loudness (`correct: 0.30`, `wrong: 1.0`, `completion: 0.50`) without mutating SHA-256-verified audio assets.
  - Persistent `AudioSettings` (`sfxEnabled`, `sfxVolume`, `masterVolume`, `followSystemMute`) exposed in Settings with a live preview button.
  - Hardware mute / ringer silent mode mutes both SFX and TTS pronunciation (iOS stays in `.ambient` via shared Web Audio `AudioContext` + `GainNode` for both SFX and TTS; Android monitors `RINGER_MODE_CHANGED_ACTION`).
- **Passwordless SMTP email OTP login / registration** (`backend/app/models/email_otp.py`, `backend/app/utils/email_otp.py`, `backend/app/routers/email_auth.py`, `backend/app/utils/user_identity.py`, `web/src/components/AccessGate.tsx`):
  - Auto-infers `smtp.163.com` (and 126/QQ/Gmail) on port 465 SSL when `SMTP_HOST` is omitted, with salted SHA-256 OTPs, 60s resend cooldown, 5-minute TTL, and 5-attempt lockout.
  - `POST /api/v1/auth/email/send` and `POST /api/v1/auth/email/login` integrated into `AccessGate` (`手机号` / `邮箱` tab switch).
- **Post-registration difficulty onboarding & 3-tier daily content** (`backend/app/utils/difficulty.py`, `backend/app/routers/user.py`, `backend/app/models/daily.py`, `backend/app/models/content_revision.py`, `backend/app/utils/content_gen.py`, `backend/app/utils/autofill.py`, `backend/app/utils/image_gen.py`, `backend/app/routers/daily.py`, `backend/app/routers/review.py`, `web/src/components/OnboardingModal.tsx`, `web/src/pages/Home.tsx`, `web/src/pages/Library.tsx`):
  - `beginner` (`A1–A2`), `intermediate` (`B1–B2`), `advanced` (`C1–C2`) stored per `(date, difficulty)` with shared same-day theme & 1x shared daily cover image across all 3 tiers (`RUNWAY_DAYS = 4`).
  - New users receive `OnboardingModal` right after signup; existing 109 legacy users were idempotently backfilled (`intermediate` / `onboarding_completed_at` populated) on startup.
  - Daily routes serve the user's selected difficulty tier and gracefully fall back to `intermediate` on historical dates lacking a dedicated tier.
- **Admin CEFR difficulty display & management** (`backend/app/routers/admin.py`, `backend/app/schemas/admin.py`, `web/src/components/ContentReviewQueue.tsx`, `web/src/components/AdminContentWorkspace.tsx`, `web/src/pages/Admin.tsx`):
  - CEFR difficulty pills (`A1–A2 · 初级`, `B1–B2 · 中级`, `C1–C2 · 高级`), difficulty filters, same-day batch approve bar in review queue, 3-tier switcher in `DayEditor`, difficulty prompt editors, and user difficulty/email support in `UsersPanel`.

## Guarded deployment

`deploy/release_audio_email_difficulty.py` deployed a scoped 28-file backend patch alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261203-192815`
- Release state: `releases/achievement-20261203-192815/state.json`
- Previous backend/Web: `backend-20261202-170034` / `web-20261202-170034`
- Current backend/Web: `backend-20261203-192815` / `web-20261203-192815`
- Candidate image:
  `sha256:d0c5cb13b4ca308cd211c676a534da5cb2b7c1d8ff9694c5233fbfea432b29af`
- Previous/rollback image:
  `sha256:d7de1792764602927e68eb552ae88f7cdf2539b3a40cfeee0d8f637b8df53b97`
- Rollback tag: `easyspeak-api:rollback-20261203-192815`

## Artifact hashes

- Backend archive SHA-256:
  `af475a545469404e4119ee5abdb9aa34c6e03d2bd5a01d563087e52d2791eb0d`
- Web archive SHA-256:
  `fd1951c6aa94f95c385ae893be190682ba9489a095d6fded62028f3d54a2eae3`
- Public index SHA-256:
  `c8a003ff1c0e5612c6707f0253027f076d8217aed9e105b6615c6a00b542a7c0`
- Public service worker SHA-256:
  `350ebea1ddb64497c2ed51e1fe4d3342dcc10e7386115985d093d2754c4c853b`
- Public main JS (`assets/index-D7TuwzSq.js`) SHA-256:
  `7aa62381f9588610759de1b7d3e5673be5cbc082d44fe2348cc9d3cad8bbebcc`
- Public main CSS (`assets/index-DomKY-Qg.css`) SHA-256:
  `39fd0bbd09df6e9d90673690e07c4370ede8504da7f539cc5995dba081c638bd`
- Database backup: `database.dump`, 845825 bytes, SHA-256
  `9cc86098a5a70928efa2e04e807b8b71add692039d15d59f9f307161529359ea`.

## Verification

- Targeted backend unittest (`test_autofill`, `test_email_auth`, `test_difficulty_content`, `test_admin_content_ai`): 69/69 passed.
- Web lint/build (`npm run lint && npm run build`): 0 lint errors, build succeeded.
- Playwright (`answer-audio-assets.spec.ts`, `completion-audio.spec.ts`, `auth-lifecycle.spec.ts`, `admin-workspace.spec.ts`, `publishing-ui.spec.ts`, `audio-email-difficulty.spec.ts`): 121/121 passed; `changelog.spec.ts`: 26/26 passed.
- Isolated candidate-image smoke (`audio_email_difficulty_release_smoke.py`) passed on server (`{"status": "ok", "version": "0.25.0"}`).
- PostgreSQL startup migration verified on `easyspeak-db-1`: `email_otps` created; `daily_content.uq_date_difficulty` and `content_revisions.uq_revision_scheduled_date_difficulty` active; `109 / 109` existing users backfilled.
- Live 163 SMTP login check inside `easyspeak-api-1`: `smtp.163.com:465` SSL login returned `OK 250`.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.25.0"}`.
  - Public `/`, `/sw.js`, `/assets/index-D7TuwzSq.js`, and `/assets/index-DomKY-Qg.css` returned `200` and matched manifest SHA-256 byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261203-192815
umask 022
python3 release_audio_email_difficulty.py rollback \
  --release 20261203-192815 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
