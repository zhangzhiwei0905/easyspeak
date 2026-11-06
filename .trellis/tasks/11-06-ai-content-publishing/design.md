# AI Review and Publication Design

Status: implemented and deployed through v0.3.2 on 2026-11-06.

## Persistence and States

Separate generation execution state from editorial approval and public state.
Persist generation jobs and revision drafts using the existing SQLAlchemy
database; in-memory progress can remain an optimization, not the audit source.
Draft payloads use validated content schemas and retain model/target-date
provenance. Record started/finished/reviewed/published times as UTC instants.
Never reconstruct unavailable historical start times from a lesson date.

Proposed flow: running -> succeeded/failed/interrupted; successful content
revision -> pending -> approved/scheduled or rejected. Approved content becomes
public only when its release boundary is reached. Existing `hidden` remains an
explicit withdrawal, not a synonym for pending. A published replacement is
reviewed as a separate pending revision, preserving the current public lesson
through approval and until the replacement is due for public release.

## Review Actions

Reuse admin authorization. Preview the precise immutable revision to be
published; edits invalidate earlier review state. Publish validates revision,
expected current version, date, and payload in one transaction, then persists
approval and scheduled-release metadata. Apply an eligible revision atomically;
an approved future replacement must not overwrite public rows prematurely.
Repeated publication of the same revision
must be harmless; stale/different revisions conflict rather than overwriting.
Capture rejection reason and actor only to the fidelity current auth provides.

Inspect current delete/reinsert upsert behavior before implementation: it can
change item IDs referenced by learning, quizzes, favorites, and reports.
Avoid deleting referenced live items; reject unsafe replacement or use a
compatible reconciliation strategy with explicit tests. Publication must not
introduce a new data-loss path under the guise of review.

## Visibility

Centralize an approved-and-released query predicate. Reuse it across public
daily APIs, theme metadata, search, course details, learning, quizzes and
distractors, and content-bearing favorites/review endpoints. Tomorrow preview
may expose only approved metadata and its intentionally permitted future date.
Admin reads use a separate authenticated path and are not subject to public
date gating. Generic content status patches must not bypass publish approval.
Use 09:00 Asia/Shanghai on the lesson date as the release boundary. The first
read at/after that boundary must see the approved version without waiting for
the six-hour autofill loop. Missing approval never defaults to public visibility.

## Background Generation

Manual regenerate, preview/apply, batch import, and automatic fill must not
provide an accidental publish bypass. Count pending drafts as filled generation
slots; distinguish publication backlog from generation gap in Admin.
Audit automatic horizon trimming so it cannot remove review/audit history,
published lessons, or pending work without an explicit retention policy.

## Migration and Rollback

Follow existing guarded additive schema setup; keep schema installation
idempotent and test an existing database as well as a fresh one.
User policy is confirmed: grandfather already-public content without pretending
it was manually reviewed; existing future content requires administrator
review, as do all subsequent additions and replacement generations.
Retain old status fields/response compatibility where possible.

Deploy backend enforcement and compatible admin UI together. An old backend
rollback can expose drafts if it only excludes `hidden`; define an explicit
compatibility mapping/rollback guard before activation. Preserve the database
backup and public lesson state; do not drop audit tables on rollback.

## Admin Workspace Follow-Up

Use a compact Content Management workspace with a single inline autofill switch
and three views: review (default pending), stored content library, and generation
exceptions. Remove the fixed 60-day inventory and duplicated autofill card from
AI settings. Keep existing DayEditor, review dialog, auth, typography and tokens.

Review ordering is `(target_date ASC, created_at ASC, id ASC)`, matching the
shared 09:00 Shanghai release time. Keep generation and release times visible.

Add a paginated stored-content endpoint; search/filter/count/page are owned by
the backend rather than filtering a fetched page. Reuse current category labels.
Draft-only content remains in review until it is released into the content
library. Library URL parameters preserve page/query/category/state on editor
round trips. Old inventory/all endpoints remain for API compatibility.

The exceptions endpoint projects only latest unresolved content-generation
attempts by target date from durable snapshots, never restores the normal
generation-history panel. Include failed/running attempts; a later successful
attempt removes the old failure. Paginate after the latest-attempt projection,
and omit payload/base hashes. Retry is an explicit authenticated operation and
deduplicates a running replacement in the existing single-worker job registry.
No automatic provider calls or changes to lesson approval state.
