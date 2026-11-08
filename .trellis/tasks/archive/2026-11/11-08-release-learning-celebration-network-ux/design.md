# Release Design

## Scope

Frontend-only static release. The existing backend already reports `0.4.0`, so
the release adds the missing retrospective `0.4.0` Settings entry rather than
bumping or redeploying the backend.

## Release Path

1. Update and test `APP_CHANGELOG`, then build with demo/mobile/API overrides
   removed and default conversation support enabled.
2. Run `release_web.py pack` into a timestamped local artifact directory.
3. Upload the archive, manifest and release helper with `scp`.
4. Run server-side `prepare`, which verifies the upload, stages a new release,
   merges missing old resources and creates a compatible rollback tree.
5. Run `verify_mobile_learning_release.mjs` against a local production preview,
   then `activate` on the server. Activation rechecks live-state integrity and
   local API health before replacing the symlink.
6. Run the same verifier against public HTTPS and record hashes, evidence and
   rollback instructions.

## Rollback

Only while this release is live, invoke the uploaded helper's `rollback` action
with the same release/folder/root. It restores the previous index/SW while
retaining both old and new hashed assets. No database restore or container
operation is part of rollback.
