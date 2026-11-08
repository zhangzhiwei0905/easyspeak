# Release Checklist

1. Add the retrospective `0.4.0` changelog entry and update its regression test.
2. Run focused changelog tests, static release-helper tests, lint and a clean
   production Web/PWA build.
3. Pack a timestamped release and verify it against a local production preview.
4. Upload, prepare and inspect the server release; confirm the live symlink is
   unchanged and old assets are retained.
5. Activate, run public HTTPS verification, compare API/container baselines and
   inspect Settings plus the new experience on the deployed bundle.
6. Write the deployment record, commit only release files, archive the Trellis
   task and record the session. Roll back immediately if activation verification
   exposes a release-blocking regression.

## Release Result

- Released as `web-20261108-193140`; the public symlink and all 91 manifest
  resources match the locally verified production bundle.
- Local and public 390/1440px verification passed with no page errors. Five
  additional public tests covered the new celebration and network behavior.
- API remains healthy on `0.4.0`; API and DB container IDs are unchanged.
- Evidence and rollback command:
  `docs/deployments/2026-11-08-learning-celebration-network-ux.md`.
