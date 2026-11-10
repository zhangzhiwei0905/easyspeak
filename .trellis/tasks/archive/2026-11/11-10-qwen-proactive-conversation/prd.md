# Qwen Proactive Conversation Diagnosis

## Goal and Status

Planning child of `.trellis/tasks/11-10-learning-conversation-optimization`. Investigate the user's report that the Aliyun/Qwen tutor often stops instead of developing the discussion. Use simulated messages to test the explanation, then improve evidence-backed behavior. On 2026-11-10 the user approved task creation and a bounded actual-model experiment. The experiment is complete; application implementation and publication are not yet approved.

## Confirmed Evidence

`backend/app/utils/qwen_relay.py` defines the current `TUTOR_SESSION.instructions`:

> You are a friendly English conversation tutor. Use short turns, allow learner pauses, and gently correct only after the learner finishes. Keep listening during your speech. When interrupted, follow the learner's latest intent; do not assume they heard your unfinished reply.

The prompt has no explicit requirement to ask a relevant follow-up or help a learner choose a topic. The same configuration uses `semantic_vad`. Missing prompting is plausible but does not establish that every reported pause is a model failure rather than a VAD, response, interruption, or playback issue.

Original Alibaba Omni documentation explicitly identifies meaningful brief replies such as “yes” failing to trigger a response under `semantic_vad`, and suggests testing `semantic_vad_ec` for Qwen3.8. EC is more interruption-sensitive, so changing it without testing could worsen learner-pause or echo behavior. See `research/initial-diagnosis.md` for exact sources, competing hypotheses, and why unrelated text-chat/Fun-Audiochat examples cannot substitute for the actual Omni model.

The approved three-session probe used the actual `qwen3.8-omni-flash-realtime` model and synthetic English audio for 79.036 seconds total. Full sentences produced completed responses and relevant follow-up questions in all three baselines. The synthetic short reply `Yes.` produced no `speech_started`, `speech_stopped`, commit, transcript, or response event under baseline prompt/`semantic_vad`, proactive prompt/`semantic_vad`, or proactive prompt/`semantic_vad_ec`. See `research/live-probe-2026-11-10.md`.

After that probe, the user reported that the tutor often stopped and did not proactively ask conversation questions. The user clarified on 2026-11-10 that the main product failure is missing continuation/proactive questioning, not merely a silent diagnostic question. This makes the missing turn-taking instruction a concrete implementation target. False acoustic `speech_started`, short-reply filtering and normal provider completion remain separate risks and are not proven by this report.

## Requirements

- **Q1 — Diagnosis:** compare current and proposed instructions using controlled scripted learner messages, such as a greeting, uncertainty about a topic, a short preference, and an interruption/topic change. Observe provider response creation/completion separately from text and audible output.
- **Q2 — Tutoring:** respond to the learner's actual meaning and end each normal turn with one natural, specific follow-up question; support short or hesitant answers without dominating the conversation or firing multiple questions at once. Explicit stop/goodbye turns are exempt.
- **Q3 — Turn safety:** preserve learner pauses, full-duplex capture, interruption handling, and explicit account Stop. Distinguish a confirmed learner interruption from a false/echo-triggered `speech_started`; do not add endless auto-response loops or treat silence as permission to generate continuously.
- **Q4 — Evidence:** distinguish offline protocol tests, actual model text behavior, actual realtime audio, and physical-device quality. Do not label a prompt-only text experiment as full-duplex acceptance.
- **Q5 — Cost and security:** keep credentials server-side, bound simulation calls/turns/output, record incomplete usage truthfully, and obtain a clear live-test budget before introducing paid voice calls. No real-user session disruption or global provider switch.

## Acceptance

- A small reproducible script identifies whether a response was generated, canceled, completed, delivered, and followed by a suitable question for each learner scenario.
- Baseline and proposed-prompt outputs are compared on the same scenarios, with failures retained instead of relaxed into passes.
- Offline and device evidence distinguish mid-response cancellation from normal completion, including whether a user transcript was falsely created or absent.
- The server-owned session update contains the proactive tutor contract and keeps the current VAD/interruption behavior unchanged.
- Existing quota, provider pinning, account-stop, media cleanup, and playback regressions remain green.
- No claim that supplier usage completeness, invoices, physical microphones, or multiworker production behavior was accepted by these narrower tests.

## Blocking Decisions

The approved experiment budget is exhausted. No additional paid provider call is implied by implementation. The user has now clarified the missing proactive question behavior, so prompt-only implementation may proceed. The earlier `server_vad` proposal remains rejected: it is more acoustically sensitive than the current mode and could worsen false/echo interruption symptoms. VAD changes require separate evidence.
