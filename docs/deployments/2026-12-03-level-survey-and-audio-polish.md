# v0.26.0 - 3-step level survey, unified SFX loudness, next-day difficulty schedule & admin review grouping - 20261203-202437

Date: 2026-12-03 20:24:37 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.25.0"}`.
- Version: **0.25.0 -> 0.26.0** (MINOR: 3-step returning & new user level/scenario survey + admin distribution summary, simplified SFX/TTS loudness normalization without sound settings UI, Settings-only next-day 09:00 difficulty switching with any-tier fallback, and admin review queue date grouping + cover reuse).
- Work commit: `d85baf5`.
- Release metadata commit: `5e63bca`.
- Web release identity: `20261203-202437`; changelog label `2026-12-03 20:24:37` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-03 20:28:49` Asia/Shanghai (`2026-12-03T12:28:49.000571384Z`).
- Public health after activation: `{"status":"ok","version":"0.26.0"}`.

## Shipped behavior

- **3-step level & scenario survey (`v1`) + Admin distribution summary** (`backend/app/models/user.py`, `backend/app/main.py`, `backend/app/utils/difficulty.py`, `backend/app/routers/user.py`, `backend/app/routers/auth.py`, `backend/app/routers/sms_auth.py`, `backend/app/routers/email_auth.py`, `backend/app/routers/admin.py`, `backend/app/schemas/admin.py`, `web/src/components/OnboardingModal.tsx`, `web/src/pages/Admin.tsx`, `web/src/styles/components.css`, `web/src/styles/admin.css`):
  - Prompts both brand-new users and all existing returning users (`117 / 117` prod users with `survey_version = NULL`) once via `needs_level_survey(user)`.
  - 3 steps: (1) multi-select learning scenarios (`daily`, `work`, `drama`, `study`, `habit`, optional with skip), (2) switchable real sample themes (`追剧聊剧情` / `职场会议`) across `A1–A2`, `B1–B2`, `C1–C2`, and (3) confirm recommended tier with manual override and explicit next-day 09:00 notice.
  - Admin `UsersPanel` (`GET /api/v1/admin/users`) displays `survey_summary` (completion/skip/pending counts, 3-tier progress bars, and scenario breakdown) plus per-user `问卷状态` and `学习场景` in `UserDetailDialog`.
- **Audio simplification** (`web/src/lib/audio.ts`, `web/src/lib/nativeAudio.ts`, `web/src/pages/Settings.tsx`, deleted `web/src/lib/audioSettings.ts`):
  - Removed Settings「声音设置」UI while keeping hardware mute switch linkage for both SFX and TTS and unifying SFX relative gains (`correct: 0.22`, `wrong: 1.0`, `completion: 0.38`) against full-scale `1.0` TTS.
- **Settings-only next-day 09:00 difficulty schedule & any-tier fallback** (`backend/app/routers/daily.py`, `backend/app/routers/review.py`, `web/src/pages/Home.tsx`, `web/src/pages/Settings.tsx`):
  - Removed Home tier switcher (read-only CEFR pill remains); changes after initial onboarding/survey save in `difficulty_effective_date` and apply at next business day 09:00 (`effective_difficulty_for_date`). Missing historical tiers fall back to `intermediate`, then any visible tier for that date.
- **Admin review queue & generation polish** (`backend/app/routers/admin.py`, `backend/app/utils/content_gen.py`, `backend/app/utils/publication.py`, `web/src/components/ContentReviewQueue.tsx`):
  - Emits `.admin-review-date-bar` before every date group and orders same-date rows `beginner -> intermediate -> advanced`.
  - Tightens film/TV quote relevance in `DEFAULT_DAILY_PROMPT`, auto-inherits same-day sibling cover `image_path` in `stage_content()`, and reports `cover_status: "done"`.

## Post-deploy production cleanup

Executed cleanly inside `easyspeak-api-1` after backend rollout:

- Deleted stale custom `app_settings` row `prompt.daily_content` (`len=1268`, lacked `{difficulty_guide}`) so production reverts to `DEFAULT_DAILY_PROMPT`.
- Backfilled `image_path` on 5 pending `content_revisions` from same-day siblings (`0` pending/approved revisions missing covers afterward):
  - `2026-12-04` (`advanced`, `36d9f1fc45db47269f8d5860a3115d61`) & (`beginner`, `55a4d5027d064fbfb123bacf1b6747f1`) -> `944c3a3b7b6b1be0bd32c5ab5498dea3d7ab3bb0a5d19fc4e7aa651616332443.webp`
  - `2026-12-05` (`advanced`, `9f4bea1e50ca4bd9b74377e54f0ac7f3`) & (`beginner`, `d40178c2fe9d4117935fbe0426a6dff0`) -> `0c06da0d7443800c9a69e9e534b4a1d09d82f7d41652701a7848c77b60ff855d.webp`
  - `2026-12-07` (`beginner`, `087f686e0a7844c5a02722f2b05d4b4b`) -> `3552c47677f9b007e8116a569361d8c4a3753145a83264b88e01c275d47fe7c4.webp`

## Guarded deployment

`deploy/release_level_survey_v026.py` deployed a scoped 15-file backend patch alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261203-202437`
- Release state: `releases/achievement-20261203-202437/state.json`
- Previous backend/Web: `backend-20261203-192815` / `web-20261203-192815`
- Current backend/Web: `backend-20261203-202437` / `web-20261203-202437`
- Candidate image: `sha256:719da42d1b9be90117e31bad30460380e4dbbdefac97fa4889921f5ec3725a0c`
- Previous/rollback image: `sha256:d0c5cb13b4ca308cd211c676a534da5cb2b7c1d8ff9694c5233fbfea432b29af`
- Rollback tag: `easyspeak-api:rollback-20261203-202437`

