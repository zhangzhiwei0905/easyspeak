# Qwen Proactive Prompt Verification

Date: 2026-11-10

## Implemented

- `backend/app/utils/qwen_relay.py` defines `TUTOR_INSTRUCTIONS`.
- Every normal completed tutor turn must end with exactly one specific,
  easy follow-up question.
- Short answers such as `yes`, `no`, `maybe` or one word continue the
  conversation; explicit stop/goodbye turns are exempt.
- `TURN_DETECTION` remains `semantic_vad`; interruption, playback, admission,
  quota and settlement paths are unchanged.
- `backend/tests/test_qwen_realtime.py` asserts the exact instructions and
  unchanged VAD contract.

## Passed

- Focused backend regression:
  `tests.test_qwen_realtime tests.test_conversation tests.test_quota`
  - 72 tests passed.
- Full backend suite: 316 tests passed.
- `web`: `npm run lint` passed; `npm run build` passed.
- Python compile check passed.
- `git diff --check` passed.

## Not Yet Verified

- No new paid provider session was run.
- `0.7.0` was deployed on 2026-11-10; see
  `docs/deployments/2026-11-10-learning-mix-proactive-qwen.md`.
- The prompt cannot make an acoustically filtered short turn reach the model.
- A false/echo-triggered `speech_started` can still cancel an active response.
- Physical-device continuation, speaker echo, headphone behavior and a real
  follow-up answer require a separately approved live session after deployment.
