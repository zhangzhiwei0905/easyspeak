# Future Learning Mix and Proactive Conversation

## Status and Goal

Planning. The user approved creating this parent and two independently verifiable children on 2026-11-10, then approved a research-only actual-model budget of at most three forty-second sessions (120 seconds total). That budget is complete, with 79.036 seconds observed. Existing seven-day content inventory is explicitly excluded. Application implementation and publication have not started.

Improve future daily learning deliveries to contain exactly ten phrases and ten words, and diagnose/improve the Qwen tutor's tendency to stop without developing the conversation.

## Task Map

- `.trellis/tasks/11-10-daily-content-ten-plus-ten`: future content composition, generator validation, and unpublished inventory compatibility.
- `.trellis/tasks/11-10-qwen-proactive-conversation`: simulated-message diagnosis, proactive follow-up behavior, and response/audio lifecycle verification.

The parent owns requirements and final integration review, not application implementation. Neither child depends on the other to implement or verify its own behavior.

## Requirements and Acceptance

- **P1 — New replenishment composition:** content newly generated from 2026-11-11 in Asia/Shanghai contains exactly ten phrases and ten words. Preserve the existing seven-day unpublished inventory in full; it may still be delivered with twenty words. Published content and learning history remain unchanged.
- **P2 — Continuous tutoring:** use controlled simulated messages to distinguish missing follow-up intent from missing model responses, turn detection, cancellation, and playback problems. Report observations separately from hypotheses. Improve natural conversation without ignoring learner pauses or interruptions.
- **P3 — Independent verification:** each child has its own scoped tests and reviewed planning artifacts. Integration review checks that unrelated provider selection, authentication, quota accounting, and historical course data are preserved.
- **P4 — Safety and provenance:** preserve unrelated dirty design assets. No secrets in prompts, logs, artifacts, or browser configuration. No provider switch, deployment, supplier upgrade, or paid voice test is implied by task-creation consent.

## Known Evidence

- `backend/app/utils/content_gen.py:34` currently requests ten phrases; `backend/app/utils/content_gen.py:44` requests twenty words. Validation at `backend/app/utils/content_gen.py:140-144` enforces those counts. A persisted `prompt.daily_content` override may supersede the default template.
- `backend/app/utils/qwen_relay.py` defines `TUTOR_SESSION`: short friendly replies and interruption awareness, but no explicit proactive follow-up requirement. The configuration uses `semantic_vad`; prompt inadequacy is a hypothesis, not a verified explanation of every stall.
- Read-only production inventory found seven pending future revisions (November 11–17) and three hidden future courses, all with twenty words. Merely changing generation defaults will not update that stock. The content child records a non-destructive migration decision before any write.
- Original Alibaba Omni troubleshooting explicitly mentions brief valid replies such as “yes” being filtered by `semantic_vad`; compare EC VAD separately from a prompt change rather than attributing every pause to instructions. Details and sources are in the conversation child's research.
- The actual-model probe found that `Yes.` produced no speech start/stop, commit, transcript, or response under baseline `semantic_vad`, proactive prompt plus `semantic_vad`, and proactive prompt plus `semantic_vad_ec`. Full sentences already produced relevant follow-up questions. The failure therefore occurs before prompt interpretation, while prompt quality can still be improved independently.
- The prior realtime task remains open for separate supplier-usage/invoice and manual-device/multiworker acceptance. These children do not silently close or expand those gates.

## Blocking Decisions

Inventory treatment is resolved: no existing stock changes. The approved live probe is complete and does not authorize another paid call. Review both children's final design and implementation artifacts before activating either child. Any fresh live voice verification of `server_vad` requires a new explicit bounded approval.
