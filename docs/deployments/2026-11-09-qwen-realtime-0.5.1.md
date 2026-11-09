# Qwen playback patch 0.5.1 — 2026-11-09

## Current disposition

**0.5.1 is deployed. ElevenLabs remains the global default.** The public browser test observed English input transcription, an interruption while AI audio was actually playing, a second English turn changing the topic to music, and continued AI speech. No relay error or early disconnect occurred during this test.

**The strict combined acceptance still failed:** only one usage notification/record arrived for two audio responses. The backend correctly retained `usage_complete=false`. The original test result is `exit 1`, `duplex_acceptance=false`, with `Mandatory duplex criteria missing before deadline`; this is not rewritten as an unconditional pass. Functional duplex observations and complete supplier-cost acceptance are distinct. Do not claim an exact supplier bill, complete cancellation usage, physical-device quality, or verified savings.

## Approved scope and source

The user approved the two exact commit groups in the task's release plan before staging. Application commit: `c170f472b5dcf3688159a088f4834aca2aa4f0f3` (`fix(conversation): tolerate bounded Qwen playback bursts`), seven approved paths. No amend or push. The application/backend version and frontend notes are 0.5.1; the already deployed 0.5.0 timestamp remains 2026-11-09 16:32:33 Asia/Shanghai.

The backend diff from the previous deployed source is **only** the version default in `backend/app/config.py`. No schema, quota, prompt, protocol, provider URL or credential-resolution change is included. The browser patch separates finite playback headroom (30 seconds / 1,024 sources) from the unchanged two-second server transport queue, checks capacity before allocation, preserves interruption/capture/played-only acknowledgments, and isolates obsolete timers. The earlier deterministic nine-chunk test reproduced `Audio output overload` before the fix.

## Backup and publication

- Build/backup batch: `20261109-173316`.
- Protected server backup: `/home/zhangzhiwei/apps/easyspeak/backups/qwen-20261109-173316` (directory 0700; sensitive backup files 0600). Includes the previous immutable image, dereferenced backend code **and** `.env`, deployment files, and a verified PostgreSQL custom-format dump. The backend archive was checked to contain `backend/.env`, avoiding the earlier symlink-only backup mistake.
- Previous release: 0.5.0, with prior image/backend/web references retained in protected `state.json`; rollback image tag `easyspeak-api:rollback-20261109-173316`.
- Candidate backend: `/home/zhangzhiwei/apps/easyspeak/releases/backend-20261109-173316`.
- Source archive SHA256: `2886e19eba0b6417ea1ae2132d746c5d2f0935f0b67c01b7475e04de71c8091c`.
- New image: `sha256:e004c3319fcf152313019edc50644ad17c4e0ca8028d8abd5ec88ca56f044c3d`; pinned requirements unchanged; TLS-enabled Aliyun PyPI mirror used for the isolated build; `pip check` passed.
- Actual API container activation: **2026-11-09 17:33:57 Asia/Shanghai**. This `StartedAt` is the source for the frontend timestamp, replacing preparation-only 17:26:00.
- Web release: `/home/zhangzhiwei/apps/easyspeak/releases/web-20261109-173357`, 92 packed files. Canonical `deploy/release_web.py` prepare/activate preserved old hashed assets and the rollback tree, with atomic symlink activation.
- Web archive SHA256: `6f0ad2e6f23f70e3960d369d09fea9ea52ec5a5059a8b5c340effe126f748880`.
- Public index SHA256: `782c7ad9ce07591eb10acbf97a267785539cddd607813570fdbe64aebd22256e`.

All current environment settings were preserved except `APP_VERSION`. Candidate preflight compared the existing JWT/admin/ElevenLabs/Qwen/origin settings using server-memory hashes; no secret was printed, committed or transferred to local evidence. Both providers were ready, ElevenLabs was selected, and no active session lease existed before replacement. Docker dotenv preflight used a read-only mount, not literal quoted `--env-file` values. Automatic API failure rollback retained the previous image/backend selection; no production database restore or data deletion occurred. The already operator-installed TLS-preserving nginx relay location was not changed again.

## Offline verification

