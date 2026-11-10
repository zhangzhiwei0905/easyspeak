# Implementation and verification — in progress

## Current R8 follow-up — 0.6.0 published and control/auth verified (2026-11-10)

User-approved R1 work commit `8426ce8e9b9757cbc9dd5d2407f26173fca52ccb` preceded deployment. API activation is **2026-11-10 09:38:00 Asia/Shanghai**; canonical web `20261110-093800` and public index checksum match. The administrator's Qwen selection was preserved. See `docs/deployments/2026-11-10-account-session-termination.md` for immutable artifacts, backups, PostgreSQL and live evidence.

Account-wide discovery and targeted termination, durable start-attempt cancellation, conditional old-session lease release, independent Qwen transport liveness/setup cancellation, and browser/SDK generation isolation are implemented. Stop remains actionable after refresh/409 and unacknowledged network failure; an explicit new Start resolves the then-current saved provider. Application acknowledgment, supplier physical closure and settlement remain separate. ElevenLabs cross-device physical shutdown is not guaranteed.

Fresh independent code review and its final two-file P2 recheck found no remaining issue in scope. Pre-handler validation now retains FastAPI's standard 422 body with `Cache-Control: no-store`; HTTPException, WebSocket routing and unrelated admin validation are unchanged. Focused backend: **50 passed**. Browser: **166 related passed**, **10 new termination passed**, plus a broader selection completed as **137 before the command timeout + the remaining 14 sequentially**. These are separate runs, not one combined browser total. Lint/build passed.

The unchanged full backend suite subsequently passed **310 tests in 42.77s**, after the implicated generation-job module passed **40 in 0.91s**, using only a new test process configured with `SQLITE_CONFIG_SERIALIZED` before its first SQLite import. Installed Python 3.9.6 links SQLite 3.54.0 compiled `THREADSAFE=2`; existing StaticPool generation tests share a connection across threads. No application/test source, assertion, installed runtime or production setting was changed by this isolation. The original default-mode native crash remains historical evidence, not a repaired default runner. The prior 26 failed nodes also passed separately after 09:00; causal date-cutoff proof applies to one Favorites case only. Logs: `/var/folders/m4/ztyxx6hn5hz2vnwmjzkwfrl80000gn/T/easyspeak-r8-serialized-afm4k3gd/{admin-content-ai.log,backend-full.log}`.

Before activation, the release image's declared driver executed populated and fresh PostgreSQL migrations twice. All row values/counts across 19 existing tables were preserved. Durable cancellation, late-A isolation and concurrent 200/409 admission passed in both databases; no supplier call occurred and owned databases/containers were removed. This supersedes the missing execution gate, not the historical local `psycopg2` setup failure, which was cleaned up without installation.

Actual public API verification passed active discovery, targeted/idempotent stop, foreign-owner rejection, durable cancel-before-bootstrap, stale A preserving B and no-store validation/auth failures. Deployed Chrome UI discovered an isolated old application session, acknowledged Stop, enabled explicit Start and reloaded without a stale target; microphone requests and WebSocket/paid voice connections were zero. Both stale-auth scenarios also passed with real protected endpoints returning 200 and no actual SMS send. Original 394 design hashes and all 65 dirty design paths remain preserved. No provider change or forced real-user termination occurred. Full supplier usage/invoice, real-device and multi-worker acceptance remain open; the broader task is not archived or marked complete.

## Historical 0.5.1 release and acceptance snapshot (2026-11-09)

**0.5.1 is live**, actual API activation **2026-11-09 17:33:57 Asia/Shanghai**, atomic web `20261109-173357`; source application commit `c170f47`. All existing JWT endpoint checks, public no-store admin readiness and both stale-auth browser scenarios passed. ElevenLabs remains selected. The actual public WSS test observed two English turns, interruption while output was playing and 22 continued audio frames in the new epoch, with zero relay errors; settlement was 37 practice seconds from 36.31609251199916 trusted relay seconds and the lease was released.

