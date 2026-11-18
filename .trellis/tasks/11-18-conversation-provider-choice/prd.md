# User-selected realtime voice providers and model attribution

## Goal

Let learners choose a realtime voice provider per call, let administrators manage which integrated providers are offered together, and let learners review the provider, recorded model, and original-language text of both sides of their past calls.

## Requirements and acceptance

| ID | Requirement | Acceptance |
| --- | --- | --- |
| R1 | Administrators can enable or disable the integrated ElevenLabs, Qwen, and Fish Audio providers independently and pick one enabled provider as the global default. Show configuration readiness separately from enabled status. | Multiple ready providers can be enabled together. An unready provider cannot be newly enabled, changes require administrator authorization, and attempts to disable the default without choosing a replacement are rejected without saving partial state. Existing deployments begin with their current default rather than opening every configured provider automatically. |
| R2 | A signed-in learner selects an offered provider before starting a call. With no explicit choice, use the configured default. A selection affects only that learner's new session. | Two accounts can start different providers without changing global settings. If an explicit choice becomes unavailable, the request fails visibly without allocating a session or contacting another provider. The user can refresh and pick an available option. |
| R3 | The selected provider stays fixed during connection and the call. No automatic cross-provider fallback. | After an acknowledged application stop, a fresh Start can use another provider. Changing the admin configuration does not switch an existing session or alter its quota, stop, settlement, or access controls. |
| R4 | History list and detail identify the recorded provider and model of the specific session. Missing exact model information must be shown as unknown, not inferred from today's configuration or mislabeled using an Agent ID. | Changing or disabling a provider later does not relabel historical records. |
| R5 | Save the chronological, original-language user and AI text of new ElevenLabs and Qwen calls; retain the existing Fish Audio transcript experience. | A normal finalized call with provider text shows both roles after reload and on another signed-in device. Text preserves wording and language; no translation, summaries, or fabricated turns. |
| R6 | Handle delayed, missing, and interrupted transcripts independently of quota and ending the call. | Delayed text can be filled without another call or repeated hangup. Available finalized turns survive ordinary disconnects; when capture is incomplete, history says so instead of presenting fragments as a complete transcript. A transcript failure never extends or changes settlement. |
| R7 | Keep transcript history private and deletable. | Text is only available to the signed-in owner, is not cached or logged, and cannot reappear after local deletion even when synchronization is in progress. Deleting local history does not assert deletion from the provider. The call screen explains that text is saved for review. |

## Out of scope

- In-call handoff or carrying prompt/transcript context between providers, new providers, and UI editing of credentials/endpoints/prompts.
- Collecting or downloading call audio, tool payloads, prompts, or hidden reasoning. Do not change any vendor privacy or retention setting as part of implementation.
- Changes to quota rates, session timeout, or settlement rules; live paid verification, deployment, and new production provider activation require separate approval.

## Scope decision for review

Recommended first release: start capturing new ElevenLabs and Qwen calls after rollout; preserve existing Fish Audio history and show verifiable metadata for eligible older calls without claiming that historical text exists. Qwen's previous relay did not persist text, and older ElevenLabs text would depend on provider retention. Bulk retrieval of older ElevenLabs transcripts would be a separate, explicitly approved backfill.
