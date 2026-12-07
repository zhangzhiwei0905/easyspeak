# Reviewed Content Publication

## 1. Scope / Trigger

Applies to AI generation, imports, regeneration/apply, public lesson reads,
quiz pools, course favorites, and release-time or administrative timestamp work.

## 2. Signatures

- Tables: `generation_jobs(id, revision_id INDEX NULLABLE, started_at, snapshot_json)` and
  `content_revisions(id, target_date, payload_json, base_hash, status,
  scheduled_date UNIQUE NULLABLE, created_at, reviewed_at, released_at,
  rejection_reason, content_id, image_path NULLABLE)`.
- `stage_content(db, ContentImport, base_hash=None) -> ContentRevision`.
- `review_revision(db, revision_id, action, reason="") -> dict`.
- `release_due_content(db, now=None)`.
- `revision_outputs(db, revisions, include_payload=False)` batch-loads job and
  original-storage metadata for an entire review page without per-row queries.
- `GET /admin/content/revisions?page=1&limit=20&status=active`; `active` means
  `pending|approved`, while the four exact lifecycle filters remain available.
- `GET /admin/content/library?page=1&size=10&q=&category=&state=public|hidden`.
- `GET /admin/content/categories` exposes canonical major-theme keys/labels.
- `GET /admin/generate/issues?page=1&size=20`.
- `POST /admin/generate/job/{job_id}/retry`.
- `GET /admin/content/revisions/{id}` includes validated `content`.
- `POST /admin/content/revisions/{id}/publish`.
- `POST /admin/content/revisions/{id}/reject?reason=...`.
- `POST /admin/content/revisions/{id}/image/retry` starts one failed
  `revision_image` attempt again; successful/running attempts and rejected
  revisions return 409 without a provider call.
- `GET /daily/revision-image/{revision_id}/{filename}` serves the current
  draft-owned image only when the unguessable filename matches `image_path`.
- `public_filters()`, `public_item(model)`, `public_progress()`.
- `GET /daily/today` adds `availability` (`available|before_release|unavailable`)
  and UTC-aware `release_at`. `before_release` is today's pre-09:00 state,
  not a claim that a draft is approved or ready.

## 3. Contracts

- Generation and publication are separate. Manual generate, preview, apply,
  imports, and autofill create review drafts, never automatically visible rows.
- `pending -> approved -> released`; pending/approved can be rejected with a
  reason. Released revisions cannot be re-rejected. Publishing an already
  approved/released revision is idempotent.
- Approval is not public release. Release occurs at 09:00 Asia/Shanghai on
  `target_date`; late approval is immediately eligible. Pending content stays
  unavailable after its date passes.
- Quiz distractor AI and cache output are validated against a `forbidden_pool`
  of NOT-yet-public course item texts (word/phrase and meaning): generated
  strings, cached entries and fallback picks must never match unreleased
  content. Creative distractors that match no unpublished item are allowed —
  a whitelist of public items would filter out nearly every AI output (the
  prompt asks for near-misses, not copies) and starve the cache. Preserve the
  full fallback pool before similarity ranking; the AI prompt may use a
  bounded sample.
- Distractors are prewarmed at publish time for first lessons (draft items
  equal the live items): a background `distractor` generation job enumerates
  every choice question of the lesson (bypassing the public-visibility gate,
  since future lessons are not yet visible) and fills `distractor_cache`;
  already-cached keys are skipped so retries only pay for the missing ones.
  Replacement drafts defer prewarm to release time (new item IDs exist only
  after 09:00 applies them); `release_due_content` backfills any incomplete
  coverage, and a manual admin endpoint plus the review tab button cover
  backfill/retry. No provider key configured → no prewarm job at all.
- Quiz metadata resolution must select Phrase or Word from `question_type`
  before querying; their numeric IDs overlap. A word submission must never
  read a phrase with the same ID, even if both are published.
- Public router dependencies release eligible revisions before handling the
  request. Visibility does not wait for the six-hour autofill loop.
- The one-time `publication.legacy_migrated.v1` setting marks adoption. Already
  public content stays published; future legacy content becomes hidden and is
  staged for review. Do not claim a migration-created draft timestamp is the
  original historical generation time.
- All new public content reads require publication and release date: daily
  detail/list/date/search/calendar/themes, learning and distractor pools,
  quiz categories/themes/generation/submission, review and course favorites.
  Exception: the daily cover-image byte endpoint serves any lesson whose
  `image_path` matches the (unguessable sha256) filename — lesson text stays
  gated; admin previews need headerless `<img>` URLs.
  Dictionary-only entries remain independent of course publication.
- Pending replacements preserve the current public lesson. Compare the stored
  base hash before review/release. Match existing items by normalized text,
  preserve IDs, and reject removals with learning/favorite/quiz/review references.
- `scheduled_date` prevents two active approved revisions for one date.
  PostgreSQL row locks and the unique constraint are required for concurrency;
  SQLite tests are not evidence of PostgreSQL concurrency behavior.
- Generation snapshots survive memory eviction/restart. Startup marks unfinished
  jobs interrupted/failed. Autofill counts pending/approved drafts as stock and
  never deletes review history just because a date exceeds its generation window.