**Complete combined acceptance remains failed**: strict smoke exit 1 because only one usage record arrived for two responses (`usage_complete=false`). Do not relabel this as full acceptance or infer an invoice from 37 seconds/partial tokens. No further paid retry was started; maximum caps of the two tests total 105 seconds within the approved cumulative two minutes. Physical quality, complete supplier usage/invoice and multi-worker runtime remain open. See `docs/deployments/2026-11-09-qwen-realtime-0.5.1.md` for exact artifacts, results, provenance, limitations and rollback. User approved P1/P2 before staging; this record is part of P2, not task closure.

## Historical 0.5.0 production and pre-patch snapshot

**0.5.0 is live**, API activated 2026-11-09 16:32:33 Asia/Shanghai and matching atomic web release verified. The isolated PostgreSQL upgrade rehearsal passed twice with 19 existing table counts and quota/ledger preservation; operator-installed nginx is verified. Fresh/stale-auth online browser acceptance restored profile/practice, with real protected API 200 responses and no pre-login protected calls. ElevenLabs remains globally selected. Exact artifacts, safeguards, rollback and evidence are in `docs/deployments/2026-11-09-qwen-realtime.md`.

The first isolated paid Qwen smoke returned exact English ASR and 2.88 seconds of 24 kHz audio but ended after 7.20 relay seconds / 8 practice seconds, before a second turn/interruption or complete upstream usage. Its basic-only exit zero is **not duplex acceptance**. Actual invoice cost is unknown. A subsequent actual-adapter regression confirmed normal bursts trigger the old two-second `Audio output overload` guard. A four-file browser-only patch now has finite 30-second / 1,024-source headroom, unchanged frame/server/cost bounds, immediate interruption and stale callback isolation. Worker 29 Qwen / 134 combined tests, lint/build; parent 29 Qwen in 31.3s, diff check and 394 unchanged design hashes; fresh independent read-only review found no issues. Patch code is **not staged, committed, version-prepared or deployed**. 0.5.1 preparation, explicit new commit approval and strict bounded live duplex retest remain open. See `research/playback-burst-blocker.md`.

All sections below are historical snapshots unless explicitly identified as current; earlier no-deployment or unperformed-rehearsal statements do not describe the present release. Physical/manual quality, multi-worker runtime, supplier invoice and unsupported history-truncation limitations remain separate gates.

## Authentication release-blocker closure (pre-activation snapshot)

The existing online authentication defect is repaired offline: credential exchanges bypass recovery, protected retry is bounded/single-flight, revision guards isolate old work, explicit login owns replacement, authenticated current-session notifications retire obsolete startup readiness, SMS/logout remove legacy codes, and invalidated animations restore the form. Writer: **74 auth**, **84 existing page** regressions, lint/build passed. Parent: **74 auth in 34.9s**, **3 changelog in 2.7s**, lint/build passed; design **394/394, zero differences**. Fresh read-only follow-up review closed **2 P1 + 1 P2**, no new issue in the five-file scope. Reviewer inspected source/tests but executed no tests. Evidence is recorded in `independent-review.md` and `research/online-auth-incident.md`.

The user approved the additional exact-path auth and incident-documentation commit groups. The operator separately ran the bounded nginx helper using sudo in their own terminal. Parent read-only verification: exact prepared nginx SHA256 `2fd325b20c12537f018ec65f61bafee54ff421c1b47de57e50d937004e63568e`, relay location count one, nginx active, public health 200 / **0.4.1**. Ingress is ready, but application activation, isolated PostgreSQL migration rehearsal, affected-browser checks and bounded paid speech smoke remain unperformed at this snapshot. Earlier paragraphs below are historical evidence, not a claim that no release preparation/commits or operator nginx work occurred.

## Scope implemented

