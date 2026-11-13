# Fish Audio realtime provider — implementation plan

Status: offline execution and the separately approved no-audio deployment are
complete. Provider activation and paid audio tests remain separate approvals.
The original checklist below is the implementation plan; current evidence and
remaining gates are recorded in `implementation-report.md` and
`docs/deployments/2026-11-13-fish-audio-realtime-provider.md`.

## 1. Freeze contracts and fixtures

- [ ] Confirm the current global provider and preserve it. Review the working
  tree and isolate unrelated dirty learning/memory files from this task.
- [ ] Add sanitized Fish create/get/end fixtures for pending, active, completed,
  failed, malformed and timeout responses. Include message/tool mixed history,
  empty actual conversations and duplicate sync. Never use real tokens or user
  transcript content in fixtures.
- [ ] Extend provider/bootstrap/control API types for `fish_audio` and
  `fish_audio_webrtc`; retain legacy ElevenLabs/Qwen response discrimination.
- [ ] Record the approved Agent ID, Live 3/English/no-recording/600-second v4
  facts and package version `@fishaudio/agent-client@1.0.0` in operations docs.

Validation: existing conversation type tests and fixture schema assertions.

## 2. Backend configuration and Fish REST boundary

- [ ] Add `FISH_AGENT_ID`, `FISH_AGENT_API_BASE`, `FISH_AGENT_ENGINE=live3` to
  settings and `.env.example`; reuse `FISH_API_KEY`/`FISH_PROXY` without changing
  Fish TTS settings or exposing browser secrets.
- [ ] Implement bounded async create/get/end helpers with the configured proxy,
  timeouts, response-size/shape validation and safe status/exception classes.
- [ ] Extend admin provider Literal/readiness/labels to three sources. Reject
  unsupported engine/API-base configuration before changing the saved provider.
- [ ] Add stable server/browser exception codes for Fish setup, upstream,
  transport and history-sync failures. Keep tokens, bodies, prompts, text and
  raw error messages out of logs and diagnostics.

Validation: admin auth/readiness/save tests, malformed config tests, no upstream
call on save, no secret in responses/logs.

## 3. Bootstrap and cancellation

- [ ] Admit the existing app session/quota/start-attempt fence before creating a
  Fish session. Pin Live 3 and app/Fish identities in the correct columns.
- [ ] Build the private session request with pseudonymous `end_user_id`, app
  session metadata, `record_audio=false`, English and server-owned tutor
  overrides. Assert the payload in tests.
- [ ] Return the opaque SDK session token only in a no-store
  `fish_audio_webrtc` bootstrap. Validate transport, expiry, URL/token fields
  without logging them.
- [ ] Recheck the live claim after every await. Stop during creation, malformed
  responses and late credentials must remotely clean up the exact Fish session
  and never revive an old browser/admission.
- [ ] Add old-Fish reconciliation before admission after expiry/unknown state;
  do not allow a second call while the old upstream is active or unknown.

Validation: bootstrap auth/quota/rate/no-store, cancellation-before/during/
after-create, duplicate attempt, owner isolation, malformed payload, setup
failure and no-double-admission tests.

Rollback point: leave Fish unselected; legacy providers must be unaffected.

## 4. Lifecycle, deadline and settlement

- [ ] Branch targeted account termination for Fish remote end and truthful
  transport state. Preserve local immediate stop, durable app revocation,
  lease ownership and independent settlement.
- [ ] Add the Fish lifecycle worker: pending expiry, active start observation,
  per-user `deadline_at`, due remote end and recovery. Keep Qwen's loop and
  database sessions independent and multi-worker settlement idempotent.
- [ ] Implement provider-reported Fish settlement for completed/failed/pending/
  active states. Debit actual duration once, retain cutoff overruns honestly,
  and never promote browser duration to verified usage.
- [ ] Extend reconciliation and `session_result` for Fish without sending Fish
  IDs to ElevenLabs/Qwen APIs or treating unknown cost as zero.

Validation: remote 204/completed/unconfirmed stop, cross-device stop, fresh
restart, active/pending/failed history, deadline with balance below 600,
provider delay/overrun, duplicate end, concurrent settlement and orphan retry.

Rollback point: select the previous provider; remotely drain pinned Fish calls
before reverting runtime support.

## 5. Transcript snapshot and owner history APIs

- [ ] Add `transcript_status/json/synced_at/deleted_at` to the model and additive
  SQLite/PostgreSQL migration. Existing non-Fish rows stay null.
- [ ] Normalize provider `items` into ordered English user/agent messages only;
  exclude tools, prompts, errors, recordings and analysis. Replace one whole
  JSON snapshot atomically and idempotently after provider history is available.
- [ ] Preserve pending/retry states and prior good snapshots. Never reimport a
  `deleted` tombstone or fabricate interruption flags/provider message IDs.
- [ ] Implement owner-only no-store history list/detail/delete APIs with bounded
  pagination, plain-text previews and uniform 404 for foreign/unknown/deleted.
  Exclude unjoined, non-Fish and deleted sessions.
