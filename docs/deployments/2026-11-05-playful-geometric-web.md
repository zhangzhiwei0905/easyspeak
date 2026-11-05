# Web Release 20261105-154911: Playful Geometric

Date: 2026-11-05, Asia/Shanghai.
Public site: `https://easyspeak.amazingzz.xyz`.
User explicitly approved deployment after reviewing the local application.

## Scope

- Published the verified Web/PWA frontend from the current `web/dist`.
- Paper/white surfaces, graphite outlines, violet actions, mint progress,
  local Host Grotesk/Instrument Sans fonts and light/dark appearance.
- Responsive Library grouping/category strip and readable mobile quiz summary.
- Preserved real learning/review/quiz/favorites/achievement/SMS integration.
- No backend build, container restart, configuration change, migration,
  database restore, user login/SMS, native build or app-store publication.
- No Git commit or staging of unrelated dirty files.

## Compatibility Boundary

The live backend exposes existing SMS/daily/review/quiz/learn/achievement
routes but does not expose `/api/v1/conversation/token`.
The release is built with `EASYSPEAK_CONVERSATION=0` so the unreleased local
conversation entry/route is not exposed. Direct `/conversation` navigation
returns to Home. This does not deploy the separate ElevenLabs backend work.

Default development behavior remains enabled for ongoing voice work.
The release command also clears demo/mobile/API-prefix overrides:

```sh
cd web
env -u EASYSPEAK_DEMO -u EASYSPEAK_MOBILE -u VITE_API_BASE \
  EASYSPEAK_CONVERSATION=0 npm run build
```

## Release Layout

All server paths are relative to `/home/zhangzhiwei/apps/easyspeak`.

- Live `web` symlink: `releases/web-20261105-154911`.
- Previous target retained: `releases/web-20261103-084622`.
- Prepared compatible rollback: `releases/web-rollback-20261105-154911`.
- Uploaded artifacts/helper: `releases/upload-web-20261105-154911/`.
- State/manifest: `releases/web-deployment-20261105-154911.json`.

`deploy/release_web.py` stages a new directory, verifies the uploaded archive
and every manifest file, retains missing old resources without overwriting
new ones, prepares rollback, checks for concurrent live changes, and activates
by atomic symlink replacement. The old destructive `deploy.sh` was not used.
No Nginx reload was necessary.

The rollback tree retains old index/SW/manifest while also serving the new
hashed resources for browsers that loaded the new index before a rollback.
Five isolated release-helper tests cover integrity checks, stale-live rejection,
resource retention and activation/rollback behavior. No live rollback was needed.

## Integrity

- Archive SHA256:
  `25f78027c2122b097f9f6d0fe5fde971ed47b2c22dcbde21c6e266e3cd4913a8`.
- Published index SHA256:
  `27fbaa82a920ba59f68a6ccf1edd3f427547c5b10936b0bff6a89a1fb03beac7`.
- Previous index SHA256:
  `1476f8088957c85d179182cd8133579c04813e58f536f0bf5141be85427cc814`.
- Main JS: `/assets/index-ZJmYKYBn.js`.
- Main CSS: `/assets/index-DRsMZ0Qr.css`.
- 63 uploaded files verified byte-for-byte through the public HTTPS endpoint.
- Previous `/assets/index-BNQAyhJk.js` and `/assets/index-BJ0t29vV.css`
  remain accessible with JavaScript/CSS MIME types.

## Verification

- Earlier complete frontend regression: 114 passed.
- Additional pre-deployment Profile/demo regression: 24 passed.
- Lint and production build pass; pre-existing main chunk-size warning remains.
- Built-artifact smoke verifies login/theme, Profile, hidden voice entry and
  `/conversation` fallback against mock data.
- Public routes `/`, `/library`, `/vocab`, `/profile`, `/settings`,
  `/practice/review`, `/practice/quiz`, `/learn/1/phrase` serve the new index.
- Fonts, manifest, images and generated resources match local hashes.
- `sw.js` retains `Cache-Control: no-cache`.
- Public real-browser login at 390px and 1440px, light and dark:
  no page errors, no non-API asset failures, no document overflow, both fonts
  loaded, active theme and theme-color metadata correct.
- First-visit PWA reaches `activated`, controls the page, and caches both shared
  fonts. Verification polls the current registration through initial activation
  and any automatic reload rather than relying on an early `ready` snapshot.
- API health returns `{"status":"ok","version":"0.1.0"}`.
- API container remains `9bf76d5704f1...`, started 2026-11-03T13:08:16Z.
- Database remains `ea3dee60e414...`, started 2026-10-27T06:48:25Z, healthy.
- Backend symlink remains `releases/backend-20261103-084622`.

Local evidence: `.stitch/deployments/20261105-154911/` contains HTTP checks,
browser/PWA checks, server state and four public login screenshots.
No production user phone, token or credential is included.

Physical-device installation and old-installed-client PWA upgrade behavior
were not exercised. Real SMS delivery, microphone/AI and learning submissions
were deliberately not used as deployment smoke checks.

## Rollback

If this is still the active release:

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261105-154911/release_web.py rollback --release 20261105-154911 --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261105-154911 --root /home/zhangzhiwei/apps/easyspeak'
```

Then verify the public entry hash and API health. Do not delete release
directories or restore the database as part of this frontend rollback.
