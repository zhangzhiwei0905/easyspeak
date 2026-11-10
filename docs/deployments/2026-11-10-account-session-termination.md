# Account-session termination and fresh restart — 0.6.0

## Release disposition

- User approved the exact R1/R2 commit groups and PostgreSQL-gated deployment on 2026-11-10, before staging.
- Work commit: `8426ce8e9b9757cbc9dd5d2407f26173fca52ccb` (`feat(conversation): add account-wide stop and fresh restart`), 19 approved paths.
- API activation: **2026-11-10 09:38:00 Asia/Shanghai**, from the new container's actual StartedAt. The canonical web release is `20261110-093800`; the changelog and its test use this actual activation time, not the earlier preparation time.
- API and web **0.6.0 are live**. Public health and the exact public index checksum were verified.
- Administrator-selected **Qwen was preserved**. No provider-setting write, forced termination of a real user's session, supplier upgrade, SMS send, microphone request or additional paid voice call was performed for this release.
- This completes the R8 implementation/publication scope, not overall supplier-cost, physical-device or multi-worker acceptance. The larger task remains in progress.

## Delivered behavior and boundaries

An authenticated owner can discover an account session after refresh or an admission conflict and request targeted, idempotent termination. Stop can target a known session or the UUID start attempt created before bootstrap. Durable owner-scoped cancellation prevents a stopped attempt from later issuing credentials, including when Stop arrives before bootstrap.

Application revocation and release of the matching admission claim commit before transport shutdown or provider billing lookup. A subsequent **explicit** Start resolves the administrator's then-current selection and obtains a fresh session. Delayed termination, credentials, callbacks, lease release or settlement for session A must not revoke or mutate session B. There is no automatic restart or silent provider fallback.

Application acknowledgment, transport closure and asynchronous settlement are distinct states. Qwen's backend-owned connection observes persisted stop during setup and active operation. The owning ElevenLabs SDK is disconnected; unconditional physical closure of an ElevenLabs connection on another device is **not established**. An unconfirmed upstream connection and possible billing overlap are disclosed. Account termination is not a promise of zero supplier overlap or stopped billing.

A local/offline stop releases local media immediately but retains a retryable server target until acknowledgment. It does not falsely display account-wide success. Request-validation failures in the conversation namespace retain standard FastAPI 422 bodies and `Cache-Control: no-store`.

## Immutable artifacts and rollback inputs

Release batch: `20261110-093647`.

