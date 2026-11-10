# Production release plan — R8 / 0.6.0 published

Executed disposition: approved R1 work commit `8426ce8e9b9757cbc9dd5d2407f26173fca52ccb` preceded deployment; actual API activation **2026-11-10 09:38:00 Asia/Shanghai**, canonical web `20261110-093800`. Actual production-clone/fresh PostgreSQL and public control/UI/auth checks passed without supplier connections. Qwen selection was preserved. The approved R2 evidence group includes this plan and the actual-timestamp-only correction; it does not amend/push prior commits or close supplier/device/multi-worker acceptance. See `docs/deployments/2026-11-10-account-session-termination.md`. The authorization and preflight text below records the conditions as approved, not a renewed deployment request.

## R8 commit and publication plan — approved by user (2026-11-10)

After the exact R1/R2 groups and PostgreSQL-gated deployment were presented, the user confirmed at 2026-11-10 09:28 Shanghai. This authorizes these commits and conditional publication, not additional paid voice tests or provider changes. Account-wide stop/fresh restart is a new user-facing capability: `.trellis/spec/backend/release-versioning.md` requires **0.5.1 → 0.6.0**, not a patch bump. Version/changelog preparation follows this approval; its preparation timestamp is not activation evidence. Preserve the administrator's provider selection as found at rollout; the last observed selection was Qwen by administrator action. Do not restore the historical ElevenLabs default, clear users' sessions or silently switch providers.

Offline code review is OK, including the closed P2 validation/no-store fix. The unchanged full backend suite passed **310 in 42.77s** in a fresh test process configured for serialized SQLite before import; focused backend 50, termination browser 10, related browser 166, lint/build and original design hashes also passed. This does not repair the installed default SQLite mode or certify production PostgreSQL/multi-worker/device behavior. The local PostgreSQL execution probe failed before schema setup because the existing venv lacks its declared driver; its owned container was removed, without installation or remote access.

### R1 — executed work commit (19 exact paths)

Message: `feat(conversation): add account-wide stop and fresh restart`.

- `backend/app/models/quota.py`
- `backend/app/routers/conversation.py`
- `backend/app/utils/conversation_schema.py`
- `backend/app/utils/conversation_sessions.py`
- `backend/app/utils/qwen_relay.py`
- `backend/tests/test_qwen_realtime.py`
- `web/src/lib/conversation.ts`
- `web/src/lib/elevenLabsConversation.ts`
- `web/src/pages/Conversation.tsx`
- `web/src/types/api.ts`
- `web/tests/fixtures.ts`
- `web/tests/account-session-termination.spec.ts`
- `web/tests/qwen-conversation.spec.ts`
- `web/tests/realtime-fixtures.ts`
- `.trellis/spec/frontend/realtime-conversation.md`
- `docs/qwen-realtime-operations.md`
- `backend/app/config.py` — only the new version after approval
- `web/src/lib/changelog.ts` — new 0.6.0 entry; preserve all historical entries
- `web/tests/changelog.spec.ts` — match the new entry/version

### R2 — approved final evidence commit (11 exact paths plus actual-timestamp-only correction)

Message: `docs(release): record account-stop verification and rollout`.

