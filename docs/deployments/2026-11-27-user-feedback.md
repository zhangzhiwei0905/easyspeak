# v0.22.0 - user feedback reward and settings polish - 20261127-113230

Date: 2026-11-27 11:32:30 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.21.3 -> 0.22.0** (MINOR, new user-facing feedback + quota reward feature).
- Work commit: `db0eae2`.
- Release metadata commit: `2f443d5`.
- Web release identity: `20261127-113230`; changelog label
  `2026-11-27 11:32:30` Asia/Shanghai.
- API activation: `2026-11-27T03:34:03.453440892Z`
  (`11:34:03` Asia/Shanghai).
- Web activation: `2026-11-27 11:34:07.975010325` Asia/Shanghai.
- Public and server-local health after activation:
  `{"status":"ok","version":"0.22.0"}`.

## Shipped behavior

- Added user feedback submission (`POST /api/v1/feedback`, `GET /api/v1/feedback/mine`)
  backed by the new `user_feedbacks` table (created automatically at startup).
- Added admin feedback moderation (`GET /api/v1/admin/feedback`,
  `POST /api/v1/admin/feedback/{id}/accept`,
  `POST /api/v1/admin/feedback/{id}/reject`) under `/admin` → 用户管理 → 用户反馈.
  Accepting a pending feedback item atomically credits 600 seconds (10 minutes)
  of AI conversation quota with a `kind="feedback"` ledger entry and blocks
  duplicate acceptance with HTTP 409.
- Simplified the Settings page footer to display only the app name and slogan
  (`EasySpeak` / `Made for English Learners`), removing the build timestamp and
  backend version suffix.

## Guarded deployment

`deploy/release_user_feedback.py` reused the guarded feedback flow with an exact
six-file backend patch (`app/config.py`, `app/main.py`, `app/models/__init__.py`,
`app/models/feedback.py`, `app/schemas/feedback.py`, `app/routers/feedback.py`)
built from a clean `git archive HEAD` snapshot, preserving all other live
backend modules untouched.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261127-113230`
- Release state: `releases/achievement-20261127-113230/state.json`
- Previous backend/Web: `backend-20261127-093830` / `web-20261127-093830`
- Current backend/Web: `backend-20261127-113230` / `web-20261127-113230`
- Candidate image:
  `sha256:c75f4f8c5a20f4af1fc77f8768cabb3a85e57fe1a734b2dbdfe0a856a31167f6`
- Previous/rollback image:
  `sha256:47136d4cb88107917768bbf2f52f14b220a4634145eed5be8d3f22b3d6731fb3`
- Rollback tag: `easyspeak-api:rollback-20261127-113230`

## Artifact hashes

- Manifest SHA-256:
  `eb0ad76b8aef73f8e52bcfad1776396e1129131c9b643fd00a47b94a4d54d74f`
- Backend archive SHA-256:
  `1948dfb0aa83f80b9f55fbba34c00446c0e43a4d5d55e85fb5e7ad1b472fc6a6`
- Web archive SHA-256:
  `d5927873063558e8d576dd6014c9577ac9963517a6c9a0660eaf3329bd542352`
- Public index SHA-256:
  `60f2b8afd2e6cb3c467a619aa2934ce9a3ff77b9b0b6791e0eabed545d78b9c1`
- Public service worker SHA-256:
  `33d49142765d04bc7c4bd30f824190cef3d9dfd82f575b6ad2eaab2f8edf6bfb`
- Public main CSS (`assets/index-2_aPqHAZ.css`) SHA-256:
  `ac6790ec37f64c527597a619483a86e3ceb5afb166c56ee0456af029c83e8cd37`
- Public main JS (`assets/index-CGWuAIm3.js`) SHA-256:
  `5428320b2ad0654a200c6711d0fa320210a2c768bce5a9aa3912cdcac13126de`
- Database backup: `database.dump`, 642883 bytes, mode `0600`, SHA-256
  `e07ac8a55755efdf623c5cf9f8cec2a270dcb728080b76a6484fbd079905ecf4`.

## Verification

- Backend pytest (`tests/test_feedback.py`): 3/3 passed.
- Playwright (`tests/feedback.spec.ts`, `tests/changelog.spec.ts`): 22/22 passed.
- Candidate-image isolated SQLite smoke (`user_feedback_release_smoke.py`) passed
  with network disabled.
- Live database verified `user_feedbacks` table exists.
- Public `/api/v1/health`, `/`, `/sw.js`, `/manifest.webmanifest`, main CSS and
  main JS returned `200` and matched the release manifest byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261127-113230
umask 022
python3 release_user_feedback.py rollback \
  --release 20261127-113230 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```

After rollback, verify public `/api/v1/health`, `/` and `/sw.js`.