- Source archive: 68 committed backend files; SHA-256 `51b58dfef5e3e6f1c0f7540855ca2a8d5509a4674903d6ff36dbf2551c8ab3ea`.
- API image: `sha256:3d463b863b66b76abfd38e63baf226f994fc468e97112927da3e5257809e1cd4`.
- Candidate/backend release: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261110-093647`.
- Web release: `/home/zhangzhiwei/apps/easyspeak/releases/web-20261110-093800`.
- Canonical web manifest: 92 files; archive SHA-256 `223f87bff8f883a9a90ba33e200bff1b0fd7c3f64abd18253127c8f8ada520db`; public index SHA-256 `f5c0799551a77271cd41dd81dd443c40b8c26d16c03a7604ccad06f6d5711abe`.
- Protected server-side backup: `/home/zhangzhiwei/apps/easyspeak/backups/qwen-20261110-093647`. It includes the immutable previous API image, dereferenced previous backend/env, deployment inputs, verified PostgreSQL dump and previous web/backend state. Secrets stay server-side and are not release artifacts.
- Previous API image: `sha256:e004c3319fcf152313019edc50644ad17c4e0ca8028d8abd5ec88ca56f044c3d`; previous backend `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261109-173316`; previous web `/home/zhangzhiwei/apps/easyspeak/releases/web-20261109-173357`.

The controller checked for no active application leases both before and after preparation/rehearsal; it did not clear real-user leases. Existing credentials, JWT compatibility, quota/ledger data and current provider selection were preserved. Only the application-version environment value changed. The candidate used declared pinned dependencies and the TLS-enabled Aliyun Python package mirror; no local dependency or system-runtime installation was made.

The canonical web helper prepared and atomically activated the new symlink, retaining old hashed resources and rollback state. Existing nginx TLS/WebSocket configuration was unchanged. Backend activation included automatic old-image/link/environment rollback on failed health/auth checks. No rollback was needed. If an operator later rolls back, restore the protected old image/environment/backend and canonical prior web release after draining sessions; retain additive schema. Do not blindly restore the database dump and discard newer user writes.

## PostgreSQL execution before activation

The new image's declared driver executed pure model/schema initialization, not application lifespan or generation/provider jobs, against two owned isolated databases:

1. A restored production clone with **19 existing tables**.
2. A fresh database.

Each ran `Base.metadata.create_all` and the additive migration **twice**. All old row values, columns and counts were compared; populated data, quota and ledger values were preserved. Transport columns and the owner/start-attempt composite primary key were verified. Both databases passed revocation-before-settlement, late-A termination and conditional lease release preserving B, durable cancellation before bootstrap, and concurrent admission yielding one 200 and one 409. Supplier calls: **0**. Owned probe containers and databases were removed.

Earlier local rehearsal setup failed at `ModuleNotFoundError: No module named 'psycopg2'` before schema creation because the existing venv lacks the declared PostgreSQL driver. That failed setup was cleaned up, not called a migration failure/pass, and no driver was installed. The successful release-image execution above supersedes the missing execution gate without erasing the setup failure.

## Offline and independent verification

- Fresh read-only review: account-control protocol and stale-work isolation OK. Its P2 pre-handler validation/no-store finding was fixed and independently closed; no new issue remained in that scope. Reviewers did not execute tests or production operations.
- Focused backend: **50 passed**.
- Unchanged full backend suite: **310 passed in 42.77s**; implicated generation-job module: **40 passed in 0.91s**. These ran in fresh test processes configured with `SQLITE_CONFIG_SERIALIZED` before the first SQLite import. Existing Python 3.9.6 / SQLite 3.54.0 is compiled `THREADSAFE=2`, while old StaticPool generation tests share a connection across threads. No application source, assertion, installed runtime or production SQLite setting was changed. Preserve the earlier native default-mode crash; the default runner was not repaired.
- Browser runs: **166 related**, **10 new termination**, and a broader selection split as **137 before command timeout + remaining 14 sequentially**. Runs overlap and are not one unique-case total.
- Final activation-timestamp rebuild: lint/build passed; **5 changelog tests passed** on an owned random Vite origin. A foreign service on the default test port was not touched.
- All **394 original design-file hashes** remain unchanged; all **65 pre-existing dirty design paths** remain outside the commits. Temporary screenshots went outside the repository and the original ignored test-results directory was restored.

Preparation incidents were recovered explicitly: the version-check wrapper initially compared a resolved `/private/tmp` symlink with an unresolved `/tmp` path and declined cleanup. Its retained original 239-file test-results backup was verified and restored; the final wrapper resolves both sides and cleanup passed. The first staged whitespace check caught one extra EOF blank line in a new fixture; only that blank was removed before the work commit. Neither incident changed deployment scope or user assets.

## Public post-deployment verification without paid voice

Using only isolated synthetic identities and in-memory JWTs, actual public HTTPS requests verified:

- Active discovery, owner isolation/foreign 404, targeted/idempotent stop and admission release.
- Cancel before bootstrap causes that same attempt to return 409; a fresh attempt obtains a Qwen **application ticket only**, without connecting a WebSocket.
- A stale A stop leaves B active. Malformed/invalid control bodies and missing authentication retain no-store handling.
- Tickets remain unclaimed, accounted seconds remain **0**, and the administrator's Qwen selection is unchanged.

Installed Chrome then loaded the actual deployed conversation page: discovered its own isolated account session, clicked **结束账户当前对话**, received acknowledgment, enabled **开始对话**, and reloaded without a stale target. The test did not click Start: microphone requests **0**, WebSocket connections **0**, paid voice calls **0**. Only its own isolated test session was cleaned up.

The deployed auth regression check covered stale-access-code-only and expired-token-plus-stale-code. Each made exactly one intercepted legacy exchange, mounted zero protected requests before login, cleared the old code after a synthetic SMS exchange, and showed no profile error. Real authenticated achievements, quota, favorites and progress endpoints returned 200 with Authorization. No actual SMS was sent. The previous JWT also remained valid on `/auth/me`, review overview/progress and achievements after API activation.

Execution evidence is retained in the protected server release state/logs and local `/var/folders/m4/ztyxx6hn5hz2vnwmjzkwfrl80000gn/T/easyspeak-r8-release-20261110-093647-p_a5ebwh/`, including `release-operation.log`, `web-activation.log`, `live-control-check.log` and `live-browser-acceptance.json`. Temporary controllers are evidence, not committed release inputs; credentials, tickets, full phone numbers and raw real-user session identities are not published.

## Remaining acceptance

- The previous 0.5.1 synthetic paid test observed actual playback interruption and second-turn continuation, but its strict combined gate still failed: one supplier usage record for two responses, `usage_complete=false`. This release does not relabel it as a pass, invent missing usage or establish invoice cost/savings.
- No additional paid voice test was authorized or run for R8. The previous cumulative two-minute authorization is not renewed by commit/deployment approval.
- Physical microphone/echo/interruption quality, other-device ElevenLabs physical closure, real multi-worker relay/recovery and capacity remain operator acceptance work. Isolated PostgreSQL concurrency and mocked process boundaries are not a deployed multi-worker test.