Backend-owned Qwen relay; independent authenticated DB admin selector; durable
provider/model/region/session snapshots; compatible additive migration and legacy
ElevenLabs API responses; DB per-user lease, single-use hashed first-frame ticket,
trusted Qwen deadline/activity-based accounting and recovery; response usage
provenance/uncertainty; provider-filtered ElevenLabs reconciliation. Frontend keeps
the existing layout and transcript/quota lifecycle through provider adapters,
AudioWorklet PCM capture/resampling, bounded playback and interruption cleanup.
Nginx upgrade configuration, direct WebSocket dependency and environment/operations
documentation are included. Default provider is still ElevenLabs.

No deployment, paid smoke, remote production operation or commit was performed.
`websockets==15.0.1` was installed only in the existing backend venv with explicit
supervisor approval; the wheel was cached, no unrelated upgrades. Task remains
`in_progress` for finish/operational gates. Independent code review and
verification of the four requested fixes have completed. **Latest disposition
(2026-11-09):** user accepted the screenshot loss and waived recovery; original
bytes were not restored. Read-only checking found no changed/untracked media or
fonts outside `design/`, and no runtime references to affected design screenshot
paths in `web/src`, `web/public`, `backend/app`, or `deploy`. No production deploy
occurred. Earlier incident descriptions below record the historical state.

**Later credential probe (2026-11-09, user-authorized):** the existing deployed
Aliyun text/image key successfully listed the target model, received
`session.created` for `qwen3.8-omni-flash-realtime`, and received `session.updated`
for the actual tutor configuration. No audio or generation requests, production
configuration changes or deployment occurred. This establishes initialization
access, not full speech acceptance or measured cost. The workspace-specific
endpoint remains unconfigured/untested. See
`research/existing-aliyun-key-probe.md` for evidence and endpoint-policy caveats.

## Final independent code verification

The independent reviewer verified closure of all three P1 findings (playback
acknowledgment overload, legacy missing-ID lease release, pending settlement UI)
and the P2 pinned-provider notice finding. The follow-up found no concrete
introduced defect in the reviewed scope: code verdict **OK with notes**, not
production/deployment or overall task acceptance. Parent independently reran
`cd backend && .venv/bin/python -m unittest tests.test_qwen_realtime tests.test_conversation tests.test_quota`:
**55 passed in 13.981s**, and `git diff --check` passed. Full writer regression:
**294 backend / 278 browser / 18 deployment-helper tests passed**, lint/build
passed. See `independent-review.md` for durable verification evidence and open
gates. The earlier design-asset incident is not repaired by these results.

## Divergences and known limitations

- ElevenLabs tokens can omit a provider conversation ID. Instead of releasing the
  lease without deduction, app-session end retains the established bounded
  **client-unverified** fallback, locked/idempotent under app UUID ledger key. It
  does not invent an upstream ID/duration/cost; reconciliation cannot resolve that
  row without an identity. Known-ID legacy reconciliation remains unchanged.
- Qwen history truncation/deletion is undocumented in verified research. No such
  event is sent. Interruption cancels playback/generation, but unplayed assistant
  content may remain in model context. Playback acknowledgments are advisory.
- Crash recovery charges through last trusted persisted activity, not elapsed
  wall time until recovery or a fabricated ten-minute duration. Last unpersisted
  activity and terminal usage can be lost; uncertainty stays explicit.
- Pending unauthenticated-IP bounds are per worker; ingress-wide rate/connection
  limits remain an operator responsibility. Workspace credentials should not
  change during active pinned calls.
- Historical narrow three-file release helper is not suitable for this full
  backend change. Operations documentation requires the full backend release
  process, with dependency/migration/proxy shipped together; no deployment ran.
- Browser/fixture tests do not validate acoustic echo, live model permissions,
  provider invoicing, real mobile WebViews or physical microphone/speaker quality.
  Real PostgreSQL migration and nginx runtime validation remain operator gates.

## Historical design-asset preservation incident (recovery waived by user)