- Playback patch: 29 focused Qwen tests; 134 combined Qwen/conversation/auth/changelog tests before version preparation; lint/build and independent read-only review passed. Parent independently reran the 29 focused tests. Tests cover real-adapter bursts, partial playback/interruption, pre-allocation duration/node limits and teardown/generation races.
- Version preparation: lint/build and four changelog tests passed. After the actual activation timestamp correction, lint/build and all four changelog tests passed again on a dedicated owned Vite origin.
- One initial parent changelog UI run failed because Playwright reused an unrelated app listening on default port 5174 (its page displayed a different application's 404). That foreign process was not stopped or altered. Re-running the unchanged tests against a fresh owned port passed all four; the original failure log is retained.
- 394 design-file hashes remained unchanged during contained validation. All pre-existing dirty/untracked design assets remain excluded from commits. Earlier screenshot loss was accepted/waived by the user, not restored; this patch did not cause further design writes.

## Online authentication and administration

The old JWT remained valid across API activation: public `/auth/me`, `/review/overview`, `/review/progress/summary` and `/user/achievements` returned 200. Public admin conversation configuration returned 200 with `Cache-Control: no-store`, both providers ready, ElevenLabs selected; this was a read, not a provider switch.

The deployed Chrome acceptance rechecked stale-code-only and expired-token-plus-stale-code scenarios. Each performed exactly one intercepted legacy exchange, zero protected requests before login, removed the old access code after synthetic SMS success, and closed the login gate. Actual production profile/achievements/quota/favorites/progress requests all returned 200 with Authorization and zero error states. SMS exchange alone was intercepted; no actual SMS was sent. No real user's credentials were written to a file or output. The practice/profile login defect is restored independently of the remaining cost gate.

## Authorized live Qwen smoke

This second paid test used a dedicated test identity, a **45-second server-side cap**, actual deployed Chrome UI and audio worklet, synthetic English input, public HTTPS-origin nginx WSS, real Qwen speech and normal application stop/settlement. Only the bootstrap response was injected to pin this test to Qwen without changing the global provider. The previous 0.5.0 test had a 60-second cap; these two maximum caps total 105 seconds, within the approved cumulative two-minute budget. Observed relay-ready durations total approximately 43.52 seconds. No further paid test was automatically started.

Observed 0.5.1 results:

| Signal | Result |
| --- | --- |
| Relay ready / public WSS | yes / yes |
| Input | 1,761 frames; 1,127,040 PCM16 bytes |
| Output | 69 frames; 1,052,160 PCM16 bytes at 24 kHz; peak 15,807 |
| Distinct audio responses | 2 |
| Speech-start notifications | 2; one after output started |
| Interruption while an actual output source was playing | 1 (browser audio-source timing probe) |
| Continued audio in the new epoch | 22 frames |
| Relay errors | 0 |
| Trusted duration / practice debit | 36.31609251199916 relay seconds / 37 practice seconds |
| Settlement / lease | `settled`, `relay_clock` / released |
| Global provider | ElevenLabs, unchanged |
| Usage notifications / complete | **1 / false** |
| Strict test result | **exit 1; complete combined acceptance not passed** |

Final user transcripts were “Hi, I'm Alex. Please count from one to twenty slowly.” and “Sorry. Stop counting. Let's talk about music instead.” The AI's second final transcript changed topic: “No problem, Alex. Let's talk about music instead. What kind of music do you enjoy listening to?” These are synthetic test utterances, not retained real-user speech. No output recording or human-microphone quality test was made.

The single retained usage record reports input 891 tokens (814 text / 77 audio), output 110 (24 text / 86 audio), total 1,001. It is **partial session usage**, not a complete invoice or evidence that the other response was free. The existing relay intentionally preserves missing usage rather than fabricating a cost. The Omni server-event documentation lists `response.done.usage` but the inspected page did not establish a cancellation-completeness guarantee. A different **Qwen-Audio-Realtime** page says usage is returned only for completed responses; that different model-family rule must not be asserted as proven Omni behavior. Supplier clarification or independent billing reconciliation remains necessary.

## Evidence and remaining gates

Local protected-operation and safe test evidence resides under `/var/folders/m4/ztyxx6hn5hz2vnwmjzkwfrl80000gn/T/easyspeak-patch-20261109-173316-8w37mj5d`: API/build operation result, final lint/build/changelog logs, web prepare/activate logs and manifests, `live-auth-acceptance.json`, `qwen-live-smoke.json` and its operation log. Secret-bearing backups remain server-only.

Keep the task in progress: incomplete supplier usage/invoice validation, human English conversation quality, physical desktop/iOS/PWA echo/latency/interruptions and multi-worker runtime acceptance remain unverified. Unsupported Qwen history truncation is still disclosed. Do not turn theory pricing or a 37-second practice debit into an exact fee. The administrator may select providers, but ElevenLabs remains selected; Qwen has functional synthetic duplex evidence, not unrestricted production-quality/cost certification.

For rollback, restore the saved 0.5.0 image/backend selection and canonical prior web selection after draining sessions. Keep the additive schema and current user data; do not restore a database dump routinely over newer production writes. Preserve keys and the working nginx TLS configuration. Never push, amend, archive or silently change the provider as part of this evidence commit.
