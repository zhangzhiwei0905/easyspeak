# Mobile Learning Quality Release 20261105-212542

Date: November 5, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.
The user authorized deployment, commit and task archival, with artwork deferred.

## Scope

- Frontend-only release of vocabulary IME composition, global-search submission
  and stale-result fixes.
- Expanded-phrase single-tap lookup; active learning no longer enables
  dictionary lookup.
- Body-portalled dictionary popup fixes pointer interception on the favorite
  action. Lookup words match the API's 32-character maximum.
- Separate user/agent transcript identities and platform-neutral user copy.
- English conversation prompt is documented but the live Agent prompt was not
  modified by this deployment.
- No image generation, provider subscription change, API deployment, migration,
  content import, SMS, paid voice session, native build or app-store submission.

## Release Integrity

Paths below are relative to `/home/zhangzhiwei/apps/easyspeak`.

- Live frontend: `releases/web-20261105-212542`.
- Previous frontend: `releases/web-20261105-175044`.
- Compatible rollback: `releases/web-rollback-20261105-212542`.
- Upload: `releases/upload-web-20261105-212542`.
- State: `releases/web-deployment-20261105-212542.json`.
- Archive SHA256: `a7d1a1d8ab2e2e0f89ab37a43e9367f80cb3004e8dc684e15541283f18750550`.
- Published index SHA256: `e95dfe7b0683349d2000e6eb6920e997e25b939664bef1dde064a4596d99cbf2`.
- Previous index SHA256: `2138bf5faecdb16483466c552442e3ac28b738a76eeeb993377ffa54c832b7cb`.
- Main JS: `/assets/index-Bn7IuXzJ.js`.
- Main CSS: `/assets/index-BUo1U2gp.css`.
- 63 uploaded resources verified through public HTTPS; four missing historical
  resources retained during staging.

Build with demo/mobile/API-prefix overrides cleared and conversation enabled.
`release_web.py` verified archive/file hashes and concurrent-live state,
prepared rollback, then atomically changed the static symlink. No Nginx reload
or container restart was needed.

## Runtime Preservation

- API remains `9292ef71cb69fba0f5adb1ea5334d19591bd6a711d405024652d7f7473c8ee97`,
  started `2026-11-05T12:55:47.193977112Z`.
- Database remains `ea3dee60e4141398b25bc532f0fb36afe1fb94203f8091f4850df556348d50df`,
  started `2026-10-27T06:48:25.388331556Z`.
- API health is `ok`, version `0.2.0`.
- Effective server image-generation setting is `False`; no environment change
  was needed. Existing fallback pictures stay in place.

## Verification

- Previous final full suite: frontend **138 passed**, backend **175 passed**.
- Release helper safety tests: **10 passed**.
- Fresh production build and lint: passed.
- `verify_mobile_learning_release.mjs` passed against the local production
  preview and the published HTTPS site.
- At 390px and 1440px, the actual published bundle passed isolated auth-gate,
  Chinese composition/commit, global search, word lookup/favorite, disabled
  learning lookup, conversation entry and overflow checks with no page errors.
- Authenticated UI used mocked APIs, not production account credentials.
  No production user writes and no paid calls were made.
- Public unauthenticated/invalid voice access remains rejected; SW is no-cache
  and retains NetworkOnly before the general API cache.

Evidence: `.stitch/deployments/20261105-212542/`, including manifest, checks and
mobile/desktop screenshots. Synthetic composition and mocked speech events do
not replace physical iOS/Android keyboard/audio testing.

## Rollback

Only while this release is still live:

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261105-212542/release_web.py rollback --release 20261105-212542 --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261105-212542 --root /home/zhangzhiwei/apps/easyspeak'
```

Then recheck public hashes and API health. Do not restore any database backup.

## November 6 Correction

The initial closeout omitted this release's changes from the user-visible
Settings changelog, despite the Trellis requirement. It was corrected in
frontend release `20261106-085119`, retaining the actual v0.2.0 release
version/date. The new release verifier checks the published Settings entry,
not only technical deployment documents. See
`docs/deployments/2026-11-06-changelog-correction.md`.
