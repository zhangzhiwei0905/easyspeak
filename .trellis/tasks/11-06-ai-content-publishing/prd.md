# AI 生成时间与管理员审核发布

## Goal

Deliver parent R9: inspectable generation history and administrator-controlled
publication, with unpublished generated material unavailable to users.

## Evidence

- `backend/app/utils/gen_jobs.py:1` documents memory-only jobs and restart loss;
  `:58` stores started/finished timestamps but keeps only 30 jobs.
- `web/src/pages/Admin.tsx:1053` lists generation records but shows the target
  lesson date and duration rather than actual detailed generation timestamps.
- `backend/app/utils/gen_jobs.py:187` and `backend/app/utils/autofill.py:139`
  directly upsert generated content. `backend/app/utils/content_store.py:31`
  defaults it to scheduled without review.
- `backend/app/routers/daily.py:63` excludes hidden rather than requiring
  publication. Detail at `:275`, calendar at `:237`, themes at `:262`, and
  tomorrow metadata at `:140` do not consistently apply that predicate.
- `backend/app/routers/quiz.py:910` queries content without publication gating.
- `backend/app/routers/admin.py:316` applies selected draft content into live
  rows; `:490` accepts a generic status update. Both need explicit review rules.
- `backend/app/main.py:67` uses create_all plus guarded additive schema upgrades,
  not an existing Alembic migration tree.

## Requirements

- R9a: Persist generation records with start/completion timestamps, elapsed
  duration, target lesson date, kind, model, outcome, and linked draft/content.
  Display actual Shanghai timestamps to seconds, separately from lesson date.
  Follow-up authorized on 2026-11-06: remove standalone generation-record panels
  from content management and AI settings. Display generation start/completion,
  duration and model on the review list/detail instead. Retain backend job
  persistence/polling. For legacy migrated content without a durable job, label
  the original DailyContent.created_at as original storage time, never fabricate
  a generation timestamp from migration-created ContentRevision.created_at.
- R9b: New manual/automatic AI generations remain pending review until an
  authenticated administrator explicitly publishes them.
- R9c: Administrators can inspect generated content, publish an approved version,
  reject it with a reason, and see the resulting publication/review timestamp.
- R9d: A replacement generation must not overwrite an existing published
  lesson before approval. Failed/rejected generations preserve the live lesson.
- R9e: Enforce visibility on every user read: Today, date/detail, lists, search,
  calendar/themes, tomorrow metadata, learning, quiz, review, and favorites
  entry points that can expose course content. Client-side hiding is insufficient.
- R9f: Administrator publication before the target date schedules release at
  09:00 Asia/Shanghai on that date; approval must not expose content early.
  Unapproved content stays unavailable when its date arrives. Administrative
  preview remains accessible with administrator authorization.
- R9g: User-confirmed compatibility policy (2026-11-06): keep already-public
  lessons and their current versions visible; require review for existing future
  lessons, subsequent additions, and replacement generations. Pending
  replacements do not hide public predecessors. Never invent historical
  generation timestamps or claim grandfathered content was manually reviewed.

## Acceptance Criteria

- [x] Generation success/failure and timestamps survive service restart;
  interrupted running records recover truthfully rather than running forever.
- [x] All generation entry points create pending content, never auto-publish.
- [x] Non-admin publication/rejection requests fail without mutation.
- [x] Pending/rejected/hidden content and metadata are absent from every public
  content path, including direct IDs and quiz distractor pools.
- [x] Publication is atomic, idempotent for the same revision, and rejects stale
  review actions; regenerating an already-published day preserves the live data.
- [x] Admin can inspect, approve/publish, reject, and observe exact time/status.
- [x] Autofill does not repeatedly regenerate a day that has a pending draft,
  and cannot silently delete pending/published data through its horizon trim.
- [x] Existing content compatibility and rollback are tested on an isolated DB.

- [x] An approved future lesson stays unavailable before its 09:00 Shanghai
  release, becomes available at that boundary, and an unapproved lesson remains
  unavailable on both sides of the boundary.
- [x] Approval of a future replacement leaves the current public version visible
  until the replacement's release boundary.

## Scope

No production publication/backfill during planning. Reuse current admin
authentication; do not invent a named reviewer identity when only a shared
administrator API credential is available. No paid generation in tests.

## Content Management Follow-Up

Requested on 2026-11-06:

- R12: Default review to pending, ordered by scheduled release ascending, with
  deterministic ties and pagination. Earliest upcoming content is reviewed first.
- R13: Remove visible runway-gap counts, missing-date placeholders and ordinary
  manual-fill controls. Show one accessible automatic-generation switch and
  actual running/error state, while preserving backend scheduling.
- R14: Generation failures remain discoverable in a dedicated exceptions view,
  including target lesson date, started/finished time, model and sanitized error.
  Explicit administrator retry creates a new durable job; pending/live content
  remains unchanged. Resolved old failures must not crowd the active list.
- R15: Replace the vertically appended content inventory with distinct Review,
  Content Library and Generation Exceptions views. The stored lesson library
  supports server pagination, search (date/theme/phrase/word), category and
  public/hidden filters; use existing category keys as the major themes.
- AC12: Cross-page review order follows release date, not draft creation date.
- AC13: No gaps or missing-date rows render; switch changes survive reload and
  errors are visible without falsely changing its state.
- AC14: Failure detail/retry/retry failure/success/reload and duplicate retry are
  tested without paid provider calls; retry does not publish or delete content.
- AC15: Search/filter/page combinations and returning from the editor preserve
  library filters; desktop/mobile views remain bounded and usable.
- R16 (2026-11-06): Use a unified approval/publication state in the library,
  editor and review labels: unapproved, approved awaiting release, published;
  preserve explicit rejected/hidden distinctions. Approved future lessons must
  show their Shanghai scheduled release, not an ambiguous "not public".
  Filter on that state server-side while keeping old public/hidden API fields.
- AC16: An approved November 7 lesson is shown as approved/unreleased before
  09:00 Shanghai, remains private, and becomes published at the boundary.
  Pending/rejected content is never mistaken for approved; a published course
  with a pending replacement remains published. Filters/counts/page agree.