- `.trellis/tasks/11-09-qwen-realtime-provider-switch/prd.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/design.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implement.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implement.jsonl`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/check.jsonl`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implementation-report.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/independent-review.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/task.json`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/release-plan.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/research/account-session-termination.md`
- `docs/deployments/2026-11-10-account-session-termination.md` — create only for an actual release; if the intended dated path changes, confirm that path before staging

R2 may also include the necessary **same-version actual-activation timestamp correction only** in `web/src/lib/changelog.ts` and `web/tests/changelog.spec.ts`, with provenance from the actual API StartedAt or canonical web release ID. Preparation timestamps are not activation proof. Commit R1 before deployment, never amend/push, and exclude every existing dirty `design/` path, credential, environment file and temporary diagnostic artifact. R2 records actual results, not planned success; do not archive the task while supplier cost/manual-runtime objectives remain open.

### Approved publication conditions — executed before activation

1. Verify the approved exact scope and new-version checks, backup the actual immutable running image and dereferenced code/env plus PostgreSQL and web pointers. Preserve credentials, current provider selection, existing users and quota/ledger data.
2. Before activation, execute fresh/populated/repeated **actual PostgreSQL** migrations in an isolated local or release environment with the declared driver, importing models/schema only rather than application lifespan or provider calls. Assert old rows, quota/ledger and new attempt/transport constraints. If this fails, stop without activation.
3. Verify an inactive-call window; do not forcibly clear users' leases. Build an isolated candidate, perform version/health/auth checks, activate with immutable-image/env/backend-pointer rollback and atomic checksum-verified web rollback. Keep additive schema on ordinary rollback; never overwrite newer user data with a blanket database restore.
4. Validate existing authenticated pages and safe account-control status/authorization/no-store paths without paid voice generation. No new paid test, supplier upgrade, remote physical ElevenLabs closure claim, default-provider change or forced user-session termination is authorized by this proposal. Additional supplier/manual/multi-worker evidence must remain explicitly qualified.

## Historical 0.5.1 rollout status

User approved P1/P2 on 2026-11-09 before staging. P1 is committed as `c170f47` (exact seven paths). 0.5.1 API activated **2026-11-09 17:33:57 Asia/Shanghai** and canonical atomic web `20261109-173357` is publicly checksum-verified. The corresponding current changelog/test timestamp correction is included under the already approved same-version release-evidence exception; 0.5.0's actual 16:32:33 is preserved. P2 records both actual releases and the failed complete-usage gate; it supersedes the unexecuted original evidence group 3, not existing commits.

Actual synthetic browser/public-WSS observations: two English turns, playing-time interruption and continued music-topic speech, no relay error; 37 practice seconds settled from trusted relay time, lease released. **Strict combined smoke exit 1**: one usage record for two responses, `usage_complete=false`; supplier invoice, physical-device quality and multi-worker runtime remain open. Both providers are ready but ElevenLabs remains selected. No default switch or further paid retry. See the 0.5.1 deployment record for full results/rollback; the task stays in progress and is not archived.

## Historical rollout status before the approved patch

0.5.0 API activated **2026-11-09 16:32:33 Asia/Shanghai**, matching atomic web release verified. Isolated PostgreSQL migration rehearsal, operator-installed nginx, existing JWT compatibility and fresh/stale-auth production browser checks passed. Practice/profile restoration is verified; ElevenLabs remains default. The first isolated paid Qwen smoke returned ASR/audio but disconnected before duplex acceptance (7.20 relay seconds / 8 practice seconds, incomplete usage). A realistic actual-adapter red test confirms the old two-second playback guard rejects a 2.88-second burst.

The browser-only bounded playback fix passes 29 focused / 134 combined tests, lint/build and fresh independent read-only review; parent reran 29 focused tests with 394 design files unchanged. It is not staged/committed/deployed or version-prepared. A new 0.5.1 application release is required. See `research/playback-burst-blocker.md` and `docs/deployments/2026-11-09-qwen-realtime.md`.

The original feature/design/auth groups below were committed with user approval. Their preflight paragraphs are historical. The original release-evidence group 3 has **not** been executed. The proposed two-group amendment at the end would incorporate that outstanding evidence; it is not implicitly authorized by earlier groups.

## Authorization and preflight (historical)

- User approved production deployment under Trellis rules on 2026-11-09, following the proposed at-most-two-minute paid Qwen smoke. Keep ElevenLabs selected by default; no default-provider change is authorized.
- Live health before release: `0.4.1`. This is a new user-facing capability, so target `0.5.0` (minor bump), not a patch.
- Read-only remote preflight: API running, PostgreSQL healthy; web is a release symlink targeting `/home/zhangzhiwei/apps/easyspeak/releases/web-20261108-202551`. Production root `/home/zhangzhiwei/apps/easyspeak`, Compose under `deploy/`.
- The narrow legacy ElevenLabs release helper is insufficient: ship all backend/schema/requirements/frontend code plus the relay ingress configuration. Preserve existing assets, settings and database data.
- User confirmed the following three commit groups on 2026-11-09. Do not push. Release preparation uses the reserved `release_web.py` identifier `20261109-142823`; it is not evidence that activation occurred.
- Release surfaces are now prepared locally for `0.5.0`. Lint/build passed; focused browser **51 passed** (changelog 3, ElevenLabs conversation 28, Qwen 20), real health/version route check **1 passed** without secrets/upstream/lifespan. Parent inspected version, exact current note/assertions and retained cover-history assertions. All 394 design files had identical before/after hashes; temporary ignored screenshot-directory symlink was restored. Evidence `/tmp/easyspeak-v050-release-c7kp0st9`. These are offline checks, not deployment evidence.
- Server-local protected backups completed under `/home/zhangzhiwei/apps/easyspeak/backups/qwen-20261109-142823`: `backend.tar.gz`, `deploy.tar.gz`, `database.dump`, `nginx.conf`, `state.json`. Directory mode 0700, files 0600; PostgreSQL dump TOC was successfully read using `pg_restore --list`. No database restore or live migration performed yet.
- Actual nginx configuration is `/etc/nginx/conf.d/easyspeak.conf`, root-owned and not writable by the deploy account (uid 1001). Initial `sudo -n nginx -t` failed with **`sudo: a password is required`**. No privilege bypass or credential search was used. The operator subsequently ran the prepared one-time helper with sudo in their own terminal and reported success. Parent read-only verification confirmed the exact prepared configuration SHA256 `2fd325b20c12537f018ec65f61bafee54ff421c1b47de57e50d937004e63568e`, one exact relay location, nginx `active`, and public health HTTP 200 / version `0.4.1`. HTTPS and all original bytes are retained except the 16-line insertion. This resolves ingress permission installation, not application deployment or voice acceptance.
- Initial backup script had a local syntax error (no remote execution); corrected run created backend/deploy/database backups and stopped on the assumed `sites-enabled` layout. Read-only inspection identified `conf.d`, then nginx backup and state were completed. These are preparation failures, not service failures. Running API/web/provider settings/environment remain unchanged.

## Proposed work commits

### 1. `feat(conversation): add administrator-selectable Qwen realtime relay`

Include the reviewed feature, spec, operations guidance, and release surfaces. The three release-surface files below still need a `0.5.0` entry/version and focused checks after approval. Changelog timestamps must use the actual activation evidence defined by the release-versioning spec, not an invented time.

- `.trellis/spec/frontend/realtime-conversation.md`
- `backend/.env.example`
- `backend/app/config.py`
- `backend/app/main.py`
- `backend/app/models/quota.py`
- `backend/app/routers/admin.py`
- `backend/app/routers/conversation.py`
- `backend/app/utils/quota.py`
- `backend/app/utils/conversation_provider.py`
- `backend/app/utils/conversation_schema.py`
- `backend/app/utils/conversation_sessions.py`
- `backend/app/utils/qwen_relay.py`
- `backend/requirements.txt`
- `backend/scripts/reconcile_conversation_usage.py`
- `backend/tests/test_quota.py`
- `backend/tests/test_qwen_realtime.py`
- `backend/tests/replay_qwen_controls.py`
- `backend/tests/fixtures/qwen_realtime_events.json`
- `deploy/nginx-easyspeak.conf`
- `deploy/test_nginx_conversation.py`
- `docs/qwen-realtime-operations.md`
- `web/public/conversation-pcm.js`
- `web/src/pages/Admin.tsx`
- `web/src/pages/Conversation.tsx`
- `web/src/types/api.ts`
- `web/src/components/ConversationSettingsPanel.tsx`
- `web/src/lib/conversation.ts`
- `web/src/lib/elevenLabsConversation.ts`
- `web/src/lib/qwenConversation.ts`
- `web/tests/conversation.spec.ts`
- `web/tests/qwen-conversation.spec.ts`
- `web/tests/fixtures.ts`
- `web/src/lib/changelog.ts` (release update pending)
- `web/tests/changelog.spec.ts` (release update pending)

### 2. `docs(conversation): record Qwen design and verification evidence`

- `.trellis/tasks/11-09-qwen-realtime-provider-switch/check.jsonl`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implement.jsonl`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/prd.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/design.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implement.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implementation-report.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/independent-review.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/task.json`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/research/existing-aliyun-key-probe.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/research/realtime-provider-contracts.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/release-plan.md`

