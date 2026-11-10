# Ten Phrases and Ten Words in Future Deliveries

## Goal and Status

Planning child of `.trellis/tasks/11-10-learning-conversation-optimization`. Newly generated replenishment from 2026-11-11 (Asia/Shanghai) must contain exactly ten phrases and ten words, instead of the current ten phrases and twenty words. The user explicitly excluded the existing seven-day pending inventory on 2026-11-10. Creation and this scope are approved; application implementation has not started.

## Confirmed Evidence

- `backend/app/utils/content_gen.py:20` uses persisted prompt key `prompt.daily_content`.
- `backend/app/utils/content_gen.py:34` and `backend/app/utils/content_gen.py:44` specify ten phrases and twenty words.
- `backend/app/utils/content_gen.py:140-144` rejects other counts.
- A read-only 2026-11-10 production inventory found three hidden future courses (November 11–13) and seven pending future revisions (November 11–17), all ten phrases/twenty words, and no active daily prompt override. See `research/initial-inventory.md`.
- Autofill treats those existing revisions as stock, so changing only the default leaves the seven-day backlog unchanged. The course upsert deletes/reinserts all item rows; it must not be used casually for trimming linked records.

## Requirements

- **C1:** new generated daily items have exactly ten valid phrases and ten valid words; prompt and validation agree.
- **C2:** preserve ALL already-generated inventory, including the seven pending revisions and hidden future courses. Existing twenty-word stock may still be published through the current review flow. The new contract applies to replenishment generated from 2026-11-11 in Shanghai time, not retroactively to target dates or existing payloads.
- **C3:** existing published items, IDs, favorites, reviews, progress, publication safeguards, and administrator edits remain intact.
- **C4:** preserve phrase quality, word fields, deduplication, and content review semantics. Do not silently accept arbitrary counts.

## Acceptance

- Generator/validator tests cover valid ten-plus-ten and malformed counts, including old twenty-word model output.
- Default and persisted-prompt behavior are tested or explicitly reconciled with an approved operator action.
- A read-only inventory is evidence only. Tests demonstrate that the new generator does not edit, reject, regenerate, or trim existing stock. No inventory migration or bulk supplier generation is included.
- Historical published content remains readable without a new ten-word constraint being retroactively applied to stored courses.

## Out of Scope

No published-history cleanup, unrelated content redesign, model-provider changes, paid bulk regeneration, deployment, or commit without the relevant approval.

## Blocking Decisions

None concerning existing stock: the user explicitly chose to leave all seven days unchanged. Final design must make the Shanghai generation-time boundary explicit and avoid turning generation-only validation into a historical publication restriction.
