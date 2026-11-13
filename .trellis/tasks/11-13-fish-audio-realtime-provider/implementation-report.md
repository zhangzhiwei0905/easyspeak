# Fish Audio realtime provider — implementation report

## Status

Offline implementation and production transcript synchronization are complete.
Production version **0.15.1** is live with the administrator's **Fish Audio**
selection preserved. The v0.15.0 empty-history defect is repaired and existing
empty records self-healed without another deduction. Paid device/acoustic/cost
acceptance remains pending. Deployment evidence and rollback details are in
`docs/deployments/2026-11-13-fish-audio-realtime-provider.md` and
`docs/deployments/2026-11-13-fish-transcript-history-sync.md`.

## Delivered

- Admin/provider readiness and server-only Live 3 configuration for
  `fish_audio`, retaining independent ElevenLabs/Qwen behavior and rollback.
- Quota-first private Fish bootstrap, pseudonymous identity, English tutor
  overrides, no recording/tool events, opaque no-store browser credentials,
  cancellation fencing and exact remote cleanup.
- Official `@fishaudio/agent-client@1.0.0` lazy browser adapter with generation
  guards, live segment upsert, speaking/mute state, reconnect snapshot repair,
  safe errors, autoplay retry and stale-session teardown.
- Provider lifecycle observation, balance deadline, remote Stop, actual
  provider-duration settlement, cutoff-overrun evidence and reconciliation.
- Additive transcript schema, whole-snapshot English history normalization,
  post-settlement retry, owner-only list/detail/delete APIs and responsive
  read-only review pages with durable local-delete tombstones.
- Operations/spec documentation in `docs/fish-audio-realtime-operations.md`
  and `.trellis/spec/frontend/realtime-conversation.md` §11.

## Defects found and fixed during review

- A new admin frontend could crash when a rolling-deploy/older backend omitted
  `providers.fish_audio`. Missing readiness now means unconfigured and disables
  selection; the existing old-response admin regression passes again.
- Transcript normalization errors could prevent otherwise valid provider
  duration settlement. Sync is now independent, retains prior good text and
  leaves failed first-time snapshots retryable.
- Settled transcript failures were outside the worker scan. Pending/failed
  snapshots are now retried after settlement without charging duration twice.
- Delete and worker sync could race through stale ORM state. Both now serialize
  through the quota lock and refresh the tombstone before writing.
- A fresh browser adapter start could inherit its previous mute state. Start
  now resets mute explicitly.
- Live Fish history returned message text in `content`, not the early fixture's
  `text`, and completed responses could briefly expose `items=[]`. The old
  normalizer consequently stored an empty ready snapshot and stopped retrying.
  Normalize the real field, keep delayed positive-duration empty pages pending,
  retain prior non-empty snapshots and retry legacy empty-ready rows without
  repeating settlement. No real transcript text was copied into tests or logs.

## Offline verification

- Final backend suite after the live transcript fix: **435 passed, 34 skipped**.
  The skips are the existing
  environment-gated PostgreSQL/memory cases; Fish-specific SQLite contracts are
  included in the passing total.
- Focused conversation/provider/quota suite after the final backend change:
  **93 passed**.
- Fish browser adapter/history file: **6 passed**, including delayed SDK start
  cancellation, autoplay rejection, reconnect and fresh restart.
- Rolling-deploy/admin + Fish focused browser run: **16 passed**.
- Frontend `npm run lint`: passed.
- Frontend `npm run build`: passed. `dist/sw.js` keeps conversation NetworkOnly
  and no-store routing ahead of the general API cache rule.
- Deployment unit tests: **80 passed**.
- `git diff --check`: passed. Secret/logging scan found no raw upstream body,
  transcript, audio, token or API-key logging in the new Fish paths.
- Real isolated PostgreSQL 16 rehearsal: fresh, populated and repeated schema
  migration passed; two concurrent workers produced exactly one 13-second
  consume transaction and balance 887 from 900. The temporary container was
  stopped and removed. The verification script lived only under `/private/tmp`.

- Final full frontend suite: **520 passed** in 13.4 minutes against a fresh
  Vite test server, with screenshots isolated under `/private/tmp`. The two
  earlier failures came from a reused HMR server loading separate timestamped
  and untimestamped reporter modules. The Qwen permission test passed on the
  fresh server; the reporter fixture now derives its same-origin stack URL
  from `window.location.origin` instead of hardcoding port 5174.

## Remaining separately approved gates

- Run bounded paid English conversations on an isolated account: multiple real
  turns, short answers, learner pauses, short tutor turns, follow-up questions
  and actual speaker interruption.
- Verify physical iOS Safari/Android Chrome and desktop on target mainland
  networks: microphone, autoplay, playback, mute, background/reconnect and the
  returned LiveKit edge. Backend TTS proxy success is not WebRTC evidence.
- Verify remote Stop during create/playback, low-balance cutoff and actual
  provider-duration/overrun ledger behavior.
- Verify authenticated history-page rendering, reconnect gap repair,
  pagination, responsive review and persistent local delete/tombstone.
  Production metadata already confirms the repaired 28-message and subsequent
  83-message snapshots with one consume row each.
- Enable Fish globally only after those checks pass. Otherwise retain the
  previous provider; no silent fallback or unplanned WebRTC relay.

This task is not ready to archive merely because deployment and offline checks
pass: live audio/device/cost/history acceptance remains an explicit later step.