### 3. `docs(release): record Qwen rollout and live acceptance evidence`

After deployment, include only the actual release evidence in:

- `docs/deployments/2026-11-09-qwen-realtime.md` (not yet created)
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implementation-report.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implement.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/task.json`
- `web/src/lib/changelog.ts` and `web/tests/changelog.spec.ts` only if a same-version timestamp correction is necessary; follow the release-versioning correction rule.

No amend or push. Archive/journal commits, if the finish-work gates permit them, stay separate and follow work/release commits.

## Authentication incident amendment — approved on 2026-11-09

The user subsequently reported post-login practice/profile failures and requested restoration before deployment. This is additional work outside the original feature commit paths. Original feature/documentation commits are already `a9adac8` and `bddfc1d`; do not amend them. The user confirmed the following two additional groups before staging. Deployment itself and the bounded paid Qwen smoke were already authorized; do not request those permissions again.

### A. `fix(auth): bound recovery and isolate authentication lifecycle`

- `web/src/lib/api.ts`
- `web/src/lib/auth.ts`
- `web/src/App.tsx`
- `web/src/components/AccessGate.tsx`
- `web/tests/auth-lifecycle.spec.ts`
- `web/src/lib/changelog.ts` (mention the login/loading fix in the unreleased `0.5.0` entry; do not alter older entries)
- `web/tests/changelog.spec.ts` (verify the added current-release note)

The retained writer reports expanded authentication **74 passed**, existing UX/profile/experience/learning **84 passed**, lint/build passed, and all 394 design files unchanged. Parent independently reran authentication **74 passed (34.9s)** with zero design hash differences. Follow-up independent read-only review closed all three initial lifecycle findings with verdict OK and no new issue in scope. Parent also passed the three changelog tests, lint and build after adding the current auth release note. These are offline results, not proof that the reported user's production browser is fixed.

### B. `docs(auth): record online incident and lifecycle verification`

- `.trellis/tasks/11-09-qwen-realtime-provider-switch/prd.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/design.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implement.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implementation-report.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/independent-review.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/task.json`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/release-plan.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/research/online-auth-incident.md`