The original run's full `npm test` was terminated by the outer 30-minute subagent
limit after at least 96 passing cases. Existing tests wrote screenshots to their
default repository `design/` destinations. Initial dirty status contained 31
pre-existing modified screenshots and one untracked demo directory; resumed
status had 59 design entries. Parent's initial status evidence was itself
truncated, so the exact original 31-path list and original dirty **bytes** cannot
be reconstructed safely. Known initially dirty `brand-navigation-1440.png` and
`demo-360.png` had later 10:38 timestamps, establishing a real overwrite risk.
There is no byte backup. This violates the asset-preservation constraint and is
not hidden by otherwise passing code tests. Parent disclosed the incident to user.

No design file was restored, deleted or regenerated in an attempted repair. Parent
explicitly directed preserving current bytes. Read-only inventories:

- `/tmp/qwen-design-readonly-inventory.json`: 65 current dirty/untracked files,
  including nested demo files, with timestamps and sizes.
- `/tmp/qwen-screenshot-writers.txt`: source-named screenshot writer paths/lines.
- `/tmp/easyspeak-initial-session-evidence.txt`: recovered initial truncated evidence.
- `/tmp/qwen-design-before-final-tests.json`: SHA-256 of all 394 current design files
  before the contained final browser run; compare after to prove no further writes.

Repository-design writers are `achievement-feedback.spec.ts`,
`achievement-tiers.spec.ts`, `achievements.spec.ts`, `experience.spec.ts` and
`profile.spec.ts`. All honor existing `EASYSPEAK_SCREENSHOT_DIR`; other screenshots
write ignored test-results only. Supervisor approved a **full** final run with
`EASYSPEAK_SCREENSHOT_DIR=/tmp/easyspeak-qwen-browser-screenshots-final`, with
before/after hash verification. No suites need exclusion under that containment.
Only the verified orphan of the timed-out run (Vite 5174, PIDs81317/81347, started
10:37:58) was stopped; unrelated Vite5173 was left untouched.

## Validation ledger

- Original focused backend: 42 tests passed; original full backend with explicit
  file SQLite: 281 passed in 29.363s. Earlier missing DATABASE_URL/in-memory SQLite
  threading failures were environmental and resolved by the file DB command.
- Original focused browser: 33 passed (28 existing + five Qwen/PCM/admin tests).
- Original lint passed; original TypeScript/build passed with existing large-chunk
  warning. Earlier TS parameter-property incompatibility was fixed.
- Additional backend tests exercise actual threaded ElevenLabs settlement locking,
  missing-ID fallback, renewed-lease recovery race, input/control bounds, missing
  readiness timeout, slow-downstream output queue failure and unknown usage.
- Final backend/browser/lint/build/deployment-helper counts and design hash
  comparison will be recorded below after commands complete.


## Final verified results

| Command | Result |
| --- | --- |
| `cd backend && .venv/bin/python -m unittest tests.test_qwen_realtime tests.test_conversation tests.test_quota` | 53 passed, 13.637s |
| `cd backend && DATABASE_URL=sqlite:////tmp/easyspeak-qwen-regression-final3.db .venv/bin/python -m unittest discover -s tests` | 292 passed, 42.767s |
| `cd web && npx playwright test tests/qwen-conversation.spec.ts tests/conversation.spec.ts` | 35 passed, 24.7s |
| `cd web && EASYSPEAK_SCREENSHOT_DIR=/tmp/easyspeak-qwen-browser-screenshots-final npm test` | Final run 265 passed, 7.2m; no excluded suites; zero proxy ECONNREFUSED |
| `cd web && npm run lint` | Passed, no errors |
| `cd web && npm run build` | Passed, existing >500 kB bundle warning; PWA precache generated |
| `cd deploy && python3 -m unittest discover -p 'test_*.py'` | 18 passed, 0.045s (16 existing + two ingress/dependency checks) |
| `git diff --check` | Passed |
| Read-only SHA-256 comparison of all design files | 394 before / 394 after, zero changed/added/deleted across contained final runs |
| `git diff --cached --name-only` | Empty; no staged files |

