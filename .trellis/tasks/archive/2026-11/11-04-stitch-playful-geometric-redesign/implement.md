# Demo Implementation Plan

## Preparation

- [x] Obtain task-creation consent and create the task.
- [x] Inspect the project, screenshots, and independent demo precedent.
- [x] Read and capture the supplied style reference.
- [x] Record PRD, design boundaries, and implementation proposal.
- [x] Inspect connection metadata without printing credentials.
- [x] Verify the configured Stitch MCP endpoint: tools/list HTTP 200,
  16 tools advertised, authenticated list_projects successful.
- [x] Review artifacts and confirm the design-system summary before upload.
- [x] Read frontend specs through trellis-before-dev.
- [x] Validate artifacts and activate this task for demo work.

## Stitch Design

- [x] Select/create the demo project and record identifiers.
- [x] Create the confirmed design system.
- [x] Generate Today, Learning, and Practice references.
- [x] Review readability, hierarchy, and mobile/desktop composition.
- [x] Preserve reference assets, prompts, and metadata without secrets.

## Independent Demo

- [x] Add an isolated Vite HTML entry and scoped React demo module.
- [x] Add sample content and local navigation without real API clients.
- [x] Implement the selected theme and verified fonts/assets.
- [x] Implement selection, feedback, completion, and reset.
- [x] Check CSS, auth, storage, and route isolation.

## Verification And Review

- [x] Run `npm run lint` from `web/`.
- [x] Run `npm run build`; verify the extra HTML entry's build treatment.
- [x] Add/run focused browser interaction and API-isolation checks.
- [x] Inspect screenshots at 360/390/768/1024/1440/1920px.
- [x] Check long content, mobile statistics, focus, and reduced motion.
- [x] Verify a representative normal app page keeps its current appearance.
- [x] Present demo URL, screenshots, and exact verification scope.
- [x] Obtain the user's decision: refine or approve a later rollout.

## Approved Rollout: 2026-11-05

The user explicitly approved applying this style to the current application.
Backend, deployment, native packaging, mini-program, and admin redesign remain
excluded.

- [x] Update scope, design and acceptance criteria for local web restyling.
- [x] Record the pre-edit baseline and centralize licensed shared fonts.
- [x] Update tokens, theme metadata, navigation and shared controls.
- [x] Refine real Today/Library/Practice/Vocabulary/learning composition.
- [x] Align Profile/achievement wall/Settings/Conversation and error states.
- [x] Add style, dark-mode and responsive regression checks.
- [x] Run lint, main/isolated builds and the full frontend suite.
- [x] Inspect actual screenshots, fix visual issues, and document the result.
- [x] Provide a running local application URL without deploying.

Final result: 114 frontend tests passed; lint/main build/isolated build passed.
Real application preview: `http://127.0.0.1:5176/`.
Detailed evidence and limitations: `application-verification.md`.

## Connection And Current Gate

On 2026-11-04 the user configured Stitch successfully. This chat's native tool
discovery still lacks Stitch, but direct authenticated MCP-over-HTTP tools/list
and list_projects succeeded. No further key configuration is currently needed.
See `connection-verification.md`.

The user explicitly confirmed the design-system summary on 2026-11-04.
Proceed with the independent project and demo, not production replacement.

## Review Handoff: 2026-11-05

Working demo: `http://127.0.0.1:5174/playful-demo.html`.
Normal build entry remains unchanged; isolated build is opt-in via
`EASYSPEAK_DEMO=1`, with PWA disabled and output in `web/dist-playful/`.
Final focused verification is recorded in `verification.md`.
The user subsequently approved local application migration; that work is
verified above. Do not deploy or archive away the user's review context.

## Approved Frontend Deployment: 2026-11-05

- [x] Inspect live static symlink, backend health, free space and API routes.
- [x] Keep unreleased conversation UI disabled against the unchanged live API.
- [x] Rebuild main Web/PWA release with correct API/base flags.
- [x] Verify built artifact and prepare checksum manifest/archive.
- [x] Upload to a new versioned directory; preserve the existing release.
- [x] Verify staging and retain previous assets without overwriting new ones.
- [x] Atomically activate only the frontend, with a rollback pointer.
- [x] Check public routes/resources/old assets/SW/API and browser rendering.
- [x] Record release identifiers, hashes, rollback steps and limitations.

Release `20261105-154911` is live. All 63 uploaded files match public hashes;
browser light/dark/390/1440 and initial PWA activation/font caching pass.
Backend/database containers and configuration remain unchanged.
See `docs/deployments/2026-11-05-playful-geometric-web.md`.
