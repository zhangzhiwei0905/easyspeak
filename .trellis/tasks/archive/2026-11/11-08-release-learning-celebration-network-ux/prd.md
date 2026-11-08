# Deploy Learning Celebration and Network Experience

## Goal

Publish the reviewed frontend changes from commit `2bfdd2a` to
`https://easyspeak.amazingzz.xyz` using the guarded static-release workflow.

## Requirements

- Correct the missing user-visible `0.4.0` changelog entry so Settings matches
  the live backend version and describes the quota release plus this frontend
  update. Do not invent a new backend version.
- Build a normal Web/PWA bundle with production defaults, not a mobile/demo
  build and not with conversation features disabled.
- Use `deploy/release_web.py`: pack hashes, upload to a new versioned folder,
  prepare without activation, verify, then atomically activate.
- Retain previous hashed resources and prepare a compatible rollback tree.
- Do not change backend code/configuration, restart containers, run migrations,
  write production user data, call paid providers, or deploy native app shells.
- Leave all unrelated design screenshots and untracked reference images intact.
- Record release evidence and an exact rollback command in `docs/deployments/`.

## Acceptance Criteria

- [x] Changelog and release-helper tests, lint and production build pass.
- [x] Local production-bundle verification passes at 390px and 1440px.
- [x] Server preparation verifies archive/file hashes and preserves the live
  target until explicit activation.
- [x] Public resources match the manifest, Settings shows the complete `0.4.0`
  entry, `/api/v1/health` remains `ok` on `0.4.0`, and browser checks pass.
- [x] API/DB containers remain unchanged; no production writes or paid calls.
- [x] Deployment record, code commit and Trellis journal are complete.