## Artifact hashes

- Backend archive SHA-256: `91156c456d97e65b7afd340709adc4cfc56394bab0d217059dc577431578bdf4`
- Web archive SHA-256: `aedb96cf0d7a5f88a54ada29f120631d3d2728b964685fab6dc39da062cc2e42`
- Public index SHA-256: `5e80f007b1640ff5204da47cb08965d4e860183c8b7b7a9af7067d025f37c506`
- Public service worker SHA-256: `7d1af1bd5eb7c73e44f72a8958128b059b80e99cda7c463c568f8906b7d9bf32`
- Public main JS (`assets/index-CY8w2gr1.js`) SHA-256: `a3f508c30273373fb25fcdde556003ab35d18ee65272d06ba4ef7a5bbd0a7288`
- Public main CSS (`assets/index-SijNonh0.css`) SHA-256: `6b4d2da398f592b50a029e9b54915c007cdf9378254b9a8fc564dd30896dfc5b`
- Database backup: `database.dump`, 896489 bytes, SHA-256 `ff10be38bf0b09d7ba1c95bb70fa8d822bb29a683f30ecfaced885b76d8f9aa0`.

## Verification

- Backend unit tests: `test_difficulty_content`, `test_email_auth`, `test_autofill` (24/24 OK) and `test_admin_content_ai` (47/47 OK).
- Frontend lint/build (`cd web && npm run lint && npm run build`): 0 lint errors, clean build.
- Playwright E2E: `audio-email-difficulty.spec.ts` (3/3 passed) and `changelog.spec.ts` (27/27 passed); `admin.spec.ts`, `admin-workspace.spec.ts`, `publishing-ui.spec.ts`, `auth-lifecycle.spec.ts`, `answer-audio-assets.spec.ts`, and `completion-audio.spec.ts` (126/126 passed on code prior to finalizing test selector & changelog release prep).
- Isolated candidate-image smoke (`level_survey_v026_release_smoke.py`) passed on server (`{"status": "ok", "version": "0.26.0"}`).
- PostgreSQL startup migration verified inside `easyspeak-api-1`: all 6 `users` columns present (`missing_user_cols: []`), `117` existing users pending `v1` survey, `SMTP_USER` active (`18***@163.com`).
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.26.0"}`.
  - Public `/`, `/sw.js`, `/assets/index-CY8w2gr1.js`, and `/assets/index-SijNonh0.css` returned `200` and matched manifest SHA-256 byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261203-202437
umask 022
python3 release_level_survey_v026.py rollback \
  --release 20261203-202437 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
