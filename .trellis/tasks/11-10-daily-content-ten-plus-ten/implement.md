# Ten Plus Ten Implementation Plan

## Scope

Implement only the generation-time composition change and its regression coverage. Do not migrate inventory, refresh content, publish revisions, switch providers, deploy, or commit without separate approval.

## Ordered Work

1. Update `backend/app/utils/content_gen.py`.
   - Add phrase and word count constants.
   - Replace the default prompt's ten/twenty wording with count placeholders.
   - Add count placeholders to `fill_prompt` mapping in `build_prompt`.
   - Validate against the constants and keep actionable error messages.

2. Update backend tests.
   - Change `make_day_payload` from twenty words to ten.
   - Update generation and preview expectations from twenty to ten.
   - Add a direct validator test for valid ten-plus-ten and invalid word counts.
   - Add a test proving a stale twenty-word model response is rejected and retried.
   - Add or extend prompt tests for default count placeholders and persisted override replacement.

3. Add inventory compatibility coverage.
   - Prove existing hidden future courses and pending revisions remain stock in `missing_dates`.
   - Prove an existing twenty-word lesson can still be read or serialized under the new generator contract.
   - Do not write a trimming or regeneration migration.

4. Update durable operational guidance.
   - Record that generation now produces ten phrases and ten words.
   - State that existing seven-day inventory is intentionally unchanged.
   - State that it may still publish with twenty words.

## Validation

Run from `backend/` with an isolated SQLite database:

```bash
DATABASE_URL=sqlite:////tmp/easyspeak-ten-plus-ten.db \
  .venv/bin/python -m unittest tests.test_admin_content_ai tests.test_autofill tests.test_publication_quality
```

Then run the full backend suite:

```bash
DATABASE_URL=sqlite:////tmp/easyspeak-ten-plus-ten-full.db \
  .venv/bin/python -m unittest discover -s tests -t .
```

Finally run:

```bash
git diff --check
```

Do not run tests without `EASYSPEAK_SCREENSHOT_DIR` if any browser suite is added. This task expects backend-only coverage.

## Risky Files

- `backend/app/utils/content_gen.py`: shared generation contract for manual, preview, regenerate, and autofill.
- `backend/tests/test_admin_content_ai.py`: shared payload fixtures are imported by autofill tests.
- `backend/app/utils/autofill.py`: read only for inventory behavior; do not change its stock policy.
- `backend/app/utils/publication.py`: read only to preserve historical and unpublished compatibility.

## Review Gates

- No generated payload may contain anything other than ten phrases and ten words.
- No existing inventory row, revision, ID, favorite, review, progress, or publication timestamp may change.
- The seven-day inventory decision must remain visible in tests and rollout notes.
- The parent integration review must confirm no provider, quota, auth, or learning-history behavior changed.

## Rollback Point

Before editing, preserve the current diff state. If the focused tests show incompatible storage or read behavior, revert only this task's generation and test edits. Do not restore unrelated dirty design assets.