- New autofill, preview and regenerate drafts start a `revision_image` job after
  the content draft/job commits. Use `start_revision_image_job_safely()` at
  automatic call sites: scheduler/configuration failures must never change a
  completed content job to failed or discard its draft. Do not put this paid
  trigger in generic `stage_content()`; imports, manual assembly and historical
  migration must not unexpectedly generate images.
- Review output selects the latest content job and latest `revision_image` job
  independently. Keep `generation_*` for text and `cover_*` for artwork;
  selecting one latest job of any kind overwrites one side's metadata. Historical
  revisions without an image job return `cover_status=not_generated`, null cover
  timestamps and no backfill/provider call.
- Coalesce only a running revision-image registry entry. A terminal entry can
  be replaced immediately, and worker cleanup must remove the registry entry
  only when it still belongs to that worker; otherwise an old worker's `finally`
  can delete a newer retry and a retry can falsely return the old failed job.
- Draft artwork belongs to `ContentRevision.image_path` until publication.
  `apply_revision()` transfers it to the same-theme `DailyContent`; without a
  draft image, same-theme replacements retain the live image and theme changes
  clear it. A result arriving after release only fills a matching live lesson
  whose image is still null, never a newer theme or manual cover.
- AI daily generation uses the single `DAILY_PHRASE_COUNT = 10` and
  `DAILY_WORD_COUNT = 10` contract in `content_gen`; default and persisted prompt
  templates receive the same counts through `{phrase_count}` / `{word_count}`.
  `validate_day` rejects any other count and retries the model. This is a
  generation-time rule only: existing ten-phrase/twenty-word courses and
  revisions remain stock, publishable, and readable without a migration,
  trimming, regeneration, or read-time count check.
- The standalone generation-history UI was removed in v0.3.1; job polling and
  durable records remain. Review responses expose `generation_time_source`
  (`generation_job|legacy_content|unknown`), `generation_started_at`,
  `generation_finished_at`, `generation_duration_ms`, `generation_model`,
  `generation_kind`, `generation_status`, `original_stored_at`, and `theme_zh`.
  Linked snapshots supply actual generation times. Legacy revisions with a
  content ID use DailyContent.created_at only as original storage time; their
  generation timestamps stay null. Never relabel revision migration/creation
  time as historical generation time.
- Startup `_ensure_generation_revision_column` idempotently adds the nullable
  indexed association to old databases. `backfill_revision_links` derives only
  associations explicitly present in old snapshots; no job/time fabrication.
- Review pages sort by target date ascending, then draft creation and ID
  ascending, matching their 09:00 Shanghai release deadlines. The frontend
  defaults to `active` (pending + approved), so first lessons remain visible
  between approval and their release time; the API retains exact status filters.
- Each `(target_date, difficulty)` retains at most one canonical `active`
  (`pending|approved`) revision in daily review: `GET /admin/content/revisions?status=active`
  consolidates pre-existing duplicate active drafts to the newest activity
  winner (inheriting cover `image_path` and releasing `scheduled_date` on
  superseded siblings); manual regeneration/preview/apply retire older active
  siblings; and day-level AI audit runs concurrently per tier (`asyncio.gather`
  with compact output and preloaded history), updating unreleased `approved`
  revisions in-place (`pass` retains `approved`, `revised|flag` reopens the
  same revision to `pending` so repeated retries never duplicate same-tier cards).
- Library/editor expose `publication_state` with precedence:
  published-and-released -> approved -> latest pending -> latest rejected ->
  legacy scheduled->pending -> hidden. An active approved replacement outranks a
  newer rejected draft; an already public lesson remains published while a newer
  replacement is pending. Include `release_at`, `reviewed_at`, and
  `approval_revision_id`. `publication_state` filtering must execute in SQL
  before count/pagination so totals, pages and UI rows agree. Keep old
  `state=public|hidden` semantics for compatibility.
- Stored-content search/filter/count/pagination belong to the backend. Search
  matches date, Chinese/English theme and associated phrase/word text/meaning.
  Escape literal `%`, `_`, and backslashes; do not filter a fetched page locally.
  Public/hidden follows the public release predicate, not raw status alone.
  Clamp stale requested pages to the final nonempty page (or page one).
- Exception projection reads durable snapshots newest first and keeps only the
  latest content attempt per lesson date. Failed/running attempts are visible;
  a later done attempt resolves old failures. Exclude image jobs and normal
  successful history. Paginate after projection and redact known provider/admin/
  signing secrets in errors. Job snapshots record the model before generation.
- Retry requires an authenticated failed content task. Reuse an active content
  job for that date in the single-worker registry and record `retry_of` on a new
  attempt. Retry never approves content or changes live rows. This is
  single-worker coalescing, not multi-worker exactly-once execution.
- Store UTC instants. `utc_iso` adds explicit UTC offsets to known naive-UTC
  fields. Admin/autofill business dates use `shanghai_today`, not host-local date.
