# Release Changelog Correction 20261106-085119

Date: November 6, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.

## Cause And Correction

The November 5 mobile-learning release wrote a deployment document but omitted
its changes from Settings' user-visible `APP_CHANGELOG`. This violated the
release verification contract in `.trellis/spec/frontend/web-experience.md`.

Correct the existing v0.2.0 release entry to include IME search, single-tap
lookup/favorites, disabled lookup during learning, transcript and cross-platform
permission-copy changes. Retain the original release date (2026-11-05) and
version: this is a retrospective correction, not a new backend version.

## Prevention

- `web/tests/changelog.spec.ts` checks the shipped feature summary and verifies
  Settings' version/date/full summary at 390px and 1440px.
- `verify_mobile_learning_release.mjs` now visits Settings in the actual
  compiled bundle, compares its newest entry to the source, and checks its
  version against the live health endpoint.
- The spec explicitly distinguishes deployment records/journals from
  user-visible release notes; a deployment is not complete without both.

## Deployment And Verification

- Frontend release: `releases/web-20261106-085119`.
- Previous frontend: `releases/web-20261105-212542`.
- Compatible rollback: `releases/web-rollback-20261106-085119`.
- Uploaded artifacts: `releases/upload-web-20261106-085119`.
- State: `releases/web-deployment-20261106-085119.json`.
- Archive SHA256: `53e76aa47e685038e85e86f28d3daf88adf4ec308d70d63dc7161df5b1376b81`.
- Index SHA256: `f6a355d914298bda29129fbc74d9c4a430015b5014a7bdec12ca9aa699dab819`.
- Main JS: `/assets/index-DAPjW9cP.js`.
- 63 public resources match local hashes; seven old resources retained.
- Changelog tests: 3 passed. Static release-helper tests: 5 passed.
- Lint/build passed; existing chunk-size advisory remains.
- Local production-bundle and public HTTPS verification passed at 390/1440px.
  Public evidence includes the visible version/date/full summary and Settings
  screenshots under `.stitch/deployments/20261106-085119/`.
- API health remains `ok`, version `0.2.0`. Invalid voice authorization is
  rejected. Authenticated UI verification used isolated mocked APIs.
- API container `9292ef71cb69...` and DB container `ea3dee60e414...` retained
  their IDs and start times. No backend build/restart, database changes, image
  generation, production account writes or paid calls.
- The full frontend suite was not rerun for this text-only correction; the
  preceding release's 138 passing tests remain historical evidence.

## Rollback

Server root: `/home/zhangzhiwei/apps/easyspeak`.

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261106-085119/release_web.py rollback --release 20261106-085119 --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261106-085119 --root /home/zhangzhiwei/apps/easyspeak'
```

Use only while this is the current release. Do not restore a database backup.
