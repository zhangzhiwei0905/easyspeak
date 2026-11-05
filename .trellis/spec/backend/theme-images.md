# Daily Theme Image Contract

## 1. Scope / Trigger

Applies to daily artwork, content imports, regeneration, autofill, image API
responses and native image loading. Read before changing the image adapter.

## 2. Signatures

- `DailyContent.image_path`: nullable `VARCHAR(255)`, added idempotently on startup.
- `POST /v1/flows/image` → `{id, status: "pending"}`.
- `GET /v1/flows/image/{id}` → pending/generating/completed/failed.
- `GET /api/v1/daily/image/{content_id}/{filename}` serves a visible lesson's
  currently associated, content-addressed PNG/JPEG/WebP.
- `POST /api/v1/admin/content/day/{date}/image` requires `X-API-Key` and returns
  `{job_id, status}` or 503 if disabled.
- `DailyContentOut.image_url` and `DailyContentListItem.image_url` are optional.

## 3. Contracts

- `ELEVENLABS_IMAGE_ENABLED=false` by default. Existing voice credentials must
  not silently enable paid image requests.
- The default budget model is `gemini-3.1-flash-lite-image`, 1K. Never claim it
  is globally cheapest without checking the account's current credit quote.
- Image API access requires Pro+ and Image & Video / Flows permissions.
- Model parameters are model-specific. No invented `output_format`, generic
  base64 response, `/text-to-image`, or unsupported Recraft API model IDs.
- Poll no faster than two seconds, back off, and enforce a total timeout.
  Do not retry a paid POST automatically.
- Signed output URLs are downloaded without API credentials or redirects.
  Restrict hostnames, MIME/signature and output size to 10 MiB.
- Commit text before queueing image work. Same-theme imports preserve artwork.
  Compare topic fields and prior image state before attaching a late result.
- Store files on the persistent `daily_images` volume using content hashes.
  The filename is part of the public URL. Old clients keep working with null.
- `ThemeCover` handles missing file/network errors and native API prefixes.
- Category-generation CLI is plan-only by default; `--check` is read-only and
  `--generate` explicitly authorizes paid operations. Do not pretend empty
  fallback manifests contain generated artwork.

## 4. Validation & Error Matrix

| Condition | Behavior |
| --- | --- |
| Images disabled or no API key | No provider call or worker thread |
| HTTP 402 | Sanitized Pro+/permission message; retain committed lesson |
| Malformed job or unknown status | Fail image only; do not save an invalid URL |
| Signed output URL expires | Persist downloaded bytes, never the expiring URL |
| Wrong host/type or oversized image | Reject; do not forward API key |
| Topic changes during generation | Discard association with old topic |
| Stored file missing | Retry via admin; client falls back if serving returns 404 |
| Hidden/future lesson or wrong filename | Image GET returns 404 |

## 5. Good / Base / Bad Cases

- Good: import twice without changing the topic and reuse the same image.
- Base: provider unavailable, lesson remains usable with legacy fallback.
- Bad: return a one-year cached `/image/{id}` URL while overwriting its bytes.

## 6. Tests Required

`backend/tests/test_image_gen.py`: request shape, asynchronous submit/poll,
sanitized payment errors, credentials absent on storage downloads, bounded
download/timeouts, disabled no-op, topic races, same-topic reuse, serving,
visibility and idempotent migration. No real paid call during tests.

`web/tests/search-mobile-quality.spec.ts`: generated image failure falls back
and still has nonzero natural dimensions. Native builds must resolve image API
paths against `API_BASE`, not the local bundle's origin.

## 7. Wrong Vs Correct

```python
# Wrong: assumes an immediate base64 result from an invented endpoint.
await client.post("/v1/text-to-image", json={"output_format": "png"})

# Correct: use the documented asynchronous Flows lifecycle.
job = await client.post("/v1/flows/image", json=model_specific_request)
# Poll the job and download its completed signed URL without the API key.
```