Keep the previously approved post-deployment release-evidence group separate and unchanged. No push, amend, secret material or design assets. The one-time nginx helper is a server-local operations artifact at `/home/zhangzhiwei/apps/easyspeak/backups/qwen-20261109-142823/enable-qwen-nginx.py` (0400, SHA256 `16df18e2efa226293146d60a0d80375108845a480ca02112451d9b12a6dd785c`), not an application source file or a new permanent sudo capability. Its local nine checks covered byte-preserving insertion, malformed inputs, validation failure without reload and reload-failure restoration.

## Explicit exclusions

All 65 currently changed or untracked files under `design/` are excluded from all proposed commits and deployment. They are unrelated screenshot/demo assets; the prior overwrite recovery waiver is not permission to modify them further. No other unrecognized dirty path was found in the preflight inventory. Never stage by `git add .` or `git add -A`.

## Execution after commit confirmation

1. Prepare release surfaces and rerun relevant release checks; commit exact approved paths, with secrets excluded.
2. Take a server-local protected database dump and backups of deployed backend, web symlink/artifacts, environment and ingress configuration. Record rollback paths without exposing credentials. Exercise migration on an isolated PostgreSQL copy before live migration.
3. Set the explicit Qwen realtime key on the server using the existing effective Aliyun key, without exporting it locally or logging it. Use Beijing, empty workspace, exact model, and exact production/WebView origins; do not alter text/image settings or ElevenLabs selection.
4. Deploy backend and web artifacts with a rollback-safe web release; enable the relay WebSocket ingress, validate nginx configuration before reload, then check version, readiness/auth/cache behavior and existing application paths.
5. Perform a bounded synthetic paid audio smoke (at most two minutes) through the deployed relay with an isolated test identity. Preserve the default provider, clean up the test session, and verify settlement/usage. Do not confuse synthetic transport success with human/device quality acceptance or invoice confirmation.
6. Record exact live activation timestamp, pre/post versions, migration/ingress evidence, paid-smoke duration/usage limitations and rollback instructions. Pause or roll back on blockers; do not claim unperformed physical-device or invoice checks.

