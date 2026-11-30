# v0.22.1 - dedicated review test account login - 20261130-175430

Date: 2026-11-30 17:54:30 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.22.0 -> 0.22.1** (PATCH, scoped Apple review login support).
- Work commit: `88d5596`.
- Release metadata commit: `a364da1`.
- Web release identity: `20261130-175430`; changelog label
  `2026-11-30 17:54:30` Asia/Shanghai.
- API activation: `2026-11-30T09:56:50.157298528Z`
  (`17:56:50` Asia/Shanghai).
- Web activation: `2026-11-30 17:56:55.775815387` Asia/Shanghai.
- Public and server-local health after activation:
  `{"status":"ok","version":"0.22.1"}`.

## Shipped behavior

Added optional `REVIEW_TEST_PHONE` and `REVIEW_TEST_CODE` settings in
`app/config.py` and single-phone constant-time verification in
`app/routers/sms_auth.py`. When both are configured in the server `.env`:
- `POST /api/v1/auth/sms/send` short-circuits for `REVIEW_TEST_PHONE` without
  calling Aliyun SMS or returning `dev_code`.
- `POST /api/v1/auth/sms/login` accepts `REVIEW_TEST_CODE` exclusively for
  `REVIEW_TEST_PHONE`; other registered phones remain completely isolated and
  `OTP_MASTER_CODE` stays disabled.

The dedicated review account was pre-created in production with its default
15-minute (900s) trial conversation quota.

## Guarded deployment

`deploy/release_review_auth.py` reused the guarded feedback flow with an exact
two-file backend patch (`app/config.py`, `app/routers/sms_auth.py`), built from
a clean `git archive HEAD` snapshot so all other live backend modules remain
untouched.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261130-175430`
- Release state: `releases/achievement-20261130-175430/state.json`
- Previous backend/Web: `backend-20261127-113230` / `web-20261127-113230`
- Current backend/Web: `backend-20261130-175430` / `web-20261130-175430`
- Candidate image:
  `sha256:4e807fd2d46450348b92842721a00ad7bc7a8bbe8ebc17ba5019b4524837df41`
- Previous/rollback image:
  `sha256:c75f4f8c5a20f4af1fc77f8768cabb3a85e57fe1a734b2dbdfe0a856a31167f6`
- Rollback tag: `easyspeak-api:rollback-20261130-175430`

## Artifact hashes

- Manifest SHA-256:
  `120961c5d5adbd5221ed730c45b4ee731b2798c60c69fcb0a7c2515ba0611616`
- Backend archive SHA-256:
  `0ec5f76641cf848be4285b7bb0c0ae0884e1ec6edb9202dd1d99ff1f1463be90`
- Web archive SHA-256:
  `fec8facee746400ec62f8fbaab77c183f8210887e69ff334c2b053b87fa9f157`
- Public index SHA-256:
  `739cc8942ad02cbe8e9b3b3bafead3c07ee5d28917054e321793b6677f251f18`
- Public service worker SHA-256:
  `60b73c2776dff31fd99489306e32b75280118d623da1e6f1caf3c43b1e6dfc97`
- Public main JS (`assets/index-CVO2IGfh.js`) SHA-256:
  `29e8883065fc364120fefd8971ecffb268d34427aaf75ea584a64ab480cac9cf`
- Database backup: `database.dump`, 655743 bytes, mode `0600`, SHA-256
  `6dbce0112bfb22667f9a51338a801abf0e165480bafae88b397d4777350ba037`.

## Verification

- Backend pytest (`tests/test_sms_auth.py`): 9/9 passed.
- Playwright (`tests/changelog.spec.ts`): 21/21 passed.
- Isolated candidate-image smoke passed with network disabled.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` → `{"status":"ok","version":"0.22.1"}`.
  - Review test phone `POST /api/v1/auth/sms/send` returned `200` with `dev_code: null`.
  - Review test phone `POST /api/v1/auth/sms/login` succeeded and `/api/v1/auth/me` returned authenticated.
  - Wrong code on review test phone returned `401`; review code on another registered phone returned `401`.
  - Public `/`, `/sw.js`, and main JS matched release manifest SHA-256 byte-for-byte.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261130-175430
umask 022
python3 release_review_auth.py rollback \
  --release 20261130-175430 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```

To disable the review test login at any time without code rollback, remove
`REVIEW_TEST_PHONE` and `REVIEW_TEST_CODE` from `~/apps/easyspeak/backend/.env`
and restart the `api` container.
