# Covers Cold-Probe Performance (Pooled OSS Client + Parallel Warm) 20261108-200459

Date: November 8, 2026, 20:04:59 Asia/Shanghai (api container activation;
web changelog correction released separately at 20:25:51, see below).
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
- Retrospective completion (20:25:51): the user-visible Settings changelog
  entry for `0.4.1` was missing from the 20:04 backend release. Per the
  correction contract in `.trellis/spec/frontend/web-experience.md`, a
  static-only web release (`release_web.py`, release `20261108-202551`) shipped
  the entry dated `2026-11-08 20:04:59` — the real backend activation time —
  without a version bump or backend restart. First entry to carry the new
  second-precision date format (contract added this release:
  `.trellis/spec/backend/release-versioning.md`).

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
- Web correction release `20261108-202551` verified by
  `deploy/verify_mobile_learning_release.mjs` against the public site: 91
  resource hashes match the manifest, health `0.4.1` equals the changelog top
  entry, invalid voice auth rejected, no page errors at 390px/1440px, and
  Settings visibly renders `v0.4.1` + `2026-11-08 20:04:59` + full summary
  (screenshots and `verification.json` under the local, unversioned
  `.stitch/deployments/20261108-202551/`). Changelog Playwright tests: 3
  passed; lint and production build green.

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
- Web correction release identity: live `releases/web-20261108-202551`
  (previous `releases/web-20261108-193140`, rollback
  `releases/web-rollback-20261108-202551`, state
  `releases/web-deployment-20261108-202551.json`; archive sha256
  `cf8036d1cc319716f7620ed4735a00679662d219ccc7e6cdf30e6af7c349cdf1`; main JS
  `/assets/index-DhlC1Dip.js`; 3 previous resources retained). Backend
  container untouched by the correction (api start time unchanged).
- **Tooling gotcha (ledger damage, no outage)**: the 20:04 full release used
  `./deploy.sh --backend`, whose web sync untars **in place** into the live
  symlink target — it replaced the contents of `releases/web-20261108-193140`
  (the 19:31 learning-celebration release staged by `release_web.py`) with an
  equivalent build of the same source, so the 19:31 release's distinct
  artifacts (e.g. `/assets/index-B0GUIWdy.js`, now 404) were lost while the
  site itself stayed correct and healthy. Static-only releases must use
  `release_web.py`; mixing a full `deploy.sh` run against the versioned
  symlink layout overwrites release history in place.

## Rollback

- Backend: `git revert 0f33dc2` + `./deploy.sh --backend`. Pure latency work — no
  data hazard; reverting only restores the slow serial-probe behavior (and the
  60s TTL / per-call client construction).
- Web correction (only while `20261108-202551` is the current release; no
  backend restart, no DB restore):
  `ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261108-202551/release_web.py rollback --release 20261108-202551 --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-web-20261108-202551 --root /home/zhangzhiwei/apps/easyspeak'`
- Database restore only for unrelated incidents:
  `gunzip -c easyspeak-pre-coversperf-20261108-200148.sql.gz | docker compose exec -T db psql -U easyspeak easyspeak`.

## Follow-ups

- `category_image_bytes` (bulk apply-category-defaults path) still constructs a
  per-call `httpx.Client` for signed-URL GETs; not a reported bottleneck, but a
  candidate for the same pooled client if bulk backfill latency ever matters.
