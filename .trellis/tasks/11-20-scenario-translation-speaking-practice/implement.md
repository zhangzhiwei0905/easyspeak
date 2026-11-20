# 情景翻译口语练习 - 实施计划

Implementation status: offline implementation and automated verification are
complete. Live paid provider, production model, PostgreSQL concurrency and
physical-device gates remain separately unapproved.

## 1. Configuration and schema

- [x] Add ElevenLabs STT/TTS speaking settings beside the existing ElevenLabs
  configuration; never expose them through `VITE_*`.
- [x] Add an additive speaking schema initializer for scenes, prompts, sessions
  and attempts.
- [x] Add reading and validation support for the global text-AI settings.
- [x] Add fixed diagnostic codes and rate-limit keys for speaking audio,
  evaluation, summary and playback.
- [x] Add disabled-by-default `SPEAKING_ENABLED` and `__SPEAKING_ENABLED__`
  backend/frontend switches.

Validation:

- [x] Fresh SQLite schema creation.
- [x] Repeated schema initialization is idempotent.
- [ ] Fresh and populated PostgreSQL rehearsal.
- [x] Missing key, voice ID, provider, evaluator key or invalid scene returns
  unavailable without provider traffic.

## 2. Scene seed and evaluator

- [x] Add one 10-prompt vertical-slice scene, preferably hotel check-in.
- [x] Seed scene metadata, communicative goals and references for all 10 prompts.
- [x] Enforce exactly 10 unique sequences in tests and readiness validation.
- [x] Implement the versioned evaluator prompt from
  `research/evaluator-prompt-v1.md`.
- [x] Add Pydantic response models, dimension validation and server-computed
  total/verdict.
- [x] Add one bounded JSON-repair attempt and safe failure mapping.
- [x] Add an automated `would/could` fixture that requires contrast explanation,
  corrected translation and natural version.

Validation:

- [x] Missing/extra/duplicate prompt sequences fail.
- [x] Invalid JSON, wrong score ranges, too many diagnoses, empty corrected text
  and pronunciation claims are rejected.
- [x] Evaluation failure does not advance progress.
- [x] Logs contain no transcript, prompt payload or raw model content.

## 3. ElevenLabs audio adapter

- [x] Implement a server-only `ElevenLabsSpeakingAudioProvider`.
- [x] STT: multipart upload, configured model, `language_code=en`,
  `no_verbatim=true`, disabled audio-event tags and no diarization.
- [x] Validate response types and retain only bounded text, language evidence and
  duration.
- [x] TTS: configured server voice, configured model, MP3 output and same API key.
- [x] Ensure the speaking dependency graph cannot import Fish, Qwen, Youdao or
  Baidu TTS paths.
- [x] Add provider timeouts, safe fixed-code errors and no response-body logging.

Validation:

- [x] Mocked STT tests assert exact request fields and malformed-response handling.
- [x] Mocked TTS tests assert voice/model/API key stay server-side and audio is
  returned as MP3.
- [x] No logs or exception strings contain keys, audio, transcript or synthetic
  text.

## 4. Backend APIs

- [x] Implement scene list/detail.
- [x] Implement session creation with a frozen 10-prompt snapshot.
- [x] Implement idempotent audio attempt upload with ownership, sequence,
  content-type, byte-size, duration and text-length checks.
- [x] Implement retry semantics without advancing the sequence.
- [x] Implement explicit advance with best-attempt selection.
- [x] Implement attempt-scoped playback variants; reject arbitrary text.
- [x] Implement session summary and deterministic fallback aggregates.
- [x] Apply JWT, no-store and rate limits to every route.

Validation:

- [x] Cross-user session, attempt and playback access returns the same safe
  not-found response.
- [x] Duplicate `client_attempt_id` does not call STT/evaluator twice.
- [x] Concurrent duplicate attempts cannot both create provider calls.
- [x] Sequences cannot skip, rewind or advance on failed evaluation.
- [x] Best score ties choose the most recent attempt.
- [x] Scene average equals the mean of 10 best scores.
- [x] TTS cannot be used as a general text proxy.

## 5. Frontend experience

- [x] Add route and navigation behind `__SPEAKING_ENABLED__`.
- [x] Build scene selection with loading, empty, unavailable and retry states.
- [x] Build the 10-step practice screen with stable progress and prompt layout.
- [x] Implement `MediaRecorder` lifecycle, supported MIME selection, 30-second
  auto-stop and cleanup without persistent audio.
- [x] Build upload, transcribe/evaluate loading and recoverable error states.
- [x] Render transcript, scores, diagnoses, contrast explanation, corrected and
  natural expressions.
- [x] Fetch and play only attempt-scoped ElevenLabs audio after user action.
- [x] Implement retry and advance without stale request overwrites.
- [x] Build the completion summary and deterministic fallback display.
- [x] Maintain keyboard, screen-reader labels, reduced motion and 360-1920 px
  layouts without horizontal overflow.

Validation:

- [x] Mock only browser microphone/network boundaries; use real React routes and
  recorder state machine.
- [x] Permission denial, no device, empty audio, timeout and provider errors are
  retryable.
- [x] Late upload/evaluation/TTS responses cannot mutate a new prompt or session.
- [x] Playback stops on advance, retry, unmount and summary.
- [x] No request is made with the speaking feature disabled.

## 6. Integration and release gates

- [x] Run focused backend tests.
- [x] Run existing conversation, quota, TTS and provider regression tests.
- [x] Run frontend lint, build and Playwright tests.
- [x] Run the complete backend regression.
- [ ] Run deploy regressions if release preparation is separately authorized.
- [x] Verify the generated service worker uses no-store and NetworkOnly for
  speaking APIs ahead of general caches.
- [ ] Verify the newest changelog version matches the backend version if release
  preparation is later authorized. Not applicable: no release preparation was
  authorized in this task.

Separate explicit approval required:

- [ ] Confirm the production text evaluator is actually DeepSeek or update the
  configuration requirement.
- [ ] Confirm ElevenLabs account access to the selected STT model, TTS model and
  voice.
- [ ] Run a minimal paid STT/TTS smoke test with non-sensitive test audio.
- [ ] Test microphone capture and audio playback on Chrome/Android and
  Safari/iOS, including 30-second cutoff and timeout behaviour.
- [ ] Measure provider cost and response latency under the intended deployment
  network.
- [ ] Enable the feature switch only after all offline and live gates pass.

## 7. Rollback

- Disable the frontend speaking switch to remove entry and route access.
- Set the backend feature readiness false to reject new sessions and provider
  calls.
- Keep additive tables and sessions for safe diagnosis; do not drop user text.
- Do not change the existing conversation provider setting during rollback.