- Superseded by the unified-memory activity contract (2026-11-11): with an
  active memory policy, Learn, Quiz and Review schedule through the same core
  service. Quiz retains per-question QuizRecord scoring but never writes the
  legacy UserProgress schedule. Disabled policy retains legacy quiz-only writes.
  Quiz wrong membership (all policy modes) is the latest QuizRecord per public
  `(item_type, question_id)`, ordered by answered_at/id, across question types.
  Learn/Review pending flags never enter it; a latest correct resolves the wrong
  without creating formal learning membership. Historical records remain intact.
- Publication replacement/removal guards include typed MemoryState,
  MemoryAssessment and MemoryEvent references, including issued-but-unanswered
  assessments. Never merge word/phrase identities on numeric ID or text.
- Phonetic fallback preserves similarity ordering through validation and selects
  the strongest matches; shuffle answer-option positions, not the ranked pool.
  Its regression test must remain deterministic under adversarial shuffling.
- `/favorites/ids` adds `word_forms`, the normalized union of course and
  dictionary word favorites. Add/remove from either path must agree on spelling.
  Phrase IDs remain independent; numeric dictionary/course IDs must not collide.
- Deployment must include the new backend and admin UI. Old backends have
  unguarded detail/quiz paths: setting legacy rows hidden is NOT sufficient for
  a safe rollback. Retain the gate in a compatibility rollback build or restore
  the backed-up pre-migration database and explicitly account for newer writes.
  `deploy/release_learning.py` implements the verified compatibility rollback:
  publication read guards, disabled old admin writes/autofill, retained database
  and compatible old/new asset URLs. Its smoke restores the dump into an
  internal-network PostgreSQL clone and checks approval/release concurrency.
- Theme lists use `GROUP BY theme_zh ORDER BY max(date) DESC`. PostgreSQL rejects
  `SELECT DISTINCT theme_zh ORDER BY date` even if SQLite tests accept it.

## 4. Validation & Error Matrix

| Condition | Behavior |
| --- | --- |
| Missing/invalid admin key | 422/403, no review mutation |
| Missing revision | 404 |
| Stale base or unsafe referenced-item deletion | 409, preserve live content |
| Another approved revision for date | 409 |
| Empty rejection/withdrawal reason | 422 |
| Unpublished/future direct course access | 404 or no results |
| Today before 09:00 | `before_release`, null content, explicit `release_at` |
| Today after 09:00 without approved content | `unavailable`, no false unlock |
| Repeated publication of same revision | Same state/timestamps |
| Stale revision when scheduled release is due | Reject with reason; retain old lesson |
| Generation interrupted by restart | Durable failed record, never endless running |
| Retry missing task / nonfailed or image task | 404 / 409; do not call a provider |
| Latest attempt succeeds | Old failure omitted from active exception projection |
| Automatic cover scheduling fails | Content job stays done and draft remains reviewable |
| Cover retry running/succeeded | 409; no duplicate paid request |
| Cover retry for rejected revision | 409 before scheduling/provider; UI hides retry |
| Cover generation disabled | `not_generated`; content review remains usable |
| Late cover finds changed theme/manual reference | Discard association; preserve current state |

## 5. Good / Base / Bad Cases

- Good: approve tomorrow's revision today; public reads remain hidden until 09:00.
- Base: generate a replacement; the old public lesson remains usable during review.
- Bad: generic `status=published` metadata patch bypasses review.
- Bad: rewriting UTC timestamps by adding eight hours in storage.
- Bad: an unguarded automatic cover-start exception marks an already committed
  content job failed.
- Bad: an incorrect quiz answer bypasses the shared memory service or uses an
  accuracy multiplier. A known failure under active policy resets tomorrow on
  the Shanghai calendar; disabled-policy Quiz does not change a schedule.

## 6. Tests Required

Run `backend/.venv/bin/python -m unittest discover -s backend/tests -t backend`.
`test_publication_quality.py` covers approval/auth, exact release boundary,
unreviewed content, idempotence, rejection/withdrawal, duplicate date approval,
staleness, ID/reference preservation, legacy migration, public entry-point leaks,
durable jobs/restart, all nine pronunciation targets, review isolation, favorite
identity, and Shanghai midnight.
It also checks deadline order across pages, library search/category/visibility
combinations and literal wildcard escaping, exception resolution/redaction, and
authenticated/deduplicated retries with provider dispatch mocked.
Revision-cover tests must prove independent text/image metadata, all three
automatic entry points, fail-open scheduler errors, retry gating/deduplication,
terminal-to-cleanup handoff, rejected no-provider behavior, historical
no-backfill behavior, publication transfer and late-result races.

Before deployment also exercise a PostgreSQL copy and take a database backup.
Do not run table-dropping test fixtures against a shared database.

## 7. Wrong vs Correct

```python
# Wrong: generation immediately overwrites the public lesson.
upsert_day_content(db, generated)

# Correct: persist a pending revision; review and release are separate actions.
revision = stage_content(db, generated)
```

```python
# Wrong: a cover scheduler exception enters the content job's failure handler.
record_done(content_job, result, "待审核", db=db)
start_revision_image_job(revision.id)

# Correct: paid artwork is optional and isolated from completed content.
record_done(content_job, result, "待审核", db=db)
start_revision_image_job_safely(revision.id)
```
