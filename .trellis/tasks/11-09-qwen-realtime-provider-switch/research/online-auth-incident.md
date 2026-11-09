# Online login / protected-page incident — 2026-11-09

## Authorization and scope

User reports successful online login followed by failed practice/profile loading
and asks to deploy. Diagnose and fix this release-blocking existing defect before
continuing the approved Qwen release. No application deployment has occurred yet;
production health remains 0.4.1. This incident does not authorize bypassing nginx
permissions, logging credentials, sending chargeable SMS, or changing the default
voice provider.

## Read-only production evidence

- In a 45-minute / 3000-line API log sample: web-login 401 x1254;
  progress summary 422 x11; favorites IDs 422 x7; achievements, quota and review
  overview 422 x5 each. SMS send/login succeeded once each. No actual 500 HTTP
  response or exception traceback was established. Do not confuse a substring
  count of `500` with HTTP status counts.
- Missing-credential requests produce 422 with validation location
  `['header', 'Authorization']`, type `missing`, message `Field required`.
- An in-memory JWT minted for one existing account exercised auth/me, review
  overview, progress summary and achievements: all 200 through both API loopback
  and public HTTPS. No account was created and no token/PII was printed.
- Fresh isolated Chrome contexts entering /profile and /practice/review after
  mocked SMS exchange with the existing-account JWT successfully loaded the real
  production read APIs (200 with Authorization); page error states = 0.
  Pre-auth favorites still requested without Authorization and returned 422.
  This is not evidence that the affected user's browser has recovered.
- Bounded stale-code browser probe: no JWT, deliberately invalid saved access
  code; intercept web-login locally with six synthetic 401s then abort the seventh
  to prevent a storm. During startup achievements, progress summary and quota
  each requested without Authorization and returned real 422. No invalid login
  request was sent to the server. This reproduces the observed error class and
  establishes unbounded recovery behavior beyond one normal attempt.

## Root causes established in source

- `web/src/lib/api.ts` generic 401 handler invokes silentRelogin, which calls
  api.login; web-login itself re-enters the same handler recursively.
- `web/src/App.tsx` starts ensureAuth without awaiting it, then subscribes to
  onGateChange; its immediate default false notification can unlock protected
  routes before the startup check finishes. Favorites load unconditionally.
- `web/src/lib/auth.ts` SMS login retains an old access code, and in-flight auth
  operations are not isolated from later explicit login/logout.

## Diagnostic containment

Scripts /tmp/easyspeak-auth-browser-diagnostic.mjs and
/tmp/easyspeak-auth-stale-diagnostic.mjs use installed Chrome, temporary contexts,
no screenshots and no persistent browser profile. Ephemeral token passed between
subprocesses in memory only. SMS exchange and stale web-login responses mocked;
no real SMS sent. No frontend/backend source, database deployment, nginx or
production settings were changed by these probes.

## Offline fix and independent closure

The initial fix passed 39 focused tests but fresh review found three remaining edges. Source-derived startup liveness was also reproduced locally: a new SMS token was stored while the original `/auth/me` stayed pending, yet the gate remained until the obsolete request was released. The other defects were protected old-token 401 canceling a pending explicit login, and logout leaving a non-editable success screen.

All three were fixed with current authenticated-revision notifications, pending explicit exchange ownership, and animation invalidation/reset. Expanded actual-module/App tests **74 passed**; existing UX/profile/experience/learning tests **84 passed**, lint/build passed. Parent independently reran **74 (34.9s)** with 394 design files unchanged; release-note tests **3 passed** and lint/build passed. Follow-up read-only review closed all findings, **OK**, no concrete new issue. A blank-document actual-App test initially lacked the standard Vite React preamble; the harness-only repair was explicitly approved, the regression retained, then the full suite passed. No real SMS/provider calls or application deployment occurred during these checks.

The user approved the new auth/incident exact-path commit groups before staging. The operator subsequently installed the nginx relay location themselves; checksum and health verification passed, live version still **0.4.1**. Thus ingress permission is no longer a blocker. Production affected-browser restoration is still an open deployment acceptance item.

## Required production closure

Bound and coalesce recovery; isolate session generations; gate protected routes
and favorites on authentication; discard stale legacy code after SMS login.
Regress actual request/auth code, startup mount timing and late-response races.
Then independently review, obtain the extra exact-path commit-group confirmation,
release with version/timestamp evidence and verify protected pages live. Full Qwen
public WebSocket acceptance still needs an authorized nginx change.
