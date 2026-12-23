# Category Translation Speaking Practice

## 1. Scope / Trigger

Applies to `/api/v1/speaking/*`, `/api/v1/admin/speaking/*`,
`speaking_*` tables, ElevenLabs STT/TTS, text-LLM evaluation, reviewed
category question banks and speaking summaries. This flow evaluates only the
submitted transcript. It is not pronunciation, accent, pace or acoustic
fluency scoring.

## 2. Signatures

Learner API:

- `GET /api/v1/speaking/categories`
- `GET /api/v1/speaking/scenes` for old-client compatibility only
- `POST /api/v1/speaking/sessions` with exactly one of
  `{category_key: str}` or `{scene_id: int}`
- `GET /api/v1/speaking/sessions/{session_id}`
- `POST /api/v1/speaking/sessions/{session_id}/attempts` as multipart:
  `prompt_id`, `client_attempt_id`, and either voice (`duration_ms`, `audio`) or text (`text`)
- `POST /api/v1/speaking/sessions/{session_id}/advance`
- `POST /api/v1/speaking/sessions/{session_id}/summary/retry`
- `POST /api/v1/speaking/attempts/{attempt_id}/playback` with
  `{variant: corrected|natural|alternative, alternative_index?: 0|1}`

Admin API, authenticated by `X-API-Key`:

- `GET /api/v1/admin/speaking/categories`
- `GET /api/v1/admin/speaking/questions?category=&status=&q=&page=&size=`
- `PUT /api/v1/admin/speaking/questions/{id}`
- `POST /api/v1/admin/speaking/questions/{id}/publish|reject|disable`
- `POST /api/v1/admin/speaking/questions/batch-review`
- `POST /api/v1/admin/speaking/categories/{key}/generate`
- `GET /api/v1/admin/speaking/generate/jobs/{job_id}`
- `POST /api/v1/admin/speaking/generate/jobs/{job_id}/retry`

Canonical category keys:

```text
life, travel, work, social, shopping,
health, education, communication, emergency, entertainment
```

The category names live only in `app.categories`. `SpeakingPrompt` owns the
review lifecycle, difficulty, register, tags, version and normalized Chinese
key. `SpeakingGenerationJob` owns durable asynchronous AI generation state.

## 3. Contracts

- All ten canonical categories are visible to learners. A category is
  `available` only when speaking providers are configured and it has at least
  `REQUIRED_QUESTIONS = 20` published prompts. Fewer than 20 is
  `category_preparing`; provider failure is `speaking_unavailable`.
- A round always contains exactly `ROUND_SIZE = 10` unique prompts. Selection
  order is never-practiced, latest-session score below 75, then least-recently
  practiced. Within each tier, diversify subscene tags and current difficulty
  counts instead of taking IDs in order.
- Session creation freezes the full category and prompt snapshot in
  `scene_snapshot_json`. Later edits, rejection, disabling or category version
  changes never mutate an in-progress session.
- AI generation requests exactly 20 candidates. Candidates are inserted as
  `pending` in one transaction and can never be sampled until an administrator
  explicitly publishes them. A generated payload must pass strict Pydantic
  validation, contain unique normalized Chinese, and avoid normalized
  duplicates already in the category. One JSON repair is allowed.
- A category has at most one running generation job, while different
  categories may run generation jobs concurrently. Jobs are persisted before
  their worker starts. Startup marks orphaned `running` jobs failed; retry
  creates a new job linked with `retry_of`.
- Editing a published or rejected prompt returns it to `pending`, clears review
  metadata, increments its version and, for a published edit, increments the
  category version. Publishing records review and publication timestamps.
  Rejection requires a nonblank reason.
- Batch review accepts 1-50 unique pending prompt IDs and either publishes or
  rejects all of them atomically. Missing or nonpending IDs fail the whole
  request with no partial update. Rejection uses one shared nonblank reason.
  Batch publishing increments each affected category version once, regardless
  of how many prompts from that category are selected.
- STT and playback are ElevenLabs-only. The server never falls back to Fish,
  Qwen, Youdao, Baidu or browser recognition. STT allowlist is
  `scribe_v2 | scribe_v3`; TTS allowlist is
  `eleven_multilingual_v2 | eleven_turbo_v2_5 | eleven_flash_v2_5 | eleven_v4 | eleven_v4_turbo`.
- Text-mode attempts skip ElevenLabs STT, require only the evaluator provider to be ready, validate input with the shared `validate_english_transcript` check (empty/punctuation-only, non-English, >2000 chars -> `422`), persist `stt_provider="text"`, `stt_model="text_input"`, `stt_language="en"`, `audio_duration_seconds=0.0`, and return `input_mode="text"`.
- A new attempt first reserves `(session_id, client_attempt_id)` as
  `evaluating`, commits it, rolls back before awaiting network calls, then calls STT (voice only) and the text LLM. Audio is
  request-local and never persisted. Duplicate completed attempts return the
  saved result without another provider call.
