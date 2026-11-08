# Daily Theme Image Contract

## 1. Scope / Trigger

Applies to daily artwork, category default covers, image API responses and
image serving. Read before changing the image adapter or its storage.

## 2. Signatures

- `DailyContent.image_path`: nullable `VARCHAR(255)`, stores a bare filename
  (sha256 + extension); added idempotently on startup.
- Provider call: OpenAI-compatible `POST {image_base_url}/images/generations`
  (`{model, prompt, n, size?}`), OR the Aliyun DashScope native
  `POST {scheme}://{host}/api/v1/services/aigc/multimodal-generation/generation`
  (`model` + `input.messages` + `parameters`) — chosen automatically when the
  base URL host is `dashscope.aliyuncs.com`. Wan models are NOT served by
  compatible-mode `/images/generations` (it 404s).
- `GET /api/v1/daily/image/{content_id}/{filename}` serves any lesson's current
  artwork (hidden/future lessons included — the filename is an unguessable
  sha256 and must match `image_path` exactly; admin `<img>` previews cannot
  carry auth headers, while lesson TEXT stays gated by the listing/detail
  filters): local file first, else the OSS object's bytes proxied by the
  backend (`Cache-Control: public, max-age=31536000, immutable` — stable,
  content-addressed URL), else 404.
- `GET /api/v1/daily/category-image/{category}` (public) serves the generated
  category default cover the same way but with a 10-minute cache: category URLs
  are stable while regeneration overwrites the object. Admin-facing URLs
  (`category_cover_url`) append `?v={size}-{mtime}` so a regenerated asset
  bypasses the browser cache immediately; the probe (`category_cover_info`)
  is cached in-process for 10 min (aligned with the public cache window) and
  invalidated by `store_image(kind="category")` — external OSS-console
  overwrites stay invisible until TTL expiry or explicit invalidation.
  List pages needing all categories at once (`GET /api/v1/admin/covers`) MUST
  warm via `warm_category_cache` (concurrent probe of missing entries) instead
  of looping `find_category_image` serially; OSS HEAD/PUT/DELETE share one
  pooled `httpx.Client` (`oss._get_client`, thread-safe; tests reset it with
  `oss._reset_client`) — per-call client construction made a cold covers probe
  30 sequential TLS handshakes (~6-7 s in production).
- `POST /api/v1/admin/content/day/{target}/image` → `{job_id, status}` or 503
  when image generation is disabled. `POST …/image/upload` (multipart `file`)
  stores an operator-supplied cover and replaces `image_path`;
  `POST …/image/category` copies the category default cover into the day.
- `POST /api/v1/admin/ai/image-test` really generates one image (paid) and
  reports `{ok, latency_ms, model, reply, error}`.
- `GET /api/v1/admin/covers` lists category-asset readiness plus recent daily
  covers (`effective_url` = custom cover or category fallback). Related:
  `POST /api/v1/admin/covers/apply-category-defaults` (bulk backfill),
  `POST /api/v1/admin/covers/category/{category}/generate|upload`.
- `DailyContentOut.image_url` and `DailyContentListItem.image_url` stay optional.

## 3. Contracts

- Image generation is opt-in: `image.enabled` / `IMAGE_ENABLED` defaults to
  false. No provider call or worker thread unless enabled AND an api_key is
  resolved (own `image.api_key` or inherited from the chat provider).
- Config priority mirrors the text model: DB `app_settings` (`image.*`) >
  env (`IMAGE_*`) > inherit (`ai.base_url` / `ai.api_key`, source `inherit`) >
  default model `wan2.7-image-pro`, empty size (model default resolution).
- Do not retry a paid POST automatically. Poll-free: a single request per image.
- Provider result URLs are downloaded without credentials and without
  redirects; enforce https, MIME/signature sniffing and a 10 MiB cap. Never
  persist the expiring provider URL — only the bytes.
- Commit text before queueing image work. Same-theme imports preserve artwork.
  Compare topic fields and prior image state before attaching a late result.
- Storage: **OSS when `OSS_BUCKET`/`OSS_ENDPOINT`/`OSS_ACCESS_KEY_ID`/
  `OSS_ACCESS_KEY_SECRET` are all set** (private bucket shared with forjing;
  objects under `easyspeak/daily/` and `easyspeak/categories/`), otherwise the
  local `DAILY_IMAGE_DIR` volume. V1 query-string signing only (no SDK); reads
  are proxied byte-for-byte by the backend (never 302 to expiring URLs) so the
  stable image URL can be cached. Category filenames are deterministic
  (`{category}.webp`, stale png/jpg variants deleted on replace), daily
  filenames are content hashes.
