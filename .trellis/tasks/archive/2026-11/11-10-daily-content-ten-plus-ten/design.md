# Ten Plus Ten Generation Design

## Goal

New daily content generated after this change contains exactly ten phrases and ten words. Existing unpublished inventory, published lessons, IDs, learning history, favorites, reviews, and administrator edits remain untouched.

## Current Boundary

- `backend/app/utils/content_gen.py` owns the default prompt, count validation, and generation retry loop.
- The default prompt currently requests ten phrases and twenty words.
- `validate_day` currently accepts exactly ten phrases and twenty words.
- Admin manual generation, preview, regeneration, and autofill all call `generate_day_content`, so one generation-time contract applies to all new AI output.
- `backend/app/utils/publication.py` stores reviewed payloads without applying the generation count validator during public reads. Existing twenty-word lessons therefore remain readable.
- `backend/app/utils/autofill.py` treats existing future courses and pending revisions as stock. Existing seven-day stock will continue to block replenishment until later dates enter the runway.

## Design Decisions

### 1. One authoritative generation contract

Add module constants:

```python
DAILY_PHRASE_COUNT = 10
DAILY_WORD_COUNT = 10
```

Use them in both the default prompt and `validate_day`. Do not scatter literal `10` and `20` counts through generation code.

### 2. Prompt placeholders

Extend `build_prompt` with `{phrase_count}` and `{word_count}` replacements. The default prompt uses those placeholders so the displayed default and the enforced counts cannot drift.

Persisted custom prompts receive the same replacements. Validation remains authoritative if a stale custom prompt requests the old count. A stale prompt must fail and enter the existing bounded retry path rather than silently accepting twenty words.

No live prompt override was present during the 2026-11-10 inventory check. This design does not write, reset, or migrate prompt settings.

### 3. No historical data migration

The count check stays generation-only. Do not call `validate_day` from public serialization or publish gates. Do not use `content_store.upsert_day_content` to trim existing rows. Do not edit revisions or hidden future courses.

### 4. Time boundary

The requirement applies to content newly generated from 2026-11-11 in Shanghai time. Implementation does not need a hard-coded date branch: deployment activates the new generator, while existing stock remains unchanged and delays the first actual replenishment until new runway dates become missing.

The rollout note must state that existing inventory may still publish with twenty words. The first newly generated replenishment is expected only after the existing stock no longer covers a runway date.

## Failure Behavior

- Model returns twenty words: reject with `words must be 10` and retry.
- Model returns nine or eleven words: reject and retry.
- Model returns ten phrases and ten words: continue through existing duplicate and shape validation.
- Persisted prompt requests twenty words: generation fails closed after bounded retries; it does not accept an incompatible payload.
- Manual administrator merges may still create partial drafts because that is an editorial operation, not AI generation.

## Compatibility and Rollback

- No database schema change.
- No public API change.
- No frontend change required for correctness.
- Rollback is a code rollback of generation constants and prompt text. Existing stock does not need migration in either direction.
- Do not bulk regenerate or alter the seven-day inventory as part of rollback.

## Verification

- Unit tests cover the exact ten-plus-ten contract and malformed counts.
- Generation and preview tests verify the returned payload and persisted pending revision.
- Autofill tests verify existing future courses and revisions continue to count as stock.
- Publication tests verify existing twenty-word lessons remain readable without a new read-time constraint.
- A focused backend run precedes the full backend suite and `git diff --check`.
