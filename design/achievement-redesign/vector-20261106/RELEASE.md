# Resource Release 20261106-202557

Date: November 6, 2026, Asia/Shanghai.
Public site: https://easyspeak.amazingzz.xyz.
Scope: website/PWA resources only. Backend and Settings version remain 0.3.6.

## Published

- 21 original-concept sticker SVGs plus a brand-mark comeback fallback under
  `/achievements/concept-20261106/`.
- New `/icons/app-20261106-{180,192,512,maskable-512}.png` and vector master.
- Asset references in achievement metadata, sign-in, navigation and manifest.
- Accuracy artwork resolves to the selected target, preserving qualification.
- Existing 17 award IDs, thresholds, progress and unlock behavior are unchanged.
- Extra concept stages remain resources, not additional awards.

## Isolation

Built in a private temporary directory from committed baseline
`b733ac2b348737d2cd02466a84a7ea74208f4e8c`, with exactly nine resource-reference
source files overlaid. See `prepare-release.mjs` for the allowlist.
Concurrent Admin and backend edits were excluded. The baseline local dist
entry matched the observed live entry before replacement.

Staged Admin source, changelog, feedback, persistence and styles were verified
byte-identical to that baseline. The production CSS filename and bytes remain
`assets/index-BBwVyark.css`. No backend/config/env/database/container changes,
version bump, service-worker policy change or native binary publication.

The API container remained
`2f0927139a438a5c9d73ca735a8d1fad4bff3de7e202bebcf17e1a4c28925721`,
started `2026-11-06T10:30:41.625982538Z`, throughout this release.

## Deployment

Existing `deploy/release_web.py` handled integrity checks, missing-resource
retention, rollback preparation, concurrent-live guard and atomic activation.

- Live: `/home/zhangzhiwei/apps/easyspeak/releases/web-20261106-202557`.
- Previous: `releases/web-20261106-195627`.
- Rollback: `releases/web-rollback-20261106-202557`.
- Upload/helper: `releases/upload-vectors-20261106-202557/`.
- State: `releases/web-deployment-20261106-202557.json`.
- Archive SHA256:
  `0d87a12714ab5ee19236404d668b0c1fd2b6e9e2f39445ca4bbf1fc13eb0a948`.
- Live index SHA256:
  `f3351cbe3c1653ba047dde2f44ac4e0b00b8217dad0eee755791818acfdfef12`.
- New application chunk: `/assets/index-DX0k88et.js`.

## Verification

- Isolated lint and TypeScript/PWA build passed.
- 38/38 focused achievement, feedback, brand and selected-vector tests passed.
- Parallel tests first interfered with the shared artifact folder and reused
  test server. Final successful run used an independent config, port 5196 and
  private artifacts. No unrelated application code was changed to fix this.
- Built and public checks verified 27 new resources against local SHA256.
- Sign-in and all 17 achievement tile image references load in the published
  bundle. Wall checks cover 360/390/768/1024/1440/1920px, light and dark,
  without overflow or page errors. Wall user/API data was locally intercepted;
  no production login, award backfill or learning write was performed.
- Actual public health stayed `ok`, version 0.3.6. Settings in the published
  bundle retained the existing 0.3.6 cover-management changelog and displayed
  that backend version; this resource-only hotfix intentionally did not edit it.
- All 22 prior fresh WebP illustrations, four prior dated PNGs and the old
  application chunk were verified byte-identical in the new release.
- Maskable artwork fits the center 80%-diameter safe circle.
- Screenshots: `release-checks/live/`; corresponding built checks:
  `release-checks/built/`.

Installed native iOS/Android launcher icons are unchanged. Web/PWA icon adoption
can depend on browser/OS refresh behavior and is not an app-store publication.

## Rollback

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-vectors-20261106-202557/release_web.py rollback --release 20261106-202557 --root /home/zhangzhiwei/apps/easyspeak --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-vectors-20261106-202557'
```

Rollback is prepared but was not exercised live. It restores the preceding
entry/SW and keeps new resource URLs available to briefly updated clients.
