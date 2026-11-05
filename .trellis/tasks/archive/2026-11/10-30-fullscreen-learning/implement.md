# Implementation

- [x] Inspect existing React, API contracts, dirty worktree and approved design.
- [x] Generate and inspect eight UX images and local scene assets.
- [x] Implement responsive shells, navigation and global design tokens.
- [x] Rebuild Today, Library/detail, Vocabulary, Practice and Profile.
- [x] Improve focus layouts, draft recovery, audio feedback and submission errors.
- [x] Make PWA updates explicit, retain zoom and safe-area support.
- [x] Run build/lint and isolated browser workflow/responsive checks.
- [x] Document known physical-device verification limits and local preview URL.

Preserve pre-existing changes. Do not commit automatically: this working tree contains unrelated user work.

## Verification Notes

- 2026-10-31: 21 isolated browser regressions passed across six viewport widths.
- Final checks after font cleanup: 21 tests passed, lint had no warnings,
  production build passed and `git diff --check` passed.
- Preview: `http://127.0.0.1:5174/`; use the existing access code.
- Design gallery: `design/ux-references/easyspeak-2026-10-30/index.html`.
- Physical iOS/Android installation, system UI/audio behavior and live authenticated
  end-to-end verification remain manual rollout checks. Nothing has been deployed.
- No commit/archive was created because this checkout contains substantial
  pre-existing user changes and still needs a reviewed commit boundary.

## Profile Follow-Up

- Replaced the basic Profile layout after user feedback with learning metrics,
  an interactive monthly activity calendar, selected-day records, today actions,
  favorite counts, expandable achievements, refresh and settings controls.
- Reused existing APIs; no backend migration or deployed changes.
- Removed the access-code-derived avatar and legacy streak fallback when
  `active_streak_days` is explicitly zero.
- Build, warning-free lint and all 31 browser tests passed. Live authenticated
  data and desktop/mobile screenshots were inspected.

## Production Deployment

- User explicitly requested deployment on 2026-10-31.
- Published frontend release `20261031-100254` to
  `https://easyspeak.amazingzz.xyz`; backend and database left untouched.
- The server `web` path is now a symlink to `releases/web-20261031-100254`.
- Old site retained at `releases/web-backup-20261031-100254`.
- Public routes and resources matched build hashes; protected read APIs passed
  authenticated checks using container configuration without exposing secrets.
- Full operation record: `docs/deployments/2026-10-31-web.md`.
