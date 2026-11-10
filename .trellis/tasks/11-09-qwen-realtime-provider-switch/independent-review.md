# Independent code review — R8 follow-up and historical releases

## R8 account-session termination — final code review OK (2026-11-10)

The fresh read-only reviewer verified targeted owner-only termination, durable pre-admission cancellation, old-A/new-B admission and transport/accounting separation, Qwen initialization cancellation and stale browser/SDK callback isolation. Initial **OK with notes** identified one P2: request validation could produce 422 before endpoint no-store headers. The namespace-local HTTP route fix preserves standard FastAPI validation output and leaves HTTPException, WebSocket routing and unrelated admin validation alone. Final two-file recheck: **P2 closed, no new issue found**.

Artifacts: `/Users/zhang/.pi/agent/sessions/--Users-zhang-Documents-VscodeFiles-easyspeak--/subagent-artifacts/outputs/81456b5d-f6e2-4400-9ce5-316faa76fb7f/account-session-termination-independent-review.md` and `/Users/zhang/.pi/agent/sessions/--Users-zhang-Documents-VscodeFiles-easyspeak--/subagent-artifacts/outputs/81456b5d-f6e2-4400-9ce5-316faa76fb7f/account-session-termination-independent-review.ebc6c214.md`. The reviewer executed no tests or operations; reported execution is the writer/parent evidence, not independent test execution.

After that recheck, the parent isolated the native test runtime: existing SQLite is compiled `THREADSAFE=2` while old StaticPool generation tests share one connection across threads. A fresh process accepted `sqlite3_config(SQLITE_CONFIG_SERIALIZED) == 0` before importing SQLite; the implicated module passed 40 tests, then the unchanged full backend suite passed **310 in 42.77s**. This new evidence supersedes the missing all-green-suite result in the retained reviewer artifact, but does not repair installed/default SQLite behavior or prove every earlier failure's cause. The prior 26 failing nodes separately passed after 09:00; date/publication-cutoff causality is demonstrated for one Favorites test, not all 26.

Focused backend **50 passed**; actual-module/browser evidence, lint/build and design preservation are in the implementation report. After explicit R1/R2 and deployment approval, work commit `8426ce8` shipped **0.6.0**, API activation 2026-11-10 09:38:00 Asia/Shanghai. Before activation, the release image executed populated/fresh PostgreSQL migrations twice, preserved all old data and passed late-A/cancel/admission checks. Public API and actual deployed account-stop UI/auth checks passed with zero microphone/WebSocket/paid voice calls. These are parent execution results, not additional independent reviewer execution. The earlier local missing-driver setup failure remains recorded. Multi-worker/device behavior, complete supplier usage/invoice and unconfirmed cross-device ElevenLabs physical closure remain open; code-review/publication success does not close the overall task. See `docs/deployments/2026-11-10-account-session-termination.md`.

## Historical 0.5.1 release disposition

The independently reviewed patch is committed as `c170f47` and **0.5.1 is deployed** (API activation 2026-11-09 17:33:57 Asia/Shanghai). Fresh final version checks passed lint/build/four changelog tests. Public runtime observations prove two-turn synthetic English dialogue, interruption during actual playback and continued audio, with correct trusted settlement and released lease. The strict combined test nevertheless exits 1: only one supplier usage record for two audio responses, `usage_complete=false`; complete cost acceptance remains open. Existing auth recovery and no-store admin checks passed; ElevenLabs stays default. This is not an additional independent review or invoice/device certification. See `docs/deployments/2026-11-09-qwen-realtime-0.5.1.md`.

## Playback-burst review — historical pre-deployment snapshot

Fresh read-only reviewer found **no issues**, verdict **OK with notes** for the four-file browser playback patch. It inspected actual source/tests and saved red/green logs, but executed no tests or remote operations and did not authorize staging/deployment/provider activation. Artifact `/Users/zhang/.pi/agent/sessions/--Users-zhang-Documents-VscodeFiles-easyspeak--/subagent-artifacts/outputs/dc532b45-5a9d-4e9f-bc4e-9683715bd715/qwen-playback-burst-independent-review.md`.

