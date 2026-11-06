# Cover Asset Management And Image Performance 20261106-195627

Date: November 6, 2026, Asia/Shanghai.
Site: `https://easyspeak.amazingzz.xyz`.
Backend/Settings version: `0.3.6`.
Web release: `20261106-195627` (symlink → `releases/web-20261106-195627`; rollback tree `web-rollback-20261106-195627`).

## Released

- New admin tab 封面素材: all 10 category default covers and every daily cover in
  one page; thumbnails open the full image in a new tab; per-asset regenerate
  (paid, async job + polling), upload replacement, single-day "use category
  default", and bulk "apply category defaults to cover-less published content".
- Day editor now always shows an effective cover (custom cover or category
  default with a badge) as a clickable preview, plus a quick "套用大类默认封面"
  action when no custom cover exists.
- Backfill executed live: 10 published/scheduled lessons without covers now use
  their category's default cover (pure copies, no paid generation; idempotent,
  custom covers untouched).
- Image performance: every stored image is re-encoded to WebP with the longest
  side ≤1600px (quality 82, Pillow); existing assets were recompressed in place
  (10 category PNGs ~5-6MB → 239-289KB WebP; today's cover 6.0MB → 247KB).
  OSS-backed serving now proxies bytes with stable-URL caching instead of 302 to
  expiring signed URLs: daily images `Cache-Control: public, max-age=31536000,
  immutable` (content-addressed filenames), category images `max-age=600`
  (overwritten on regeneration). First cover fetch ≈0.5s; repeat visits hit the
  browser cache.

Live evidence:

- `GET /api/v1/health` → `0.3.6`; site 200; web bundle contains 封面素材 /
  admin-cover-card / 套用大类默认 markers.
- `GET /api/v1/admin/covers` → 10/10 categories ready, 18 days, 0 without an
  effective cover; 11 days have custom covers (10 backfilled + 1 generated).
- Category/daily image endpoints return `200 image/webp` with the cache
  headers above; examples: life 239,220B; entertainment 288,636B; daily 55
  247,210B.
- Bulk apply: `{total: 10, applied: 10, skipped: 0, failed: 0}`.

## Safety And Artifacts

- PostgreSQL backup before deploy: `~/backups/easyspeak-pre-036-20261106-174850.sql.gz`
  (108,926 bytes; plain dump sha256
  `da3b26f26a5dd5043873e711fea5118217498b3c9b7d414e2aa05d8b09bcf77f`).
- No paid provider calls in this release (backfill and recompression are
  copies/transcodes). The image-enabled switch stays on in `app_settings`.
- Incident during deploy (recovered): a manual `tar` with misplaced
  `--exclude` flags uploaded `backend/.venv` and the local dev `.env`,
  overwriting the production `backend/.env` (the backend path is a symlinked
  versioned release directory). The build was stopped before the container
  restarted; production `.env` was reconstructed from the running container's
  environment (`docker inspect`), verified against `docker compose config`,
  and the stray `.venv`/broken-env files were removed. Service continuity was
  never lost (old container kept serving; JWT/ADMIN keys unchanged).
- Tests: backend 237 passed (incl. optimization, stale-suffix cleanup,
  category-cover copy idempotency, covers endpoints); web build + oxlint clean;
  Playwright 223 passed incl. 2 new admin-covers specs.
- No lesson bodies, publication states, user progress or approvals changed.

## Rollback

- Web: `python3 deploy/release_web.py rollback --release 20261106-195627 …`
  (prepared rollback tree preserves the previous index).
- Backend: images disabled via `image.enabled`; cover backfill is idempotent
  and can be reverted per-day by uploading a replacement or clearing
  `image_path` in the day editor.