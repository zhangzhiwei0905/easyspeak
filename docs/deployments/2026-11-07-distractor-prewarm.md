# Publish-Time Distractor Prewarm 20261107-210345

Date: November 6–7, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.
Backend/Settings version: `0.3.7`.
Web release: `20261107-210345` (previous same-day release `20261106-203446` first shipped the button).

## Released

- Publishing a first-run lesson (draft items equal live items) now starts a
  background `distractor` generation job that prewarms `distractor_cache` for
  every choice question of the lesson, bypassing the public-visibility gate
  (future lessons are not public yet). Learners' first quiz run no longer
  waits on AI generation.
- Replacement drafts defer prewarm to release time (new item IDs only exist
  after 09:00 applies them); `release_due_content` backfills incomplete
  coverage, skipping lessons already fully cached. No provider key configured
  → no prewarm job at all.
- Admin: `POST /admin/content/{id}/distractors/prewarm`, retry support for the
  `distractor` kind in 生成异常, and a 「预热干扰项」 button in the day editor's
  干扰项 tab (job polling + toast). Failed prewarm jobs report `已就绪 x/N`.
- Two root-cause fixes to AI distractors discovered while verifying prewarm
  (these had been silently breaking in-quiz AI distractors since 0.3.4):
  1. `generate_hard_distractors` used `max_tokens=220`; the reasoning model
     (`deepseek-v4.1-flash-1017`) spends its budget on reasoning — verified
     live: 220 → `finish_reason=length`, empty content; 1200 → proper JSON.
     All distractor call sites now use 1200 (30s read timeout) and a single
     connection-error retry with 1s backoff; the shared AI semaphore dropped
     10 → 4 (dashscope rejects higher concurrency).
  2. `clean_distractors` whitelisted distractors against `allowed_pool`
     (public course items) while the prompt asks the model NOT to copy the
     candidate pool — nearly every creative AI output was filtered out
     (prewarm passed 11–33/110). Semantics changed to a blacklist
     (`forbidden_pool` = not-yet-public item texts/meanings), preserving the
     future-content-leak protection. Spec updated accordingly.

Live evidence:

- Prewarm progression for content 55 (2026-11-06 餐厅用餐, 110 choice
  questions): 11/110 → 26 → 33 → **107/110** after the fixes; distribution
  10/10/10/10/20/20/20 plus 17/20 phonetic (the 3 stragglers use
  similarity-ranked fallback at play time).
- Sample quality: phrase "shaken, not stirred" → ["on the rocks", "with a
  twist", "straight up"].
- `GET /admin/distractors?content_id=55` → 107 entries.
- Backend 242 tests, web build/lint clean, Playwright suite green including
  the new admin-prewarm spec.

## Safety And Artifacts

- PostgreSQL backup before deploy: `~/backups/easyspeak-pre-037-20261106-203408.sql.gz`
  (109,540 bytes; sha256 `d2802cce4368416cd1ea878787602bb8fc0d8f8145869ed9934e3aa5d1f725d2`).
- Paid AI calls during verification: 3 prewarm runs over content 55 plus one
  direct 2-call probe (~330 flash-tier calls total; the failed early runs'
  successful subset is cached and never regenerated).
- Learner-facing quiz generation/submission paths are unchanged except the
  validation semantics above; cache reads, fallback pools and learning flows
  behave as before.
- Backend deploys used the verified-archive tar procedure (excludes checked
  before upload); production `.env` untouched this round.

## Rollback

- Disable prewarm by leaving publish hooks in place but jobs no-op without a
  provider key; per-lesson prewarm is idempotent (cached keys are skipped).
- The forbidden-pool semantics revert by restoring the `allowed_pool`
  whitelist commit; cached creative entries would then be filtered at read
  time exactly like the old behavior (no stale-data hazard).