Final backend-specific test file has 24 cases including migration tests. Browser
Qwen suite has seven cases (two actual worklet rates included), alongside 28
existing conversation cases. The final full backend includes actual concurrent
admission, Qwen settlement and ElevenLabs settlement using separate DB sessions,
not only route mocks. Qwen tests exercise real ASGI socket admission/readiness,
slow downstream queue failure, input traffic bucket, deadline, terminal usage
uncertainty, pre-ready rejection, malformed first frames, ownership, single-use
hashes, initialization timeout, checkpoint persistence and recovery.

Self-review corrected an important recovery issue: UTC subtraction is not trusted
elapsed time. The relay now persists `relay_active_seconds` from its monotonic
clock on each heartbeat/finalization. Recovery exclusively uses this snapshot;
a wall-clock jump of +10,000 seconds still recovers only 13 seconds from a 12.1s
checkpoint. An actual five-second heartbeat test confirms checkpoint persistence
and renewed lease. Qwen never populates the ElevenLabs provider-reported duration
field. A cancelled unused ticket settles zero and releases its lease immediately
under the same lock as ticket consumption; an already claimed ticket remains
owner-stop-only and does not accept browser duration.

Intermediate failures were fixed and rerun: original Python3.9 cancellation hang,
SDK settlement redundant fetch, legacy rate-limit expectation incompatible with
one-active-call admission, TS erasableSyntaxOnly constructor syntax, fake Vite HMR
socket polluting a late-microphone assertion, and two unused-import-cleanup errors.
The final commands above all passed. Earlier full-suite environment failures and
outer timeout are historical, not hidden successes. There was no paid smoke,
production contact, deployment, PostgreSQL instance or physical-device test.

Log evidence: `/tmp/qwen-backend-focused-final.log`,
`/tmp/qwen-backend-full-final3.log`, `/tmp/qwen-browser-focused-final.log`,
`/tmp/qwen-frontend-full-final2.log`, `/tmp/qwen-lint-final.log`,
`/tmp/qwen-build-final.log`, `/tmp/qwen-deploy-tests.log` and
`/tmp/qwen-design-final-comparison.json`. Earlier full browser run also passed
263 cases before the two additional permission/late-mic regressions were added.

Independent review is still required. Passing code checks do not resolve the
unrelated screenshot-preservation incident. Overall task stays `in_progress`.

## Independent-review fixes — 2026-11-09 (still in progress)

All three P1 findings and the provider-notice P2 finding were addressed in the
follow-up writer pass. Independent parent/reviewer verification is still required.
No paid/network-provider operation, deployment, secret-file inspection, staging or
commit was performed. The earlier design-asset incident is **not resolved**.

- **Control envelope:** `QwenConversation` accumulates response positions and
  coalesces advisory playback controls to one per 100 ms. Interruption no longer
  emits a frame per source. Stop/ping are not queued behind advisory work; terminal
  end/failure drops unsent advisory positions and cancels timers so they cannot
  leak to another session. Forty-two real adapter sources, many-chunk interruption,
  repeated actual `onended` callbacks (including duplicate callbacks), terminal
  end/failure and restart are tested. Captured timestamped browser controls are
  replayed by `backend/tests/replay_qwen_controls.py` through the **actual** relay,
  its unchanged 20 controls/s check and offline upstream—not just a copied JS bound.
- **Legacy missing identity:** `/conversation/token` now returns the app UUID as
  the legacy end handle only when no genuine provider ID exists. The fallback
  checks ownership/provider and uses the existing idempotent, client-unverified
  settlement path. Upstream identity remains null, the new bootstrap keeps its
  nullable provider-ID field, and app handles never reach vendor detail or the
  provider-ID reconciler. Full legacy token/end/duplicate/restart, foreign owner
  and Qwen-handle rejection tests verify one deduction and no invented verified
  duration or cost. Genuine-ID tests remain green.
