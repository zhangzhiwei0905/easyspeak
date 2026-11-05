# Daily Artwork Design

The parent task's `design.md` owns the shared implementation. Key contracts:

- Opt-in ElevenLabs Flows API, a documented low-cost model and bounded polling.
- Persist committed lesson text before starting a deduplicated image job.
- Download signed output to a persistent volume; filenames are content hashes.
- Match the current theme before associating a late result.
- Optional image URLs flow through daily/detail/list responses into `ThemeCover`.
- Generated category covers are represented by a manifest; keep it empty until
  actual assets exist and have been inspected.

The current project key returns 402 `paid_plan_required`. Actual generation,
credit comparison and visual QA await access. No upgrade or alternative
provider is authorized.
