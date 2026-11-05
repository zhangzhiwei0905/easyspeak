# Stitch Playful Geometric Redesign

## Goal

Apply the user-approved Playful Geometric demo direction to the existing
EasySpeak web application, preserving its stack, Chinese copy, routes,
learning behavior, and component conventions. The independently delivered
Stitch demo remains a separate visual reference.

## Approval And Background

- On 2026-11-04, the user approved task creation and requested Stitch connection
  instructions followed by a demo. Full production restyling is conditional on
  later review and explicit approval.
- The style prompt is already supplied at
  `/Users/zhang/.codex/attachments/f32356a1-cd15-452e-b362-06d985ffd316/已粘贴的文本.txt`.
  See `style-reference.md` for the captured tokens and adaptation boundaries.
- The frontend is React/TypeScript/Vite with handwritten CSS, React Router,
  and lucide-react. Capacitor shares the web frontend with native shells.
- Existing isolated demo precedent: `web/achievement-demo.html` and
  `web/src/demo/achievements.tsx`.
- Learning includes exposure, understanding, application, recall, draft
  recovery, and independent progress/report save acknowledgements.
- Existing audit findings include crowded mobile quiz statistics, lengthy
  category filters, two fallback theme images, and conversation discoverability.
- Stitch MCP was configured and verified on 2026-11-04: authenticated
  `tools/list` returned HTTP 200 and `list_projects` succeeded. Native tool
  discovery in this existing chat still returns no Stitch tools; authenticated
  MCP-over-HTTP is verified as a usable transport without exposing credentials.
- Extensive pre-existing working-tree changes must remain untouched.
- On 2026-11-04, after the palette/typography/shape/scope summary, the user
  explicitly approved proceeding with "好". This approves the design-system
  upload and independent demo implementation, not production replacement.
- On 2026-11-05, after reviewing the working demo, the user explicitly approved
  applying its style to the current project: "可以按这个风格，帮我优化下当前项目的样式".
  This authorizes local application restyling, not deployment or real data changes.
- On 2026-11-05 the user explicitly requested deployment: "好，帮我部署上线".
  This authorizes the verified Web/PWA frontend only, without backend/database
  deployment, new credentials, native publication or real learning writes.

## Requirements

### R1. Reference Direction

Use the activity-book character: light paper ground, white reading areas,
dark outlines, violet actions, sparse pink/amber/mint accents, friendly
typography, and hard offset shadows. Geometry stays sparse and static.

The prompt's marketing hero, quotes, comparison tickets, oversized opening
headlines, and footer are examples, not required app sections. Do not create
a marketing page or change the product's copy and tone.

### R2. Demo Coverage

Provide three switchable views using representative EasySpeak sample content:

1. Today: theme, progress, next learning action, and review entry.
2. Learning: expression, context, stage progress, answer selection, and
   correct/incorrect feedback.
3. Practice: review/quiz entries, readable statistics, and discoverable
   conversation entry.

Include a completion preview. Do not describe a simulated conversation as a
working voice connection.

### R3. Isolation

Open the demo independently of auth and normal application navigation.
Use in-memory data. No real API calls, SMS, paid voice sessions, learning or
favorite writes, achievement grants, or credential/draft storage mutations.

### R4. Responsive And Accessible

Verify mobile and desktop compositions, readable Chinese/English, stable
control dimensions, keyboard access, visible focus, reduced motion, and no
clipping, overlap, or horizontal overflow. Use existing icons for controls;
hide decorative geometry from assistive technology.

### R5. Delivery And Review

Deliver identifiable Stitch references, a runnable local demo, screenshots,
and the exact verification scope. Keep the production application unchanged
until separate approval of an application-wide rollout.

### R6. Credential Safety

Stitch credentials belong in private client configuration, never source,
public assets, committed documents, or screenshots. Do not ask the user to
paste keys into chat.

### R7. Approved Application Rollout

Restyle the real login, main navigation, Today, Library, details, Search,
Vocabulary, Review, Quiz, Learning, results, Profile, achievement wall,
Settings, and Conversation screens. Use the existing components and real
API bindings; never replace them with demo fixtures.

Keep five-tab navigation and the six existing responsive widths. Preserve
current routes, native safe areas, four learning stages, keyboard spelling,
audio/TTS behavior, favorites, achievements, SMS auth, local draft recovery,
and independent progress/report acknowledgements.

Move shared fonts into a neutral asset directory and use tokens for paper,
white surfaces, graphite outlines, violet actions, mint success, and sparse
pink/amber accents. Support existing light/dark/system preferences, including
first-frame and browser-theme colors. Do not give focus layouts transformed
ancestors or obscure answer tiles with fixed controls.

Fix narrow quiz-statistics layout and make category filtering more compact.
Keep all category buttons available and keyboard accessible. Retain achievement
art, rules and unlock flags. Do not add fabricated rankings, points, or features
from generated references. The admin can inherit shared colors/controls but
its layout and operations are outside this redesign.

## Demo Acceptance (Completed)

- [x] AC1 / R1: Stitch connectivity and generated screens are verified, or
  exact connection/generation failures are disclosed.
- [x] AC2 / R1, R2: All three views consistently reflect the supplied direction
  and retain EasySpeak's actual learning purpose and sample content.
- [x] AC3 / R2: Navigation, answer selection, feedback, completion, and reset
  work locally without external services.
- [x] AC4 / R3, R6: Browser checks confirm no real API calls or credential/draft
  changes; no credentials are embedded in deliverables.
- [x] AC5 / R4: Screenshots are inspected at 360/390/768/1024/1440/1920px,
  including the crowded mobile quiz-statistics case.
- [x] AC6 / R4: Keyboard focus and reduced-motion behavior are checked.
- [x] AC7 / R5: Web lint/build and focused browser checks pass, or exact
  limitations are reported. Unrun full regressions are not called passing.
- [x] AC8 / R5: Existing app appearance is unchanged before rollout approval.

## Application Acceptance

- [x] AC9 / R7: Real application screens use the approved style; no production
  route imports demo components/data, and existing actions remain wired.
- [x] AC10 / R4, R7: Primary page families pass screenshot/overflow checks at
  360/390/768/1024/1440/1920px; quiz statistics remain readable.
- [x] AC11 / R7: Light/dark/system preferences, contrast, focus, reduced motion
  and safe-area spacing work; browser theme color tracks the active theme.
- [x] AC12 / R7: Existing frontend regression suite, lint and builds pass, or
  actual unrelated failures are explicitly documented without weakened checks.
- [x] AC13 / R7: Changes remain local; no backend, database, user-record,
  native installation or production deployment operation is performed.

## Out Of Scope

- Deployment, native builds, database migrations, and backend changes.
- Production styling before demo review was excluded; local web restyling
  is now explicitly approved under R7.
- Mini-program and administration-console restyling.
- Changes to release dates, grading, spaced repetition, achievements, or auth.
- Real microphone/voice validation as part of the visual demo.

## Review Gate

Connectivity and design-system confirmation are complete.
The existing `English Learning UI Optimization` Stitch project has a different
emerald visual direction; preserve it and propose a separate demo project.
Demo review, application restyling and frontend deployment are approved.
Use versioned static releases with checksum validation and atomic activation,
retain earlier resources for open clients, and preserve a rollback target.
The live API lacks `/api/v1/conversation/token`; hide that unreleased local
feature through the build-time flag rather than deploying unrelated backend
changes as part of the visual release.