- Every stored image is re-encoded to WebP with the longest side ≤1600px
  (quality 82, Pillow). Store path: `store_image` → `optimize_image`; decode
  failures fall back to the original bytes. Never serve multi-megabyte 2K PNGs
  when an optimized variant can be produced.
- `apply_category_cover` copies a category asset into daily storage
  (optimized, content-addressed) and only writes when `image_path` is empty —
  bulk backfill and single-day apply are idempotent and never overwrite custom
  covers; no provider call is made.
- Category-generation CLI (`deploy/content/generate_theme_fallbacks.py`) is
  plan-only by default; `--generate` explicitly authorizes paid operations
  and is idempotent (existing images are kept unless `--force`). `--recompress`
  transcodes existing covers to WebP without calling the provider.
- `ThemeCover` fallback chain: lesson image → local manifest → category
  endpoint → legacy cafe/city image, advancing on `onError`.
- Admin cover management: preview the current cover, regenerate via the image
  job, or upload a PNG/JPEG/WebP ≤10 MiB (content-type must match magic bytes).
- Event-loop rule (single-process uvicorn): image endpoints whose body is
  synchronous (DB probes, `find_category_image` OSS HEADs, `store_image` PIL
  re-encode, `apply_category_cover`) MUST be `def` endpoints (FastAPI runs
  them in the threadpool) or wrap the sync call in
  `run_in_threadpool` when the endpoint must stay `async` (e.g. it also
  awaits the OSS byte proxy). An `async def` endpoint that calls sync httpx
  or Pillow freezes the whole service — this was the root cause of the
  covers tab wedging production. Guarded by
  `test_cover_endpoints_avoid_event_loop_blocking`.

## 4. Validation & Error Matrix

| Condition | Behavior |
| --- | --- |
| Images disabled or no API key | No provider call or worker thread; admin trigger 503 |
| HTTP 401/402/403 from provider | Sanitized quota/permission message, no body echo |
| Malformed payload / unknown status | Fail image only; keep committed lesson |
| Result URL expired | Persist downloaded bytes, never the expiring URL |
| Wrong type or oversized image | Reject; do not forward credentials |
| Topic changes during generation | Discard association with old topic |
| Stored file missing | 404; client falls back via ThemeCover |
| Hidden/future lesson artwork | Served when filename matches `image_path` (admin preview); wrong filename/mismatch → 404 |
| OSS unreachable | Upload fails the image job only; lesson stays usable |
| Category regenerated | Stable URL serves new bytes within the 10-min cache window; admin URLs get a new `?v=` immediately |
| Cover missing on old lesson | Bulk/single-day apply copies the category asset (no paid call) |

## 5. Good / Base / Bad Cases

- Good: import twice without changing the topic and reuse the same image.
- Base: provider unavailable; lesson remains usable with the category/legacy cover.
- Bad: return a one-year cached `/image/{id}` URL while overwriting its bytes
  (only local, content-addressed files get the 1-year cache).

## 6. Tests Required

`backend/tests/test_image_gen.py`: OpenAI-compatible request shape, DashScope
native request shape (messages + `*` size separator), b64/url responses,
sanitized payment errors, credentials absent on downloads, bounded
download/timeouts, disabled no-op, topic races, same-topic reuse, serving,
optimization to bounded WebP, stale-suffix cleanup, category-cover copy
idempotency, category endpoint local/OSS/404, filename-match serving
(incl. hidden-lesson preview and cache-busting versions).

`backend/tests/test_oss.py`: V1 signature vectors, key layout, configured
gating, PUT bytes/content-type, failure mapping. No real paid call in tests.

`web/tests/search-mobile-quality.spec.ts` / `web/tests/ux-fixes.spec.ts`:
image failure falls back and still has nonzero natural dimensions; native
builds resolve image API paths against `API_BASE`, not the bundle origin.

## 7. Wrong Vs Correct

```python
# Wrong: compatible-mode images endpoint for Wan models (404s).
await client.post(f"{base}/images/generations", json={"model": "wan2.7-image-pro", ...})

# Correct: DashScope native multimodal-generation for wan2.x.
await client.post(
    f"{scheme}://{host}/api/v1/services/aigc/multimodal-generation/generation",
    json={"model": cfg.model,
          "input": {"messages": [{"role": "user", "content": [{"text": prompt}]}]},
          "parameters": {"n": 1, "watermark": False}},
)
```