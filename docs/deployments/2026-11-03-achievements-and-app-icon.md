# Release 20261103-084622: Fresh Achievements And App Icon

Date: November 3, 2026, Asia/Shanghai.
Public site: `https://easyspeak.amazingzz.xyz`.

## Released

- Fresh book-and-sprout application artwork on sign-in and beside EasySpeak.
- Six achievement families and sixteen progressively detailed collection images.
- Real learning/review/quiz feedback after successful saves, combined awards and
  permanent historical collections using shared Shanghai activity dates.
- Production collection details separated from design previews.
- No new database columns, achievement IDs or qualification thresholds.
- No native binary publication, device installation or app-store submission.

## Safety And Scope

The old `deploy.sh` clears the live static directory, so it was not used.
`deploy/release_achievements.py` staged new versioned directories, retained old
hashed resources and switched symlinks only after the new API passed checks.

The backend was copied from the existing server version, with exactly ten
achievement-related router/schema/utility files overlaid. Server credentials,
dependencies, Dockerfile and unrelated backend code were preserved.

Database and rollback artifacts remain on the server:

- State: `~/apps/easyspeak/releases/achievement-20261103-084622/state.json`.
- PostgreSQL custom dump: same directory, `database.dump`, 314656 bytes.
- Dump SHA256: `186dec213175f3d6a0097b9883e373dc7810fa2d675d324bc99b03e54a79c3fe`.
- Backup directory private; dump permissions0600. `pg_restore --list` succeeded.
- Previous API image tagged `easyspeak-api:rollback-20261103-084622`.
- Previous image ID:
  `sha256:365cda9cf879af1f3beeef52429690eabd732085081ca1f25add3ea0500c641d`.
- New image: `easyspeak-api:achievements-20261103-084622`.
- New image ID:
  `sha256:b4287756e780475a2c232ada94ff4db8b41b4915bd1448d525839c458bf6bb9e`.

Before recreation, Compose's resolved database URL was compared to the running
container and confirmed identical, without printing credentials.

## Active Directories

- Web: `~/apps/easyspeak/web` ->
  `releases/web-20261103-084622`.
- Backend: `~/apps/easyspeak/backend` ->
  `releases/backend-20261103-084622`.
- Previous web: `releases/web-20261102-175105`.
- Previous backend preserved as `releases/backend-original-20261103-084622`.
- Deployment tools/upload manifest:
  `releases/upload-20261103-084622/`.

## Cache Handling

Nginx caches icons for one week. New references use
`/icons/app-20261103-{180,192,512,maskable-512}.png`, including HTML touch icons,
the manifest and app-side branding. Legacy paths remain available.

Old main resources remain accessible from the new web root:

- `/assets/index-tMFvdYLT.js`.
- `/assets/index-Buwb2yf7.css`.

The release retains previous hashed chunks and Workbox scripts. Existing PWA
clients use the normal “有新版本可用” / “更新” flow outside practice.

## Verification

- Lint and Web/PWA build passed.
- Frontend:73/73 passed excluding only the two previously isolated learning-page
  cases documented in `design/achievement-redesign/VERIFICATION.md`.
- Backend:146/146 passed. Publication visibility was fixed in the test fixtures
  for enrichment/progress tests so results do not depend on being before09:00;
  production publication rules were not changed.
- New image exercised against an isolated SQLite database with networking
  disabled: actual progress/report saves, first award, repeat/no duplicate,
  invalid report rejection, collection and profile consistency. No production
  account data was written by this smoke test.
- Running container's ten backend file hashes match the upload manifest.
- Live OpenAPI schemas expose feedback on learn/report, review/complete and
  quiz/submit.
- API health passed; PostgreSQL remains healthy.
- Public index SHA256 matches local build:
  `3a35897032287f596cfbbdd128140f3dc8b069fa9f453bb4dbbbb91fe2f8850d`.
- All four new icons and twenty-two fresh achievement images returned200 and
  matched local SHA256 hashes.
- Public browser sign-in checked at390px and1440px: new image loaded, no
  horizontal overflow, no page errors. Screenshots saved under
  `design/achievement-redesign/screenshots/live-sign-in-*.png`.
- Missing Authorization returns the existing required-header422; invalid JWT
  returns401. No real user login/SMS or production learning submissions used.

## Rollback

```bash
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-20261103-084622/release_achievements.py rollback --release 20261103-084622 --root /home/zhangzhiwei/apps/easyspeak --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-20261103-084622'
```

Rollback restores the prior backend source/image and an old-index web release
that also retains new asset URLs for clients that briefly received the new
index. It does not automatically restore PostgreSQL: no schema migration was
performed, and restoring an old snapshot would erase subsequent user activity.

Rollback artifacts and helper were prepared, but a live rollback was not
exercised. PostgreSQL concurrent award delivery and physical-device native
launcher appearance remain outside this deployment verification.
