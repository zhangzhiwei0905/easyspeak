# Mobile Learning Quality

## Goal

Improve EasySpeak search, free-form spoken English practice, daily theme
artwork, platform-neutral copy, and touch-first dictionary lookup.

## Background

- The user reports that English search works, but typing with an input method
  duplicates earlier input in the vocabulary search.
- The checkout contains extensive pre-existing uncommitted work. Preserve it
  and scope later edits to this request.
- Planning was authorized on 2026-11-05. Implementation is now authorized.

## Requirements

- R1: Inventory and test every application search entry. Reproduce and fix IME
  input duplication without regressing direct English input.
- R2: Verify that spoken user messages appear alongside agent responses.
- R3: Document the ElevenLabs settings and system prompt appropriate for
  open-ended English conversation practice.
- R4 (deferred by user on 2026-11-05; not part of this release): Generate and persist a topic-matched image when daily content is created,
  using the lowest-cost configured ElevenLabs image model. Generate matching
  category fallback images separately; failed generation must not block content.
- R5: Remove browser-specific user-facing copy while preserving accurate
  permission, privacy, and local persistence information.
- R6: Disable dictionary lookup in active learning exercises. Enable single-tap
  word lookup after expanding phrase explanations, including touch interaction.

## Acceptance Criteria

- AC1 / R1: Direct English, IME composition and commit, repeated input,
  deletion, clear, empty results and navigation are covered for each search.
- AC2 / R2: SDK user and agent messages render with correct roles, updates and
  ordering; unsupported real microphone testing is reported explicitly.
- AC3 / R3: An operator-ready system prompt and required transcript/session
  settings are recorded; no credentials or paid call is required for planning.
- AC4 / R4 (deferred; not a completion gate): Each generated day can expose a persisted image URL; generation
  failures leave content usable with a category fallback. Fallback assets exist
  for every supported category and are visually consistent with the app.
- AC5 / R5: Rendered application copy does not describe the product as a browser;
  relevant privacy and recovery messages remain truthful.
- AC6 / R6: Unexpanded phrases and exercises do not trigger dictionary lookup;
  expanded phrase explanations support accessible single-word activation.

## Out of Scope

- Production data changes, paid voice smoke tests, wholesale redesign, and
  changes to unrelated existing work.
- Removing technical browser references from source comments or developer docs.

## Technical Constraints

- The backend owns generation and serving because generated files cannot be
  added to a deployed static frontend bundle at runtime.
- The provider URL, API key, model and image storage directory are configured
  through environment variables. Tests mock the provider and never make paid
  requests.
- Existing daily content remains valid when no image is configured or available.

## Final Scope Decision

The user explicitly deferred artwork and authorized deployment, commit and
archival on November 5, 2026. Complete R1/R2/R3/R5/R6; archive R4 as deferred,
not as successfully generated. Existing image integration remains disabled.
This release publishes the frontend only and preserves the API/database.