Verified finite 30-second / 1,024-source checks before audio allocation, unchanged 96,000-byte frame limit, immediate interruption/epoch drop with live capture, played-only cumulative throttled advisories, completion deduplication and generation-safe timer/heartbeat cleanup. Actual-adapter tests reproduce the old guard with nine 320 ms chunks and cover partial playback, capacity boundaries without allocation, capture continuity and stale callbacks. Worker: **29 Qwen / 134 combined tests**, lint/build; parent: **29 Qwen in 31.3s**, diff check, **394 design files unchanged**. See `research/playback-burst-blocker.md` for anchors and logs.

Current production is **0.5.0**, auth/profile/practice online acceptance and PostgreSQL/ingress checks passed. First paid Qwen smoke proved basic ASR/audio only and failed duplex acceptance; usage was incomplete. The playback patch is not committed/version-prepared/deployed and requires 0.5.1 plus explicit commit approval and a strict paid retest within the total two-minute authorization. Keep ElevenLabs default. Review OK does not prove human echo/latency/perception, WebView behavior, invoice cost or history truncation. Sections below preserve earlier review snapshots, not current no-deployment assertions.

## Authentication release-blocker follow-up — OK

Fresh read-only review initially found two P1 and one P2 lifecycle defects after the first auth implementation: obsolete startup work blocked successful replacement login; protected 401 during explicit exchange invalidated that exchange; logout during animation left a permanent success screen. The retained writer fixed all three. Follow-up verdict **OK**, all findings closed, no concrete introduced issue in the five-file scope.

Closure anchors: `web/src/lib/auth.ts:6-15`, `web/src/lib/auth.ts:58-94`, `web/src/App.tsx:47-72` (current-session readiness without skipping animation); `web/src/lib/api.ts:72-77`, `web/src/lib/api.ts:121-135` (pending replacement ownership and bounded retry); `web/src/components/AccessGate.tsx:43-68` (invalidated animation timer/form). Regressions `web/tests/auth-lifecycle.spec.ts:361-406` hold startup unresolved through new-session mounting, `web/tests/auth-lifecycle.spec.ts:408-461` cover response orders and replacement outcomes, `web/tests/auth-lifecycle.spec.ts:206-229` and `web/tests/auth-lifecycle.spec.ts:463-495` require usable form restoration. Stale/default gate snapshot coverage is `web/tests/auth-lifecycle.spec.ts:497-538`.

Writer executed **74 auth / 84 existing page** tests plus lint/build. Parent independently executed **74 auth (34.9s)**, **3 release-note tests (2.7s)** and lint/build, with 394 design files unchanged. Reviewer inspected current source/diffs/tests but executed no commands or tests. Artifact `/Users/zhang/.pi/agent/sessions/--Users-zhang-Documents-VscodeFiles-easyspeak--/subagent-artifacts/outputs/ea537ce8-6162-4193-8abf-3f730900df0f/auth-release-blocker-followup-review.md`. This is code acceptance, not proof of production restoration or real speech/device quality.

## Workspace-less Beijing follow-up — independent verification

A separate read-only review of the narrow endpoint-policy follow-up found **no
issues**; verdict **OK with operational notes**. Reviewed current source and
regressions: `backend/app/utils/conversation_provider.py:14-44`, shared resolver
use in `backend/app/utils/qwen_relay.py:122-129`, admin/bootstrap readiness gates,
and five tests in `backend/tests/test_qwen_realtime.py:132-239`. Valid workspace
precedence and fail-closed malformed/unsupported inputs are preserved; only
empty-workspace Beijing gets the fixed shared host. No arbitrary URL, implicit
text-key inheritance or runtime fallback was added.

