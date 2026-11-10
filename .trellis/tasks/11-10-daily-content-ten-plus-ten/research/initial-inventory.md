# Generator and Future Inventory Evidence

## Read-only Observation — 2026-11-10

A PostgreSQL `SET TRANSACTION READ ONLY` probe inside the existing production API counted records and inspected whether a daily prompt override exists. It did not return lesson text, account data, credentials, or raw prompt contents. Transaction was rolled back. The release visibility cutoff from `visible_before()` was 2026-11-10.

| Inventory | Dates | State | Existing composition |
| --- | --- | --- | --- |
| Future stored courses | 2026-11-11 through 2026-11-13 | hidden, three courses | each ten phrases / twenty words |
| Future draft revisions | 2026-11-11 through 2026-11-17 | pending, seven revisions | each ten phrases / twenty words |

There was no nonempty `prompt.daily_content` database override at observation time. Recheck at rollout; this is not a permanent invariant.

## Source Findings

- `backend/app/utils/content_gen.py:34,44,140-144`: current default prompt and generation validation enforce ten phrases and twenty words.
- `backend/app/utils/content_gen.py:177-200`: `build_prompt` chooses the persisted override before the default. Existing template placeholders do not include phrase/word counts.
- `backend/app/utils/autofill.py:55-70`: existing course dates OR pending/approved/released revision dates count as stock, so a new generator default alone does not replace this seven-day inventory.
- `backend/app/utils/autofill.py:100-156`: autofill stages revisions for review rather than publishing all generated payloads directly.
- `backend/app/utils/content_store.py:upsert_day_content`: updating an existing course deletes and reinserts ALL its Phrase/Word rows. Do not reuse this broad operation as an unexamined inventory-trimming shortcut; linked IDs and learner data need protection.
- `backend/app/utils/publication.py:31-33`: Shanghai 09:00 determines public visibility. Future/hidden is not by itself proof that there are no learner references.

## Historical Proposal — Superseded by User Scope Decision

On 2026-11-10 the user explicitly chose to leave ALL existing seven-day inventory untouched and apply ten-plus-ten only to replenishment newly generated from the next day. No stock migration is part of the approved scope. The following initial proposal is retained as history, not an instruction:

New generation should use one authoritative ten-phrase/ten-word contract. For current unpublished stock, prefer a reviewed, backed-up, deterministic reduction of each payload to ten selected words rather than paying to regenerate seven whole courses. Preserve all ten phrases, topic metadata, existing public lessons and history. Never silently delete linked course rows or bypass revision review. Any stored-course changes require a separate reference check, scoped ID-preserving plan, and operator approval. A read-only dry run must distinguish draft payload edits from live relational course mutations.

The resolved policy is no stock migration. This document is evidence, not authorization to trim, publish, reject, delete, or regenerate records.