- **Pending settlement:** `SessionEndResult` discriminates pending from final
  statuses. The page distinguishes requested/settled, closes transport before
  manual reporting, polls at one-second retry delay (ten attempts / 15-second
  deadline), and only displays final results. Finalization refetches authoritative
  quota totals; it never adds the same consumption twice. Pagehide/unmount/new
  session invalidate timers and both end/quota callbacks. Regressions exercise
  pending→settled, no pending-zero final summary, final quota, bounded errors,
  hanging-request timeout, timer cleanup, and late session-A end/quota results
  arriving while B is active. Fixtures now carry real settlement statuses and
  consistent post-settlement quotas.
- **Notice:** Attribution follows the pinned provider; Qwen text makes no
  unsupported retention promise. A Qwen-page assertion rejects ElevenLabs text.

### Follow-up validation ledger

Every browser command used an explicitly isolated fresh `/tmp` screenshot
directory. All existing repository-design screenshot writers were rechecked to
honor `EASYSPEAK_SCREENSHOT_DIR` (the asset-integrity test only reads design files).
No design asset was restored, deleted or regenerated.

| Exact command (logs redirected to `/tmp`, then inspected) | Result |
| --- | --- |
| `cd backend && .venv/bin/python -m unittest tests.test_qwen_realtime tests.test_conversation tests.test_quota` | 55 passed, 13.750s |
| `cd web && EASYSPEAK_SCREENSHOT_DIR=$(mktemp -d /tmp/easyspeak-qwen-review-focused.XXXXXX) npx playwright test tests/qwen-conversation.spec.ts tests/conversation.spec.ts --reporter=line` | Initial 45 passed / 1 failed, 43.2s: quota-refresh assertion assumed one initial read, but StrictMode causes two. Fixed assertion to baseline + one final refetch. |
| `cd web && EASYSPEAK_SCREENSHOT_DIR=$(mktemp -d /tmp/easyspeak-qwen-review-focused2.XXXXXX) npx playwright test tests/qwen-conversation.spec.ts tests/conversation.spec.ts --reporter=line` | 48 passed, 43.7s (includes two further stale-callback regressions) |
| `cd backend && DATABASE_URL=sqlite:////tmp/easyspeak-qwen-review-full.db .venv/bin/python -m unittest discover -s tests` | 294 passed, 41.890s |
| `cd web && EASYSPEAK_SCREENSHOT_DIR=$(mktemp -d /tmp/easyspeak-qwen-review-full.XXXXXX) npm test` | 278 passed, 7.5m; all suites included |
| `cd web && npm run lint` | Passed (twice) |
| `cd web && npm run build` | Passed (twice); existing >500 kB chunk warning |
| `cd deploy && python3 -m unittest discover -p 'test_*.py'` | 18 passed, 0.038s |
| `git diff --check` | Passed |
| `git diff --cached --name-only` | Empty; no staged files |
| SHA-256 before/after focused and full browser commands | 394 files before / 394 after, zero changed/added/deleted; 59 dirty design status entries preserved |

Fresh screenshot directories resolved to `/tmp/easyspeak-qwen-review-focused.aH7V1i`,
`/tmp/easyspeak-qwen-review-focused2.BmAdHk` and
`/tmp/easyspeak-qwen-review-full.wqbttn`. Hash evidence is
`/tmp/qwen-review-fixes-design-before.json` and
`/tmp/qwen-review-fixes-design-comparison.json`. Passing unchanged hashes only
prove this pass caused no additional damage; they do not repair the original
32→59 dirty-entry incident.

Evidence logs: `/tmp/qwen-review-backend-focused.log`,
`/tmp/qwen-review-backend-full.log`, `/tmp/qwen-review-browser-focused.log`,
`/tmp/qwen-review-browser-focused2.log`, `/tmp/qwen-review-browser-full.log`,
`/tmp/qwen-review-lint-final.log`, `/tmp/qwen-review-build-final.log`,
`/tmp/qwen-review-deploy.log`. Full browser output includes eleven localhost Vite
`ECONNREFUSED` teardown warnings from best-effort keepalive end requests after test
routes are removed. These are not provider calls and no test failed in the final
runs; unlike the previous full-run ledger they are explicitly reported here.

