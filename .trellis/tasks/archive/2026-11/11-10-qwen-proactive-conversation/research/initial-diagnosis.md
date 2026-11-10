# Initial Tutor / Turn Detection Evidence

## Scope

Read-only planning research on 2026-11-10. No additional supplier call, production configuration change, or audio generation request has been made. Task creation is approved; implementation and a new paid simulation budget are not yet approved.

## Current Application

- `backend/app/utils/qwen_relay.py:22-33`: `TUTOR_SESSION` contains a short friendly-tutor prompt and `turn_detection: {type: "semantic_vad"}`. It does not explicitly require a relevant follow-up question or scaffolding for hesitant answers.
- `backend/app/utils/qwen_relay.py:230-244`: handshake waits for `session.created`, sends `session.update`, and waits for `session.updated`.
- `backend/app/utils/qwen_relay.py:278-284`: a speech-start event suppresses the active response, sends `response.cancel`, and advances the playback epoch. A false/over-sensitive interruption can therefore look like an unfinished answer.
- `backend/app/utils/qwen_relay.py:285-298`: `response.done` usage is observed independently from playback. Missing supplier usage remains an existing unresolved acceptance issue, not a reason to invent a successful response.

## Original Official Documentation

Retrieved original visible article text with Python urllib/HTMLParser, not just search snippets:

1. https://help.aliyun.com/zh/model-studio/realtime
   - Troubleshooting explicitly says that when valid brief replies such as “yes” do not trigger a response with `semantic_vad`, Qwen3.8 users may try `semantic_vad_ec`.
   - `semantic_vad_ec` is more willing to detect speech and trigger interruption, while still filtering background noise. It is described for service/business use; it is not automatically the best choice for hesitant language learners.
   - VAD normally commits audio and generates responses automatically; Manual mode requires explicit commit and `response.create`.
2. https://help.aliyun.com/zh/model-studio/client-events
   - Confirms the three VAD modes and `response.create` / `response.cancel` semantics.
   - `idle_timeout_ms` is documented only for specified Qwen3.5 models with `server_vad`, not the current Qwen3.8 + semantic VAD configuration. Do not add an unsupported idle-reprompt parameter.
   - No `input_text` field was found in the original article. Search returned examples from the DIFFERENT Fun-Audiochat/Qwen-Audio family; those do not prove support for Omni user text injection.

## Hypotheses and Discriminating Tests

- H1: the model receives a complete learner turn but answers without a follow-up. Compare current and candidate tutor prompts while holding VAD, learner input, and response limits constant.
- H2: semantic VAD filters a meaningful brief learner response. Compare current semantic VAD and `semantic_vad_ec` with identical short synthetic audio; observe speech start/stop, input commit/transcript, and response creation.
- H3: response is created but canceled, suppressed, or not played. Record response IDs/status, interruption epochs, output bytes, and actual playback separately. Do not infer this from transcript alone.

A proposed bounded experiment uses the SAME realtime model and synthetic English audio, not a different text-chat model. Compare baseline prompt/VAD, revised prompt/same VAD, then revised prompt/EC VAD if budget permits. Use short fixed scenarios and explicit maximum session counts, per-session deadlines, output limits, and no automatic retries. Preserve all failed runs. Actual audio calls require approval first.

## Safety

No global provider switch, real-user session stop, Enterprise feature upgrade, additional microphone capture, or raw credential logging. Do not claim physical-device, full-duplex, complete supplier billing, or multiworker acceptance from a narrower prompt/VAD comparison.
