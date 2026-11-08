# Learning Celebration And Network UX 20261108-193140

Date: November 8, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.

## Scope

- Publish the reviewed learning completion check-in and achievement ceremony,
  using the current `concept-20261106` achievement artwork.
- Publish quiz preparation elapsed time/status, cancellation, in-place retry,
  stale-response isolation and platform-accurate offline guidance.
- Keep QuizResult and Review presentation unchanged.
- Add the retrospective `0.4.0` Settings entry for the already-deployed quota,
  recharge, redeem and library changes plus these frontend improvements.

This is a frontend-only static release. No backend/native shell deployment,
configuration change, migration, container restart, production data write or
paid provider call was performed.

## Release Identity

- Live frontend: `releases/web-20261108-193140`.
- Previous frontend: `releases/web-20261107-210345`.
- Compatible rollback: `releases/web-rollback-20261108-193140`.
- Uploaded artifacts/helper: `releases/upload-web-20261108-193140`.
- State: `releases/web-deployment-20261108-193140.json`.
- Archive SHA256: `52932fc7252d566c0f1a298831062213c83a0e8862fbe00cd007af634382466f`.
- Index SHA256: `7a5b018c4fe26bf6fd490597d950ba6fa1edfb11c234aed4ba3d27a949909a34`.
- Previous index SHA256: `eca037633f4b769a8689c06a16a237be4ed3ba6e6b1122f2443c1d9760635d65`.
- Main JS: `/assets/index-B0GUIWdy.js`.
- Main CSS: `/assets/index-hSW9o3CG.css`.
- Four previous resources were retained for existing clients.

## Verification

- Changelog Playwright tests: 3 passed at 390px and 1440px.
- Static release-helper tests: 5 passed; lint and production Web/PWA build passed.
- The build used production defaults with demo/mobile/API overrides removed and
  conversation support enabled. The existing chunk-size advisory remains.
- Local production-preview verification passed: 91 resource hashes, no browser
  errors, complete visible `0.4.0` changelog at 390px and 1440px.
- Public HTTPS verification repeated the same 91 resource/hash and browser
  checks successfully. Service Worker API caching remains NetworkOnly and
  `sw.js` retains `Cache-Control: no-cache`.
- Five additional public-bundle tests passed with isolated mocked APIs:
  achievement save aggregation/ceremony/artwork/reduced motion, quiz cancel,
  in-place retry, stale-response isolation and offline guidance.
- Public `/api/v1/health` remains `{"status":"ok","version":"0.4.0"}`.
  Invalid voice authorization is still rejected with 401.
- Visual evidence and `verification.json` are under the local, unversioned
  `.stitch/deployments/20261108-193140/` directory.
- The feature implementation quality gate previously completed with 257
  frontend tests passing; affected audio coverage also passed sequentially.

## Runtime Baseline

- API container: `easyspeak-api-1`, ID `881a26ad43c1`, image `easyspeak-api`,
  still `Up 2 hours` before and after activation.
- DB container: `easyspeak-db-1`, ID `ea3dee60e414`, image
  `postgres:16-alpine`, still `Up 12 days (healthy)` before and after activation.
- Server preparation left the live symlink unchanged until explicit activation.
  Activation rechecked staged hashes, previous live state and local API health.

## Rollback

Server root: `/home/zhangzhiwei/apps/easyspeak`.
Use only while `20261108-193140` is the current release:

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261108-193140/release_web.py rollback --release 20261108-193140 --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261108-193140 --root /home/zhangzhiwei/apps/easyspeak'
```

Rollback restores the previous index and Service Worker while retaining both
old and new hashed resources. Do not restore a database backup or restart
containers for this static frontend rollback.
