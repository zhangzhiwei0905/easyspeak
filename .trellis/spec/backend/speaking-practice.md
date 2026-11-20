# Scenario Translation Speaking Practice

## 1. Scope / Trigger

Applies to `/api/v1/speaking/*`, `speaking_*` tables, ElevenLabs STT/TTS,
text-LLM evaluation, scene summaries, playback authorization and the speaking
feature switch. This flow evaluates only the transcript text. It is not a
pronunciation or acoustic-fluency scorer.

## 2. Signatures

- `GET /api/v1/speaking/scenes`
- `GET /api/v1/speaking/scenes/{scene_id}`
- `POST /api/v1/speaking/sessions` with `{scene_id: int}`
- `GET /api/v1/speaking/sessions/{session_id}`
- `POST /api/v1/speaking/sessions/{session_id}/attempts` as multipart:
  `prompt_id`, `client_attempt_id`, `duration_ms`, `audio`
- `POST /api/v1/speaking/sessions/{session_id}/advance`
- `POST /api/v1/speaking/sessions/{session_id}/summary/retry`
- `POST /api/v1/speaking/attempts/{attempt_id}/playback`
  with `{variant: corrected|natural|alternative, alternative_index?: 0|1}`
- `SpeakingAttempt.status`: `evaluating | ready | failed`.
- Backend-only settings: `SPEAKING_ENABLED`,
  `ELEVENLABS_STT_MODEL`, `ELEVENLABS_TTS_MODEL`,
  `ELEVENLABS_TTS_VOICE_ID`, `SPEAKING_MAX_AUDIO_SECONDS`.

## 3. Contracts

- Every enabled scene has exactly 10 unique ordered prompts. Sessions copy the
  scene and prompts into `scene_snapshot_json`.
- STT and playback are ElevenLabs-only. The server never falls back to Fish,
  Qwen, Youdao, Baidu or browser recognition.
- STT allowlist is `scribe_v2 | scribe_v3`. TTS allowlist is
  `eleven_multilingual_v2 | eleven_turbo_v2_5 | eleven_flash_v2_5`.
  Voice IDs must match `[A-Za-z0-9_-]{1,128}`.
- A new attempt first reserves `(session_id, client_attempt_id)` as
  `evaluating`, commits that reservation, then calls STT and the text LLM.
  PostgreSQL session-row locking serializes competing requests; the unique key
  is the final duplicate guard. Audio bytes are request-local only.
- A recent `evaluating` reservation returns `409 attempt_in_progress` without
  another provider call. Failed reservations can be retried with the same
  client attempt ID. Reservations older than 180 seconds may be reclaimed.
- Evaluation uses the actual resolved text provider and records its model.
  `evaluator_is_deepseek` is derived from that model, never from current config
  inferred for history.
- Transcript evaluation returns five dimensions, sum-computed total, corrected
  and natural expressions, up to two alternatives, up to three diagnoses and a
  contrast block for modal, tense, collocation and register issues.
- Summary scores are deterministic averages of each sequence's best attempt.
  The LLM may choose any 2-3 recap sequences from 1-10; it cannot alter scores
  or dimension averages. LLM failure stores the deterministic fallback.
- Playback accepts only a variant stored on an owned saved attempt. TTS is not
  a general text proxy, and its in-memory cache key includes API base, model,
  voice and exact text.
- All speaking responses use `Cache-Control: no-store`.

## 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Feature disabled | Return the normal hidden-route 404; no provider traffic |
| Missing key, unsupported model/voice, missing evaluator or no valid scene | `503 speaking_unavailable` before provider traffic |
| Cross-user session or attempt | Uniform `404`; no transcript or provider detail |
| Wrong prompt/sequence or completed session | `409`; progress unchanged |
| Audio below 100 ms or 64 bytes | `422 audio_too_short` |
| Audio over 2 MB or 30 seconds | `413`; no attempt advances |
| Empty transcript, non-English result or text over 2,000 chars | `422`; evaluator is not called |
| Duplicate completed client attempt | Return the stored attempt without STT/LLM |
| Duplicate evaluating client attempt | `409 attempt_in_progress`; provider count stays one |
| Invalid model JSON after one repair | `502 evaluator_failed`; failed reservation is retryable |
| ElevenLabs STT/TTS failure | Generic `502`; no cross-provider fallback |
| Summary model failure | Keep deterministic scores and recommendations; mark summary `failed` |

## 5. Good / Base / Bad Cases

- Good: two concurrent requests with one client attempt ID reserve once, call
  STT once and both observe the same saved attempt.
- Base: a learner re-records the current sentence; a new attempt is added but
  `current_sequence` does not change until an explicit advance.
- Bad: call STT before reserving the idempotency key, trust a model-supplied
  total score, persist raw audio, or synthesize arbitrary client text.

## 6. Tests Required

- `backend/tests/test_speaking.py` asserts exact 10-prompt seeding, ownership,
  completed and concurrent idempotency, retry semantics, best-score averages,
  any-sequence recap selection, `would/could` contrast and audio-claim rejection.
- The same suite asserts exact ElevenLabs STT/TTS URLs, fields, models and
  server-only credentials; unsupported model/voice values fail closed.
- TTS playback must use only a saved owned variant. Cross-user playback is 404.
- Full backend regression command:
  `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend -v`.

## 7. Wrong vs Correct

```python
# Wrong: provider work starts before duplicate requests are fenced.
transcript = await transcribe(audio)
if find_duplicate(client_attempt_id):
    return duplicate

# Correct: commit the reservation, then call providers.
attempt = reserve_evaluating(client_attempt_id)
db.commit()
if attempt.ready:
    return stored_response(attempt)
```

