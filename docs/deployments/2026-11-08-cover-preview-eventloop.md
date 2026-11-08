# Cover Preview Fix And Event-Loop Unblocking 20261108-1216

Date: November 8, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.
Backend/Settings version: `0.3.7` (work commit `ab23e6f`; no schema/config change).

## Released

- `GET /daily/image/{id}/{filename}` no longer applies the publication filter:
  covers generated for future/hidden lessons are previewable immediately in the
  admin covers tab and day editor (filenames are unguessable sha256 hashes that
  must match `image_path`; lesson TEXT stays gated by listing/detail filters).
  Previously every such preview 404'd — the "生成封面图后无法预览" report.
- Admin category-cover URLs now carry `?v={size}-{mtime}` cache busters
  (built by `category_cover_url`), so regenerating or uploading a category
  default shows the new image immediately instead of the 10-minute cached one.
- Category probing (`find_category_image` / new `category_cover_info`) gained a
  60-second in-process cache, invalidated by `store_image(kind="category")` on
  overwrite; `oss_stat` (HEAD size+mtime) replaces the boolean `oss_exists`
  internally.
- Six sync-heavy cover endpoints (`list_covers`, `get_day_content`,
  `apply_category_defaults`, `apply_day_category_image`, `generate_day_image`,
  `generate_category_cover`) became `def` endpoints; uploads wrap
  `store_image` and `get_category_image` wraps `find_category_image` in
  `run_in_threadpool`. Sync httpx HEAD / PIL re-encode inside `async def`
  bodies was freezing the single-process event loop whenever the covers tab
  fanned out ~70 image requests — the "点击封面素材服务器卡住" report. Not an
  image-size problem (all assets are 216–294KB WebP).

Live evidence:

- `GET /api/v1/health` → `{"status":"ok","version":"0.3.7"}`.
- `GET /daily/category-image/travel` → 200 `image/webp` 260,256B,
  `cache-control: public, max-age=600`; the versioned URL
  `life?v=239220-1793966248` serves 200 with exactly 239,220B.
- `GET /admin/covers` → all category `url`s carry `?v=` (life
  `239220-…`/travel `260256-…`/work `216126-…` — sizes match the 11-06
  recompression record); 18/18 days have an effective cover URL.
- Load probe (real covers-tab pattern: 10 category images + `/admin/covers`
  concurrently): `/api/v1/health` stayed at 0.9–26ms, `/admin/covers`
  completed in 7ms. No freeze; container logs clean after 5 minutes.
- No hidden lesson currently has a stored cover (none existed pre-deploy), so
  the hidden-preview path is exercised by tests
  (`test_serves_matching_image_filename_and_preview_after_hide`) until the
  admin next generates a cover for a future lesson.

## Safety And Artifacts

- PostgreSQL backup before deploy:
  `~/backups/easyspeak-pre-coverfix-20261108-121000.sql.gz` (133,156 bytes;
  sha256 `c27010cf3c9d2a84f48544a0f2e12cf5a2ad078cf761efed304d3f71b4dbb6fb`;
  `gunzip -t` verified).
- Deployed via `./deploy.sh --backend` (tar excludes verified: `.venv`,
  `.env`, caches; production `.env` untouched; `docker compose up -d --build`
  recreated only `easyspeak-api-1`; `easyspeak-db-1` stayed up).
- No DB migration, no paid provider calls, no lesson/publication state changes.
- Backend 245 tests green pre-deploy (incl. new regression + event-loop guard);
  web build unchanged (same bundle as the 11-07 release) and re-synced.

## Rollback

- Backend: `git revert ab23e6f` + `./deploy.sh --backend` (no data hazard —
  the relaxed image GET only widens serving; cached `?v=` URLs keep working
  because the endpoint ignores unknown query params).
- Database restore only needed for unrelated incidents:
  `gunzip -c easyspeak-pre-coverfix-20261108-121000.sql.gz | docker compose exec -T db psql -U easyspeak easyspeak`.
