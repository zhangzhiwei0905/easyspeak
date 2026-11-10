# Qwen Proactive Conversation Implementation Plan

## Scope

Implement a server-owned proactive tutor prompt because the user clarified that Qwen often fails to ask a follow-up conversation question. Keep `semantic_vad`, interruption handling, playback, admission, quota and settlement unchanged. Do not add `server_vad`, deploy, switch the production provider, run another paid provider call, or claim physical-device acceptance.

## Ordered Work

1. Update `backend/app/utils/qwen_relay.py`.
   - Introduce `TUTOR_INSTRUCTIONS`.
   - Require exactly one natural follow-up question at the end of a normal turn.
   - Treat short answers as meaningful.
   - Suggest one concrete topic/choice when the learner is unsure.
   - Exempt explicit stop/goodbye turns.
   - Keep `turn_detection: {"type": "semantic_vad"}` unchanged.

2. Update backend relay tests.
   - Assert the exact `session.update` instructions and unchanged VAD object.
   - Assert the instructions require one question and preserve short answers.
   - Keep interruption, stale-epoch, transcript, usage, account-stop and settlement tests.
   - Do not add manual commit, `response.create`, `idle_timeout_ms` or a VAD change.

3. Update durable realtime guidance.
   - Record the prompt-only scope and the isolated reasons it cannot fix a pre-model VAD miss or false echo interruption.
   - State that one follow-up question is now a server-owned contract.

4. Prepare a live-validation checklist without running it.
   - Complete sentence.
   - Short `Yes.` answer.
   - Longer follow-up.
   - Human interruption.
   - Intentional thinking pause.
   - Silent learner while Qwen is speaking.
   - Headphones and speakers separately.
   - Echo and background-noise observation.

## Validation

Run focused tests from `backend/` with an isolated SQLite database:

```bash
DATABASE_URL=sqlite:////tmp/easyspeak-qwen-diagnosis.db \
  .venv/bin/python -m unittest tests.test_qwen_realtime tests.test_conversation tests.test_quota
```

Run the full backend suite:

```bash
DATABASE_URL=sqlite:////tmp/easyspeak-qwen-diagnosis-full.db \
  .venv/bin/python -m unittest discover -s tests -t .
```

Run frontend build if the release path still builds the complete web bundle:

```bash
cd web && npm run lint && npm run build
```

Run:

```bash
git diff --check
```

No browser screenshot suite is expected for this backend-only change. If one becomes necessary, set `EASYSPEAK_SCREENSHOT_DIR` to a fresh temporary directory.

## Risky Files

- `backend/app/utils/qwen_relay.py`: one shared realtime session contract and relay lifecycle.
- `backend/tests/test_qwen_realtime.py`: contract, interruption, usage, admission, and settlement coverage.
- `.trellis/spec/frontend/realtime-conversation.md`: cross-layer realtime contract.
- `docs/qwen-realtime-operations.md`: operational and live-validation guidance.

## Review Gates

- The tutor prompt requires exactly one natural follow-up after a normal learner turn.
- Explicit stop/goodbye turns do not force another question.
- No VAD change ships with this prompt-only fix.
- Short replies are not described as fixed without a fresh live voice check.
- `speech_started` still cancels active response and drops stale audio.
- Account Stop remains immediate and independent of provider behavior.
- Quota, ticket admission, provider pinning, usage uncertainty, and settlement authority do not change.
- No production config or current provider selection changes.

## Rollback Point

If prompt tests or downstream relay tests fail, revert only `TUTOR_INSTRUCTIONS` and its focused tests/documentation. There is no VAD, schema or migration rollback. Do not reset unrelated work or dirty design assets.
