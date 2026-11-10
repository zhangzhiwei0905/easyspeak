# Qwen Proactive Conversation Design

## Goal

Make the Qwen English tutor continue a learner-led conversation naturally, including after brief answers, while preserving learner pauses, interruption behavior, account Stop, quota accounting, and provider isolation.

## Evidence Summary

The actual-model probe established:

- Full sentences already produce relevant follow-up questions with the current prompt.
- The synthetic `Yes.` reply produces no speech, commit, transcript, or response event under `semantic_vad`.
- A proactive prompt does not fix that pre-model failure.
- `semantic_vad_ec` also misses the same short reply in this sample.
- The user reports that Qwen often stops and does not proactively ask conversation questions. This is a direct product requirement for a stronger turn-taking instruction.
- False acoustic interruption and short-reply filtering remain separately observable risks, but they do not justify changing VAD before the prompt contract is improved.

The evidence supports three independently observable phases:

1. The model receives a learner turn and answers without a suitable follow-up.
2. The model never receives a short learner turn because turn detection filters it.
3. The model is actively responding, but background noise or speaker echo produces `speech_started`, causing application cancellation.

Implement phase 1 now because it is explicitly requested and isolated from turn detection. Do not change VAD for phases 2 or 3; the earlier `server_vad` idea addresses phase 2 but can make phase 3 worse.

## Boundaries

- Backend only: `backend/app/utils/qwen_relay.py` owns the upstream session contract.
- No frontend protocol change.
- No provider switch.
- No schema, quota, account-stop, ticket, admission, or settlement change.
- No new continuously generating timer or idle auto-response loop.
- No `conversation.item.truncate`; interrupted provider context limitations remain unchanged.
- No `server_vad`, `semantic_vad_ec` or acoustic-threshold change in the current planning step.

## Tutor Instructions

Extract the instruction text into `TUTOR_INSTRUCTIONS` and replace the current short prompt with a bounded tutor contract:

- respond briefly to the learner's actual meaning;
- unless the learner explicitly stops or says goodbye, end every normal turn with exactly one specific, easy follow-up question;
- treat `yes`, `no`, and short phrases as meaningful;
- suggest one concrete topic when the learner is unsure;
- ask at most one question at a time;
- allow thinking time and wait for the learner's turn to finish;
- follow interruption intent and avoid assuming unfinished speech was heard;
- correct only important mistakes and do not turn every turn into a lesson.

The instruction must not promise that the model can respond when no turn reaches it. It addresses completed model turns only; VAD and false interruption behavior remain unchanged.

## Turn Detection Decision

Keep the current `semantic_vad` configuration. The synthetic probe showed that it can miss a brief `Yes.`, but neither `semantic_vad_ec` nor an untested `server_vad` setting has established a safe learner-call profile.

The current relay behavior is intentionally strict:

```python
elif kind == "input_audio_buffer.speech_started":
    epoch += 1
    if active_response:
        suppressed.add(active_response)
        await send_upstream({"type": "response.cancel"})
        active_response = None
    await emit({"type": "interrupted", "epoch": epoch})
```

Every provider speech-start event therefore becomes an immediate interruption. If speaker echo or room noise triggers it, the tutor appears to stop for no reason. A future mitigation must not blindly remove this cancellation: genuine barge-in must still release stale playback quickly.

### Discriminating Evidence

Record only event metadata and phase counters, never raw audio or transcript content:

- response ID/status before `speech_started`;
- whether `speech_started` arrived while an active response was playing;
- whether an input transcript delta/completed event followed;
- whether the response ended through cancellation, normal completion, or transport close;
- elapsed time since response creation and last output audio;
- device class and whether output used headphones or speakers.

Decision rules:

- `speech_started` during playback, no user transcript, immediate cancellation: prioritize echo/noise suppression and a confirmation mechanism.
- Normal `response.done` followed by a completed tutor question: prioritize instruction/turn-taking behavior, not VAD.
- Short speech with no `speech_started`, commit or transcript: investigate acoustic turn detection, but retain the false-interruption gate.

### Deferred VAD Mitigations

- A tentative interruption state that pauses/limits stale playback while waiting for transcript confirmation.
- Device-specific echo guidance and an explicit headphones test.
- A guarded acoustic VAD trial only after speaker/echo and silent-playback tests pass.

The existing application behavior stays unchanged:

- microphone capture remains active during model audio;
- `speech_started` cancels the active response and advances the playback epoch;
- queued stale audio is dropped;
- account Stop, transport expiry, and quota settlement remain authoritative.

## Risk

The current browser already requests echo cancellation, noise suppression and automatic gain control, but that does not prove every speaker, browser or room is safe. Conversely, filtering `speech_started` may delay a genuine interruption or allow stale audio to overlap the learner. Any mitigation changes perceived interruption behavior and requires live device evidence.

No data migration or rollback is associated with this planning revision.

## Verification

Offline tests must prove:

- `session.update` contains the exact proactive tutor instructions;
- the instructions require one question for normal turns and exempt explicit stop/goodbye;
- `speech_started` still cancels and suppresses the active response;
- `semantic_vad` and every other turn-detection setting remain unchanged;
- transcript and response fixtures continue to pass through;
- account Stop, provider pinning, quota, and settlement regressions remain green.

Fresh live voice verification is a separate release gate:

- use one explicitly approved bounded session;
- repeat the complete sentence, short `Yes.` reply and longer follow-up;
- remain silent while the tutor speaks, testing both headphones and speakers;
- record speech start/stop, commit, ASR, response, audio, and interruption events;
- test a human interruption and a silence pause;
- correlate each stop with response phase and transcript presence rather than judging only the UI state.

This live gate does not run under the exhausted three-session research budget.

## Compatibility

No public API or database compatibility issue exists. Old sessions keep their server process behavior until deploy; new Qwen sessions use the new session update. Provider selection remains administrator-controlled and unchanged.

## Rollout

This release is prompt-only. It may improve follow-up behavior after the provider creates a response, but it does not guarantee that a filtered short reply reaches the model or that echo cannot cancel playback. A release record must state that VAD and physical-device interruption behavior did not change.
