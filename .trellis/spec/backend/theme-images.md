# Daily Theme Image Contract

## 1. Scope / Trigger

Applies to daily artwork, category default covers, image API responses and
image serving. Read before changing the image adapter or its storage.

## 2. Signatures

- `DailyContent.image_path`: nullable `VARCHAR(255)`, stores a bare filename
  (sha256 + extension); added idempotently on startup.
- `ContentRevision.image_path`: nullable draft-owned filename with the same
  storage format; startup adds it without historical backfill.
- `generate_revision_image(db, revision, expected_theme=None) -> bool` generates
  one draft cover and attaches it only if its theme/previous reference are
  unchanged. `start_revision_image_job(revision_id)` persists a `revision_image`
  job and deduplicates an active attempt per draft.
- `GET /api/v1/daily/revision-image/{revision_id}/{filename}` serves only the
  draft's current exact filename association, with the same local/OSS byte proxy
  and immutable cache behavior as published daily art.
- `POST /api/v1/admin/content/revisions/{revision_id}/image/retry` retries only
  a latest failed `revision_image` job on a non-rejected draft; rejected drafts
  return 409 and disabled config returns 503, both before a provider call.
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
  `GET /api/v1/admin/covers` MUST read only the process cache through
  `cached_category_cover_info()` and enqueue missing/expired categories with
  `schedule_category_cache_warm()`. The request must not call
  `category_cover_info()`, `find_category_image()` or wait for the background
  batch; OSS HEAD/PUT/DELETE share one pooled `httpx.Client`
  (`oss._get_client`, thread-safe; tests reset it with `oss._reset_client`) —
  per-call client construction made a cold covers probe 30 sequential TLS
  handshakes (~6-7 s in production).
- `POST /api/v1/admin/content/day/{target}/image` → `{job_id, status}` or 503
  when image generation is disabled. `POST …/image/upload` (multipart `file`)
  stores an operator-supplied cover and replaces `image_path`;
  `POST …/image/category` copies the category default cover into the day.
- `POST /api/v1/admin/ai/image-test` really generates one image (paid) and
  reports `{ok, latency_ms, model, reply, error}`.
- `GET /api/v1/admin/covers` lists category-asset readiness plus recent daily
  covers (`effective_url` = custom cover or category fallback). Category rows
  are tri-state: `ready=true,status="ready"` for a cached asset,
  `ready=false,status="missing"` for a cached miss, and
  `ready=null,status="loading"` for an unknown/expired cache entry. Loading
  entries use the deterministic `/api/v1/daily/category-image/{category}` URL;
  cached hits add `?v={size}-{mtime}`. Related:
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
- Automatic draft covers run only after autofill/preview/regenerate commits.
  Resolve the provider configuration before releasing the DB transaction, then
  keep the paid request outside that transaction. Cover scheduling, generation
  and storage failures never fail the already completed content job.
- Review responses expose `cover_status`, `cover_started_at`,
  `cover_finished_at`, `cover_duration_ms`, `cover_model`, `cover_error`,
  `cover_image_url` and `effective_cover_url` separately from text `generation_*`.
  `effective_cover_url` dynamically falls back to the category endpoint; do not
  copy that fallback into `image_path` or fabricate a successful cover job.
- Publication transfers a completed draft cover. If generation finishes after
  release, retain the draft association but only fill a matching live lesson
  with `image_path IS NULL`; never overwrite a manual/newer cover. Rejected or
  theme-mismatched draft results are discarded.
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
- Cover previews render in an in-page modal `<dialog>`; category cards and daily
  rows are buttons, never `target="_blank"` anchors. Escape, the close button
  and backdrop click close it, and focus returns to the triggering button.
- `schedule_category_cache_warm()` deduplicates categories already fresh or
  in flight, uses the module-level background executor, and clears in-flight
  tracking through the future callback. Global test cleanup may clear the
  snapshot and in-flight set with `invalidate_category_cache()`.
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
| New draft cover pending/failed | Show dynamic category fallback; review/publish remains available |
| Draft cover retry already running/done | 409; do not call the provider again |
| Draft cover retry after rejection | 409; no scheduler/worker/provider call |
| Draft cover completes after release | Fill only matching live content with no current image |
| Cold category cache | Covers response returns `loading` immediately and warms in background |
| Cached category miss | Covers response returns `missing` without re-probing in the request |
| Category image 404 / decode failure | Frontend replaces the image with “未生成”; daily rows remain usable |

## 5. Good / Base / Bad Cases

- Good: import twice without changing the topic and reuse the same image.
- Base: provider unavailable; lesson remains usable with the category/legacy cover.
- Base: administrator approves a draft while its cover is running; publication
  proceeds and a later result safely fills an empty matching live cover.
- Bad: return a one-year cached `/image/{id}` URL while overwriting its bytes
  (only local, content-addressed files get the 1-year cache).
- Bad: infer the latest text generation metadata from a newer `revision_image`
  job, or persist the category fallback as though generation succeeded.
- Bad: call `warm_category_cache()` synchronously in `GET /admin/covers`; a cold
  cache blocks the whole panel on local stats and OSS HEADs.

## 6. Tests Required

`backend/tests/test_image_gen.py`: OpenAI-compatible request shape, DashScope
native request shape (messages + `*` size separator), b64/url responses,
sanitized payment errors, credentials absent on downloads, bounded
download/timeouts, disabled no-op, topic races, same-topic reuse, serving,
optimization to bounded WebP, stale-suffix cleanup, category-cover copy
idempotency, category endpoint local/OSS/404, filename-match serving
(incl. hidden-lesson preview and cache-busting versions). Cover tests must also
assert tri-state cold responses, cached hit/miss snapshots, in-flight warm
deduplication, and that the covers endpoint schedules without waiting.

`backend/tests/test_oss.py`: V1 signature vectors, key layout, configured
gating, PUT bytes/content-type, failure mapping. No real paid call in tests.
Draft-cover tests in `test_image_gen.py`, `test_publication_quality.py`,
`test_autofill.py` and `test_admin_content_ai.py` cover prompt theme, exact
filename serving, idempotent nullable migration, no historical backfill, text /
image metadata separation, three automatic entry points, fail-open scheduling,
retry auth/gating/deduplication, rejected no-provider guards, terminal registry
handoff, publication transfer and late theme/manual/release races. Provider
transport and worker starts are mocked; no paid request.

`web/tests/search-mobile-quality.spec.ts` / `web/tests/ux-fixes.spec.ts`:
image failure falls back and still has nonzero natural dimensions; native
builds resolve image API paths against `API_BASE`, not the bundle origin.

`web/tests/admin-covers.spec.ts`: a slow category image does not delay daily
rows; category loading transitions to missing on 404; image buttons open the
in-page dialog without changing the URL; Escape, close and backdrop restore
route/focus correctly.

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

```python
# Wrong: a list request waits for every category probe.
warm_category_cache(CATEGORY_LABELS.keys())
categories = [find_category_image(key) for key in CATEGORY_LABELS]

# Correct: return the snapshot immediately; the executor revalidates later.
schedule_category_cache_warm(CATEGORY_LABELS.keys())
categories = [cached_category_cover_info(key) for key in CATEGORY_LABELS]
```

```python
# Wrong: category fallback becomes a fabricated draft-specific success.
revision.image_path = store_category_copy(revision.category)

# Correct: only a real generated image belongs to the draft; fallback is derived.
cover_image_url = revision_image_url(revision)
effective_cover_url = cover_image_url or f"/api/v1/daily/category-image/{category}"
```
