# v0.22.2 - two-step SMS login with +86 dial code and 6-box OTP page - 20261130-194500

Date: 2026-11-30 19:45:00 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.22.1 -> 0.22.2** (PATCH, two-step SMS login UX upgrade).
- Work commit: `db323b2`.
- Release metadata commit: `2a6a1ed`.
- Web release identity: `20261130-194500`; changelog label
  `2026-11-30 19:45:00` Asia/Shanghai.
- Public health after activation:
  `{"status":"ok","version":"0.22.2"}`.

## Shipped behavior

Refactored `web/src/components/AccessGate.tsx` and `.gate*` styles in
`web/src/styles/experience.css`:
- Added fixed `+86` China Mainland calling code prefix alongside the phone
  number input, with automatic normalization when pasting numbers containing
  `+86`, `0086`, or spaces.
- Split verification into a dedicated second screen (`输入验证码`) with 6
  individual OTP digit boxes supporting auto-advance, Backspace step-back,
  arrow-key navigation, full-code paste / `one-time-code` autofill, and
  automatic submission once all 6 digits are filled.
- Added 60-second resend countdown (`重新发送验证码`) and back-to-phone edit
  actions (`返回` / `修改手机号`) on the verification screen.

## Guarded deployment

`deploy/release_web_progress.py` deployed a config-only backend version bump
(`app/config.py`) plus the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261130-194500`
- Release state: `releases/achievement-20261130-194500/state.json`
- Previous backend/Web: `backend-20261130-175430` / `web-20261130-175430`
- Current backend/Web: `backend-20261130-194500` / `web-20261130-194500`
- Candidate image:
  `sha256:eac567c57c4c2294fff3b141941243bfd2c24408873ced79f7b4e590a3fc973b`
- Previous/rollback image:
  `sha256:4e807fd2d46450348b92842721a00ad7bc7a8bbe8ebc17ba5019b4524837df41`
- Rollback tag: `easyspeak-api:rollback-20261130-194500`

## Artifact hashes

- Backend archive SHA-256:
  `7d63eed3aa2c6a79ab5757745b64415ce4f38baf1bf25bc1eba45a617f5793ae`
- Web archive SHA-256:
  `138a2cfcf160e2ce7c1624d9976d232ad4eba26b9e8664ca483bc2a2918973df`
- Public index SHA-256:
  `5e4a849bd888a87e233e49601dacbb5e2b1d27c138039e9afa3b51ca7fdbfefa`
- Public service worker SHA-256:
  `928bd22d1318162658a747634f0608181e1c504f248d488b6b7e0fb3525306fc`
- Public main JS (`assets/index-CcdOoT3r.js`) SHA-256:
  `f2efb2fd1fc4531a75644a593e60f933098930d8e0f494d08605fae26b539bfd`
- Database backup: `database.dump`, 673210 bytes, SHA-256
  `5aa4c39ad4c6502594832b78b6a1037a2cf1cbb046b4ebd12af5efe65d1b0acb`.

## Verification

- Frontend build (`tsc -b && vite build`): passed.
- Playwright login/auth regression suite: 38/38 passed.
- Playwright changelog suite (`tests/changelog.spec.ts`): 22/22 passed.
- Isolated candidate-image smoke passed with production database untouched.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` → `{"status":"ok","version":"0.22.2"}`.
  - Public `/`, `/sw.js`, and `/assets/index-CcdOoT3r.js` matched manifest
    SHA-256 byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261130-194500
umask 022
python3 release_web_progress.py rollback \
  --release 20261130-194500 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```