Residual rollout gates remain PostgreSQL/ingress/multi-worker runtime validation,
approved paid smoke and real-device speech/lifecycle quality. Overall task stays
`in_progress` for independent acceptance and the unresolved asset incident.

## Workspace-less Beijing compatibility follow-up (2026-11-09)

Implemented only the approved endpoint-policy amendment; the original feature was
not refactored. `backend/app/utils/conversation_provider.py:qwen_url` now supplies
the single endpoint validation used by both local readiness and the existing
relay. Exact model/region validation happens first. Valid nonempty workspace
retains its existing regional `maas` endpoint (Beijing or Singapore); empty
workspace + Beijing constructs only
`wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime`.
Invalid nonempty workspace never falls back. Workspace-less Singapore,
unsupported model/region and host/URL injection remain rejected. No arbitrary
URL option, runtime retry, credential inheritance or API contract change was added.
Explicit realtime key and nonempty origins remain readiness prerequisites.

Five offline regression tests were added to `backend/tests/test_qwen_realtime.py`:
exact URL/readiness agreement for all three valid combinations; 15 invalid endpoint
cases with admin selection preserving ElevenLabs; invalid bootstrap before
admission; explicit key/origins in both workspace modes (a text-only DB key does
not satisfy readiness); and empty-workspace admin selection, bootstrap, one-use
admission and actual mocked relay initialization on the exact shared URL. The
existing workspace relay assertion remains literal; the helper accepts an explicit
expected URL for the additional shared-host integration case. Existing ElevenLabs,
workspace relay, admission, settlement and migration regressions remain in the
focused/full runs.

Validation from the repository root using the existing venv and a fresh local
file-backed SQLite database (no installs, live calls, production secret access,
remote connections, browser runs, design writes, staging, commit or deploy):

```bash
run_dir=$(mktemp -d /tmp/easyspeak-qwen-compat-backend.XXXXXX)
cd backend
DATABASE_URL="sqlite:///$run_dir/application.db" .venv/bin/python -m unittest tests.test_qwen_realtime tests.test_conversation tests.test_quota
DATABASE_URL="sqlite:///$run_dir/application.db" .venv/bin/python -m unittest discover -s tests
# From repository root:
git diff --check
git diff --cached --name-only
```

- Focused: **60 passed in 14.148s** (previously 55).
- Full backend: **299 passed in 41.407s** (previously 294).
- Logs: `/tmp/easyspeak-qwen-compat-backend.imcYgR/focused.log` and
  `/tmp/easyspeak-qwen-compat-backend.imcYgR/full-backend.log`.
- `git diff --check`: passed; staged path listing empty. An additional explicit
  whitespace check covers the follow-up's untracked code/tests/docs because Git's
  default diff does not include untracked files.
- `.env.example`, operations guidance, realtime spec, design/implementation and
  research notes now supersede blanket workspace-required/legacy-host prohibition
  claims. Frontend code/contracts did not change; browser/lint/build were not rerun.

Official guidance still favors workspace hosts and provides no newer-feature or
ongoing-support guarantee for the shared compatibility host. The earlier live
zero-audio initialization probe is not full speech validation. Production remains
unchanged; deployment/activation, real PostgreSQL/ingress/multi-worker validation,
paid speech/usage cost, human/device echo/interruption/latency/continuation and
operational capacity acceptance remain open. Follow-up independent read-only
review completed: **no issues found**, **OK with operational notes**. It inspected
current resolver/readiness/relay and five regressions without claiming deployment
or full speech acceptance. Parent independently reran **60 focused tests in
13.994s**; log `/tmp/easyspeak-parent-qwen-compat-1gf_wdcj/focused.log`.
Parent diff/context validation passed. See `independent-review.md`.
