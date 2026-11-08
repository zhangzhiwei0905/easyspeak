# Covers Cold-Probe Performance (Pooled OSS Client + Parallel Warm) 20261108-2006

Date: November 8, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.
Backend/Settings version: `0.4.1` (work commit `0f33dc2`; no schema change).

## Released

- `GET /admin/covers` cold-cache latency fix — the "每次展开封面素材要 6-7 秒"
  report. Root cause was threefold, all addressed:
  - `oss.py`: every `oss_stat` HEAD built a fresh `httpx.Client`, paying a full
    DNS+TCP+TLS handshake per call. Now a process-wide pooled client is shared
    by HEAD/PUT/DELETE (`_get_client`; `_reset_client` for test isolation).
  - `image_gen.py`: new `warm_category_cache` probes missing/stale categories
    concurrently (≤8 workers) instead of serializing 10 categories × up to 3
    suffix HEADs; `_cover_categories` (admin.py) warms once, then reads only
    from the in-process cache.
  - Probe TTL 60s → 600s, aligned with the public `category-image`
    `max-age=600` window. The old 60s TTL expired between virtually every admin
    visit, so each tab expansion hit the full cold path. In-app writes
    (upload/regenerate via `store_image(kind="category")`) still invalidate
    immediately; only external OSS-console overwrites can lag up to 10 min.
- Behavior otherwise unchanged: same payload shape, `?v={size}-{mtime}` cache
  busters, `def`-endpoint/threadpool event-loop rule (guard test intact).

Live evidence:

- Pre-deploy baseline (old 0.4.0, 61s apart so both calls cold): `/admin/covers`
  took **8.63s** and **11.46s** — reproducing the report.
- Post-deploy: `GET /api/v1/health` → `{"status":"ok","version":"0.4.1"}`.
- Cold (right after container recreate, empty cache): **0.378s** (~23-30×
  faster than baseline); warm: **7.1ms**; after 61s idle (the old TTL boundary
  that used to force a full re-probe): **7.5ms** — the reported symptom is gone.
- Payload integrity: 10/10 categories `ready` with `?v=` URLs; 18/18 days have
  an `effective_url`.
- api container logs clean (no error/exception/traceback lines, 5-min window).

## Safety And Artifacts

- PostgreSQL backup before deploy:
  `~/backups/easyspeak-pre-coversperf-20261108-200148.sql.gz` (134,456 bytes;
  sha256 `123974f5cd1397eb596ae1eb9eab02769c3c9ba156262c83ca1af9b908042d5a`;
  `gunzip -t` verified).
- Deployed via `./deploy.sh --backend` (tar excludes `.venv`/`.env`/caches;
  production `.env` untouched; compose recreated only `easyspeak-api-1`,
  `easyspeak-db-1` stayed healthy).
- Backend 268 tests green pre-deploy (incl. new shared-client reuse and
  warm-cache dedup/invalidation tests). No DB migration, no paid provider
  calls, no lesson/publication state changes.
- Spec updated in the work commit: `.trellis/spec/backend/theme-images.md`
  (600s TTL contract, warm-before-loop rule, pooled-client rationale).

## Rollback

- Code: `git revert 0f33dc2` + `./deploy.sh --backend`. Pure latency work — no
  data hazard; reverting only restores the slow serial-probe behavior (and the
  60s TTL / per-call client construction).
- Database restore only for unrelated incidents:
  `gunzip -c easyspeak-pre-coversperf-20261108-200148.sql.gz | docker compose exec -T db psql -U easyspeak easyspeak`.

## Follow-ups

- `category_image_bytes` (bulk apply-category-defaults path) still constructs a
  per-call `httpx.Client` for signed-URL GETs; not a reported bottleneck, but a
  candidate for the same pooled client if bulk backfill latency ever matters.
