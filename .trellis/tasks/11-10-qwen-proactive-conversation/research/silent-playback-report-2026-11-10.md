# Silent Playback / Waiting Report

## Report

On 2026-11-10 the user reported: "我实际没有说话，Qwen 模型很容易停下来等待我回复。"

This is not yet enough to identify one event sequence. It can describe:

1. Qwen stops mid-response because `input_audio_buffer.speech_started` is falsely triggered by speaker echo or room noise. The current relay treats that event as a real interruption and sends `response.cancel`.
2. Qwen completes its turn and the UI remains waiting for a learner response. This is normal turn-taking or a tutoring-prompt issue, not an interruption.
3. The learner speaks briefly but no speech-start, commit, transcript or response reaches the model. The completed synthetic probe already observed this for `Yes.` under semantic and EC VAD.

## Evidence Boundary

- The user report is direct product feedback but contains no event trace.
- The current browser requests echo cancellation, noise suppression and automatic gain control.
- `web/src/lib/qwenConversation.ts` captures audio during playback and does not stop capture on assistant output.
- `backend/app/utils/qwen_relay.py` cancels `active_response` on every provider `speech_started` and emits an interruption epoch.
- The earlier three-session synthetic probe used direct provider WebSocket audio, not a browser microphone, speaker playback, echo path or real device. It cannot reproduce or rule out the reporter's false-interruption path.

## Next Discriminator

Capture metadata only:

- response phase when speech starts;
- active response ID/status;
- whether a user transcript follows;
- whether the response is canceled or completes;
- whether the UI shows a user transcript the learner did not say;
- speaker/headphone and browser/device context.

Do not log raw audio or transcript text. Do not change to `server_vad` until silent playback and speaker echo are tested, because a more sensitive detector may increase false interruptions.