Worker execution: focused **60**, full backend **299** passed. Parent independently
reran focused **60 in 13.994s**; log
`/tmp/easyspeak-parent-qwen-compat-1gf_wdcj/focused.log`; diff and task-context
validation passed. Reviewer did not execute tests or access remote systems.
Frontend unchanged; prior browser/lint/build evidence is not a new rerun.
Production is unchanged, full speech/cost and operational rollout gates remain
open. This review does not authorize deployment or activation.

## Original feature verdict and scope

Initial read-only review blocked acceptance on three P1 findings and one P2
finding. A separate implementation pass fixed them with regressions. The original
reviewer then inspected actual code/tests again: **OK with notes**, all four
findings closed, no concrete introduced defect in the follow-up scope.

This is not overall task acceptance, deployment authorization, or proof of real
provider/device quality. The reviewer did not execute tests or change files.

## Verified closures

1. **Playback controls:** `web/src/lib/qwenConversation.ts:150-208` coalesces
   cumulative positions per response and sends at most one advisory control per
   100 ms globally. Interruption aggregates sources; end/failure clear queued
   controls and timers without delaying stop. Tests in
   `web/tests/qwen-conversation.spec.ts:242-298` invoke 42 actual chunk callbacks,
   duplicate completion, interruption and restart; captured timestamped controls
   are replayed through the actual backend relay by
   `backend/tests/replay_qwen_controls.py:13-35`.
2. **Legacy missing upstream identity:**
   `backend/app/routers/conversation.py:118-151` exposes a usable app-session end
   handle for the legacy API only when upstream identity is absent; ownership
   and stored provider are checked. New bootstrap preserves nullable upstream
   identity. `backend/tests/test_qwen_realtime.py:474-524` covers end, duplicate,
   restart, ownership, wrong-provider rejection and no app handle sent upstream.
3. **Pending settlement:** `web/src/types/api.ts:401-413` models pending/final
   results. `web/src/pages/Conversation.tsx:93-149` uses bounded retries (ten
   attempts / 15 seconds), session-scoped invalidation, final-only summaries and
   authoritative quota refetch. Manual end closes transport first. Tests in
   `web/tests/qwen-conversation.spec.ts:313-453` cover pending/final, failure,
   timeout, lifecycle cleanup and late results from an earlier call.
4. **Provider notice:** `web/src/pages/Conversation.tsx:449-453` follows the
   pinned provider; Qwen wording does not invent a retention promise.

Line numbers describe the reviewed revision and may move in future changes.

## Execution evidence

- Implementation pass: full backend **294 passed**, browser **278 passed**,
  deployment helpers **18 passed**, lint/build passed.
- Parent independent run: focused backend **55 passed in 13.981s**;
  `/tmp/qwen-parent-verification.log`. Parent `git diff --check` passed.
- Browser screenshots were redirected to fresh temporary directories. Later
  hash comparison: **394 before / 394 after, no differences**. This proves only
  containment of later runs.
- Exact command ledger: `implementation-report.md`.

## Original feature open gates (historical snapshot)

- Original screenshot preservation was violated by the first full browser run.
  Initial 32 dirty design entries became 59; original dirty bytes were not
  backed up. Incident disclosed; no destructive restoration/deletion attempted.
  User accepted screenshot loss and waived recovery on 2026-11-09 after this
  review. Original bytes were not restored. Parent read-only check found no
  changed/untracked media or fonts outside design/ and no runtime references to
  affected screenshot paths. Do not claim unchanged later hashes repair it.
- Real PostgreSQL migration execution, production proxy/Origins and multi-worker
  runtime validation remain outstanding.
- Paid smoke and deployment require separate approval; real ASR, echo,
  interruption continuation, mute, permissions, lifecycle and cutoff need
  target-device/provider validation. Undocumented history truncation is not
  implemented or claimed.
- Keep ElevenLabs selected until rollout gates are satisfied. No deployment,
  paid call, commit, archive or overall task completion occurred.