- [ ] Ensure deletion clears only local text and leaves quota/provider settlement
  untouched. Account cleanup continues to delete the owning session rows.

Validation: fresh/populated/repeated migration, message normalization, empty
history, duplicate sync, owner access, pagination, pending/ready/failed states,
delete/re-sync tombstone and no credential fields.

## 6. Official browser adapter

- [ ] Install/pin `@fishaudio/agent-client@1.0.0` and add a lazy-loaded
  `fishAudioConversation.ts` adapter behind the existing provider hook.
- [ ] Map SDK connection/mode/transcript/error/disconnect events, mute and end
  into common callbacks without duplicate final messages.
- [ ] Add reconnect snapshot reconciliation through `getTranscript()`, generation
  guards across dynamic import/permission/start, stale-session teardown and
  autoplay retry. Keep participant credentials in memory only.
- [ ] Preserve ElevenLabs/Qwen adapter behavior and common timer/account-control
  flows. Add provider-correct Fish attribution and recording/transcript notice.

Validation: actual adapter tests with mocked official client for connect,
permission/autoplay failure, partial/final transcripts, speaking, mute,
interruption/disconnect, reconnect gaps, late callbacks, page exit and restart.
Run existing conversation/Qwen suites unchanged.

## 7. History review UI and admin polish

- [ ] Add a conversation-page history entry and feature-flagged list/detail
  routes. Implement list pagination, time/provider/duration/preview/status,
  detail roles/messages, loading/empty/error/retry and long-text wrapping.
- [ ] Add confirmed single-row delete with local-only explanation and tombstoned
  result. Provide no resume, restore, edit, export or stale credential path.
- [ ] Update the admin selector to show ElevenLabs, Qwen and Fish Audio with
  correct current/readiness labels and no text/image setting coupling.
- [ ] Update `AppStatus`/navigation behavior if needed so history is covered by
  the same conversation update suppression and auth lifecycle.

Validation: Playwright owner history flows and responsive checks at 360/390/
768/1024/1440/1920, keyboard/delete confirmation, direct deleted URL, no resume
control, admin three-provider switching and existing conversation layouts.

## 8. Full verification and documentation

- [ ] Run focused backend tests, then the complete backend suite with the
  project's required serialized SQLite environment. Preserve any unrelated or
  pre-existing failures explicitly.
- [ ] Run actual fresh/populated/repeated PostgreSQL migration and concurrent
  settlement/admission rehearsal; SQLite alone is not concurrency proof.
- [ ] From `web/`, run `npm run lint`, `npm run build`, and `npm test` with a
  fresh screenshot output directory. Inspect `dist/sw.js` NetworkOnly ordering.
- [ ] Run relevant deploy unit tests without executing deployment. Update
  realtime/frontend/backend specs only with verified new conventions.
- [ ] Update Fish operations/runbook, user-facing changelog and a later MINOR
  `APP_VERSION` only when a release is separately approved.
- [ ] Complete independent code review across security, lifecycle, settlement,
  history deletion and compatibility before requesting implementation signoff.

Suggested verification commands (adjust only to actual added test names):

```bash
SQLITE_CONFIG_SERIALIZED=1 backend/.venv/bin/python -m pytest -q \
  backend/tests/test_conversation.py backend/tests/test_qwen_realtime.py \
  backend/tests/test_fish_audio.py backend/tests/test_quota.py
SQLITE_CONFIG_SERIALIZED=1 backend/.venv/bin/python -m pytest -q backend/tests
cd web && npm run lint && npm run build && npm test
python3 -m unittest discover -s deploy -p 'test_release_*.py' -v
```

## 9. Separately approved live gates

These require separate authorization beyond the original offline plan. The
first two deployment/no-audio gates were explicitly approved and completed;
the remaining live-audio gates are still pending:

- [x] Configure the production server environment without printing secrets and
  deploy backend + web with the current provider unchanged.
- [x] Verify public no-audio admin/API/migration/rollback behavior.
- [ ] Run a bounded paid test on an isolated account: two or more English turns,
  short answers, learner pauses, actual interruption during playback, mute,
  background/reconnect, remote stop and fresh restart.
- [ ] Test desktop and physical iOS Safari/Android Chrome on target mainland
  networks. Verify the returned LiveKit edge, autoplay, echo and no-recording
  configuration. Backend TTS proxy success is insufficient evidence.
- [ ] Use a low-balance test account to verify backend cutoff and actual
  provider-duration settlement. Reconcile UI, Fish history and ledger.
- [ ] Verify finalized English history appears after leaving/reload, reconnect
  gaps are repaired from provider history, deletion persists after workers, and
  no resume is possible.
- [ ] Enable Fish globally only after explicit acceptance. Monitor errors,
  latency, duration/cost evidence and provider beta changes.

If live connectivity or acoustic behavior fails, leave Fish disabled and record
the failure. Do not silently enable another provider or introduce an unplanned
WebRTC relay.