- Transcript evaluation returns five dimensions, sum-computed total, corrected
  and natural expressions, up to two alternatives, up to three diagnoses and a
  contrast block for modal, tense, collocation and register issues.
- Reference answers are guidance, not a unique answer key. The evaluator must
  accept semantically correct, natural alternatives and explicitly separate
  acceptable content from optional improvements.
- Speaking attempts do not create or modify `MemoryState`,
  `MemoryAssessment`, course `UserProgress` or review schedules.
- Old `hotel-check-in` category and prompts are retired from new seeding and
  marked `legacy`. Existing sessions must remain readable, completable and
  summarizable from their frozen snapshots.
- All learner and admin speaking responses use `Cache-Control: no-store`.

## 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Unknown category or old `scene_id` | `404 category_not_found` |
| Published prompts below 20 | `409 category_preparing` with counts |
| STT/TTS/evaluator configuration missing | `503 speaking_unavailable`; no provider traffic |
| Eligible prompts below 10 after a gate mismatch | `409 insufficient_questions`; no short session |
| Cross-user session or attempt | Uniform `404`; no transcript or provider detail |
| Empty/non-English transcript or text over 2,000 chars | `422`; evaluator not called |
| Audio below 100 ms or 64 bytes | `422 audio_too_short` |
| Audio over 2 MB or 30 seconds | `413`; progress unchanged |
| Duplicate completed client attempt | Return stored attempt once; no provider calls |
| Recent duplicate evaluating attempt | `409 attempt_in_progress`; provider count stays one |
| Invalid model JSON after one repair | `502 evaluator_failed`; failed reservation is retryable |
| Invalid generated array length/schema/duplicate | Job fails; insert no partial candidates |
| Generate while the category job is running | Return the existing running job |
| Retry a nonfailed job | `409 job_not_retryable`; no provider traffic |
| Edit a legacy or disabled prompt | `409 question_not_editable` |
| Publish a nonpending prompt | `409 invalid_question_status` |
| Batch contains a missing prompt | `404 question_not_found`; update no rows |
| Batch contains a nonpending prompt | `409 invalid_question_status`; update no rows |
| Batch has more than 50 IDs | `422`; update no rows |
| Batch rejection has no shared reason | `422`; update no rows |
| Empty rejection reason | `422` |
| Duplicate normalized Chinese in category | `409 duplicate_question` |
| Summary model failure | Keep deterministic scores and recap; mark narrative failed |

## 5. Good / Base / Bad Cases

- Good: a category has 19 prompts and returns `preparing`; publishing the 20th
  immediately makes it available without affecting other categories.
- Good: an administrator generates 20 pending prompts, edits several, then
  selects the reviewed prompts and publishes them in one atomic batch;
  learners see only published prompts.
- Base: a learner re-records the current sentence; a new attempt is added but
  `current_sequence` changes only after explicit advance.
- Bad: select fewer than ten prompts, generate questions directly as
  `published`, sample from a live query during an existing session, or write
  speaking attempts into unified memory.
- Bad: reject a correct user translation only because it differs from a
  reference answer, or derive acoustic claims from transcript text.

## 6. Tests Required

- `backend/tests/test_speaking.py` covers canonical seeding, 20-question gate,
  frozen snapshots, new/low/stale selection, legacy continuation, owner
  scoping, attempt idempotency, best-score summary, ElevenLabs-only paths,
  transcript-only rejection, `would/could` contrast and no memory/progress
  writes.
- `backend/tests/test_admin_speaking.py` covers category counts, SQL filters,
  exact 20-candidate pending insertion, duplicate rejection, edit-to-pending, publish,
  rejection reason, atomic batch publish/reject, category version bumps,
  disable, job persistence, interrupted recovery and retry without partial rows.
- Frontend tests must cover ten categories, preparing states, synchronized
  progress counts, generation polling/retry, per-question review, batch
  selection/review and six-width layout.
- Run:

```bash
backend/.venv/bin/python -B -m unittest discover -s backend/tests -t backend -v
cd web
npm run lint
EASYSPEAK_SPEAKING=1 npm run build
EASYSPEAK_SPEAKING=0 npm run build
npx playwright test
```

## 7. Wrong vs Correct

```python
# Wrong: publish generated candidates immediately and sample live rows.
for question in generated:
    db.add(SpeakingPrompt(..., status="published"))
session.prompts = published_questions(db, category.id)

# Correct: persist pending candidates, require an explicit administrator
# batch-review action, and freeze exactly ten selected prompts into the session
# snapshot.
for question in generated:
    db.add(SpeakingPrompt(..., status="pending"))
selected = select_round_questions(db, user.openid, category)
session.scene_snapshot_json = category_snapshot(category, selected)
```

```python
# Wrong: compare the transcript to one reference string and call differences
# grammar errors.
score = 100 if transcript == reference_answers[0] else 60

# Correct: evaluate semantic and pragmatic correctness first, then explain only
# real language issues from the learner's actual transcript.
feedback = await evaluate_transcript(
    chinese_text,
    communicative_intent,
    reference_answers,
    transcript,
)
```