## Playback patch amendment — approved on 2026-11-09

The user explicitly confirmed these P1/P2 groups after reviewing the seven-path/ten-path summary and linked full plan. Only the exact groups below may now be staged/committed after their checks. This amendment supersedes the **unexecuted** original group 3 by incorporating its 0.5.0 evidence, not by amending existing commits. Existing production deployment and total at-most-two-minute paid-smoke approval remain the outer boundary; no global Qwen activation or larger paid budget is authorized.

### P1. `fix(conversation): tolerate bounded Qwen playback bursts`

Exact seven paths:

- `web/src/lib/qwenConversation.ts`
- `web/tests/qwen-conversation.spec.ts`
- `.trellis/spec/frontend/realtime-conversation.md`
- `docs/qwen-realtime-operations.md`
- `backend/app/config.py` — only required 0.5.1 version preparation, no backend behavior/schema/billing change.
- `web/src/lib/changelog.ts` — new truthful 0.5.1 entry and pending correction of 0.5.0 to its actual 16:32:33 activation; preserve other history.
- `web/tests/changelog.spec.ts` — matching exact version/notes/timestamp expectations.

The four playback/spec/operations files are implemented and reviewed. The three version/release-note files are not yet prepared for 0.5.1; approval does not waive the release checks. Record the canonical preparation identifier distinctly from actual activation and apply only permitted same-version timestamp correction once actual evidence is available.

### P2. `docs(release): record 0.5.x rollout and duplex acceptance evidence`

Exact ten paths, with 0.5.1 deployment record created only if publication is actually performed:

- `docs/deployments/2026-11-09-qwen-realtime.md`
- `docs/deployments/2026-11-09-qwen-realtime-0.5.1.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/prd.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/design.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implement.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/implementation-report.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/independent-review.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/task.json`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/release-plan.md`
- `.trellis/tasks/11-09-qwen-realtime-provider-switch/research/playback-burst-blocker.md`

Necessary post-activation same-version timestamp corrections to the two changelog files remain the release-versioning exception already described in original group 3; do not alter the actual 0.5.0 timestamp again or pretend the planned patch date proves activation.

After confirmation: prepare/recheck 0.5.1, commit only P1 paths, protect the currently deployed 0.5.0 image/environment/web and fresh user data, publish rollback-safely, then run at most one further strictly capped isolated paid smoke within the total authorized budget. Its mandatory criteria are a second final English user turn, interruption after output begins, continued nonzero output, settled server-clock quota, released lease and honest upstream usage completeness. Detect early disconnects instead of trusting the previous basic-only exit code. Preserve the ElevenLabs default. Finish P2 with actual outcomes, even if another blocker prevents acceptance; no archive/overall completion claim while required gates fail.

Exclude every `design/` path, credentials/environment/backups, temporary scripts, traces/audio/test outputs, dependency changes and unrelated modifications. No amend or push. Human-device echo/continuation/WebView, unsupported history truncation and invoice-cost acceptance remain explicitly separate.
