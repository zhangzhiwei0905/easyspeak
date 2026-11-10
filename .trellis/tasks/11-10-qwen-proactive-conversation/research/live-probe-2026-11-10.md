# Live Qwen Proactive Conversation Probe

## Scope

The user approved at most three actual-model sessions, each capped at forty seconds and no automatic retries. The probe sent synthetic English audio directly to the provider WebSocket. It did not change production configuration, use a real learner account, open a browser microphone, or validate audible playback.

Model: `qwen3.8-omni-flash-realtime`

Total observed time: 79.036 seconds

No exact monetary invoice is claimed. Completed responses contained usage records, but the existing supplier-usage completeness gate remains open.

## Scenarios

Each session used the same three synthetic learner clips:

1. `Hi. I'm not sure what to talk about.`
2. `Yes.`
3. `I like music.`

The probe recorded speech start/stop, input commit, ASR completion, response creation, transcript completion, response completion, audio bytes, and token usage separately.

## Comparisons

| Trial | Instructions | Turn detection | Result |
| --- | --- | --- | --- |
| A | Current tutor prompt | `semantic_vad` | Responded to clips 1 and 3; no provider event for clip 2 |
| B | Proactive tutor prompt | `semantic_vad` | Responded to clips 1 and 3; no provider event for clip 2 |
| C | Proactive tutor prompt | `semantic_vad_ec` | Responded to clips 1 and 3; no provider event for clip 2 |

## Observations

- All trials produced two completed responses with usage present.
- All trial audio transcripts excluded `Yes.` because no input commit or ASR event occurred.
- All three completed first responses asked a relevant follow-up question.
- The proactive prompt did not materially change full-sentence behavior in this small sample.
- `semantic_vad_ec` did not recover the short reply.
- The short reply failed before response generation and before prompt interpretation.

## Interpretation

The reported stall is not explained solely by a missing follow-up instruction. In this controlled sample, short valid speech was rejected or filtered during turn detection. Prompt improvement is still useful for consistency, but it cannot fix a turn that never reaches the model.

Alibaba documents three VAD modes. `server_vad` is the acoustic default, while `semantic_vad` filters semantically weak speech and `semantic_vad_ec` is more interruption-sensitive. The official troubleshooting advice to try EC did not help in this probe. The earlier `server_vad` hypothesis is now superseded by the 2026-11-10 silent-playback report: a more sensitive detector may worsen false/echo interruptions, so it must not be implemented before silent playback, speaker, headphone and genuine-interruption evidence.

## Limitations

- Synthetic TTS audio is not a human microphone, acoustic echo, or noisy-room test.
- No browser playback or physical-device interruption was observed.
- Three clips cannot establish how often the issue occurs in production.
- The probe does not establish that `server_vad` will accept `Yes.`.
- The probe does not close supplier usage completeness, invoice, multiworker, or device acceptance gates.

## Safety

Credentials and provider session identifiers are not included. The probe ran no automatic retries and made no production writes. The experiment budget is exhausted.
