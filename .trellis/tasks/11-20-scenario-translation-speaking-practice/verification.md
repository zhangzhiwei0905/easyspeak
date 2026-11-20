# Scenario translation speaking practice - Trellis 2.2 verification

**Result: offline implementation and automated review passed. This is not
production, paid-provider or physical-device acceptance.** No live ElevenLabs
STT/TTS call, production text-model confirmation, PostgreSQL concurrency
rehearsal, commit, push, deploy, task archive or staging change was performed.
Unrelated working-tree changes were left intact.

## Checked behaviors

- **Scene and progress:** the server-owned hotel scene has exactly 10 unique
  ordered prompts. A session freezes the scene snapshot, rejects wrong
  sequence/prompt submissions and only advances after a ready attempt. Retry
  adds an attempt without changing progress.
- **Attempt admission:** a new attempt commits an `evaluating` reservation
  before provider work. Same-attempt concurrent submissions call STT/LLM once;
  an active duplicate returns `409 attempt_in_progress`, while failed
  reservations remain retryable.
- **Audio boundary:** ElevenLabs STT/TTS use the configured server-only key,
  API base, model and voice. STT sends fixed English language settings.
  Unsupported models/voice IDs fail closed. Raw audio remains request-local and
  is never persisted.
- **Evaluation boundary:** the evaluator uses the resolved text provider and
  records the actual model. Only a model ID containing DeepSeek is presented as
  DeepSeek. Feedback validates the five scoring dimensions, computes the total
  server-side, limits diagnoses/alternatives and rejects acoustic/pronunciation
  claims. The `would/could` fixture requires a contrast explanation.
- **Playback and ownership:** TTS accepts only a saved variant on an owned
  attempt. Cross-user/unknown IDs return uniform 404 and client text cannot use
  the route as a general text proxy. Cache keys include API base, model, voice
  and text.
- **Summary:** the final score is the deterministic average of each sequence's
  best attempt, with the latest attempt winning a tie. The model may select any
  2-3 recap sequences, but cannot change scores. Summary failure preserves the
  deterministic fallback and retry action.
- **Web flow:** stopping the recorder immediately submits one attempt and shows
  transcript, dimensions, diagnoses, corrected/natural expressions and
  playback controls. Re-record, advance, silent auth replay, summary and
  route/unmount cleanup are covered. The recorder keeps audio in memory only.
- **Responsive/action layout:** feedback and desktop action controls do not
  overlap. The page has no horizontal overflow at 360, 390, 768, 1024, 1440 and
  1920 px. The summary title comes from the frozen session scene.
- **Feature gate and caching:** backend `SPEAKING_ENABLED` defaults off and web
  `EASYSPEAK_SPEAKING=1` controls route/navigation emission. The default web
  bundle contains no speaking page copy or route. When enabled, the generated
  service worker registers `/api/v1/speaking/` as `NetworkOnly` with `no-store`
  before the general API cache.

## Commands and results

| Check | Result |
| --- | --- |
| `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v` | **503 passed**, 34 isolated-PostgreSQL tests skipped, no failures. Includes all 10 speaking tests. |
| `cd web && npm run lint` | Passed with no warnings. |
| `cd web && VITE_API_BASE=/api/v1 EASYSPEAK_API_TARGET=http://127.0.0.1:9 EASYSPEAK_SPEAKING=1 npm run build` | TypeScript and production build passed; expected large-chunk advisory only. |
| Enabled asset and service-worker inspection | Speaking copy/route is present. `dist/sw.js` places `/api/v1/speaking/` `NetworkOnly` before `api-cache`. |
| `cd web && VITE_API_BASE=/api/v1 EASYSPEAK_API_TARGET=http://127.0.0.1:9 npm run build` | TypeScript and production build passed; no speaking page copy or client route in generated assets. |
| `cd web && EASYSPEAK_SCREENSHOT_DIR=/tmp/easyspeak-speaking-final-screenshots npm test` | **537 Playwright tests passed** in 13.9 minutes. |
| `git diff --check` | Passed. |

Final visual evidence:

- `web/test-results/speaking-records-one-promp-ad4cc-diate-feedback-and-advances/speaking-feedback-1440.png`
- `web/test-results/speaking-speaking-pages-ha-c3f7a-verflow-at-supported-widths/speaking-hub-360.png`

## Remaining release acceptance

- Execute fresh/populated/repeated additive schema and concurrency checks on an
  isolated PostgreSQL instance.
- Confirm the target production text model. Repository defaults do not prove
  DeepSeek is configured.
- Confirm ElevenLabs account access to the chosen STT model, TTS model and
  voice, then run a minimal non-sensitive paid STT/TTS smoke test.
- Test physical microphone capture, permission behavior, 30-second cutoff,
  upload/playback and audio format compatibility on Chrome/Android and
  Safari/iOS.
- Measure provider latency, cost and failure behavior on the intended
  deployment network and retention policy.
- Enable `SPEAKING_ENABLED` and the web build flag only after the checks above
  and any required release/changelog preparation are separately approved.
