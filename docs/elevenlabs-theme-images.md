# ElevenLabs Theme Artwork

## Verified On November 5, 2026

- The supported API is `POST /v1/flows/image`, followed by
  `GET /v1/flows/image/{generation_id}`.
- Generation returns an ID, not image bytes. The completed job supplies a
  signed `content_url` and `content_mime_type`. The signed URL expires in about
  one hour, so EasySpeak downloads and stores the image instead of persisting it.
- Image & Video API access requires Pro or above and a key with Image & Video
  or Flows permissions.
- A read-only check using the existing project key returned HTTP 402 with
  `paid_plan_required`. No paid image generation request was submitted.

## Cost Choice

The default is `gemini-3.1-flash-lite-image` (Nano Banana 2 Lite), 1K, one image
per topic. ElevenLabs describes this as a fast, low-cost image model. It is in
the official API model list.

The public pricing page lists a general image range of 250–2,650 credits but
does not map every model/setting combination to its charge. Therefore this is
a verified low-cost choice, **not a verified absolute cheapest model**. Compare
the app's quoted credit cost before enabling paid generation. The adapter also
supports `gpt-image-1` / `gpt-image-1.5` at low quality and the documented Gemini
image models. `Recraft V4.1 Flash` is listed in the app, but not the current
public image API request schema, so it must not be sent as an API model ID.

## Configuration

Image generation defaults to disabled to prevent unintended charges:

```dotenv
ELEVENLABS_IMAGE_ENABLED=false
ELEVENLABS_IMAGE_MODEL=gemini-3.1-flash-lite-image
ELEVENLABS_IMAGE_TIMEOUT=120
ELEVENLABS_IMAGE_DOWNLOAD_HOSTS=storage.googleapis.com
DAILY_IMAGE_DIR=/app/data/daily-images
```

After the account has the required plan and permission, set
`ELEVENLABS_IMAGE_ENABLED=true`. The existing server-only
`ELEVENLABS_API_KEY` / `ELEVENLABS_API_BASE` are reused. Never place the key in
the frontend. The download host allowlist must match the signed output host;
downloads never forward the API key or follow redirects.

Docker Compose mounts `daily_images` at `/app/data/daily-images`. On local
development the default is `backend/data/daily-images` when launched from the
backend directory. Keep the volume across releases and rollbacks.

## Daily Content

Import, batch import, regeneration and automatic replenishment queue an image
job **after** saving the text. The operator can retry a missing image from the
day editor's “生成配图” action. Recent image jobs appear in generation history.
The existing process-local job mechanism is used, not a durable queue.

Files are content-addressed. Responses include an optional `image_url` in
today, date, detail and library-list payloads. The URL includes the filename so
changing a topic cannot reuse a stale one-year image cache. A late image result
is attached only if the theme still matches. Reimporting an unchanged theme
preserves its existing file and avoids another generation.

If the process restarts during generation, or the topic changes while an image
is being generated, use the day editor to retry. No automatic paid retry is
performed. Failed generation does not undo the committed lesson.

## Category Covers

Ten distinct scene prompts are defined in `CATEGORY_SCENES` in
`backend/app/utils/image_gen.py`, with one shared illustration direction:
geometric cut-paper scenes, graphite outlines, mint/coral/yellow/violet accents,
no lettering, and central subjects that survive wide crops.

From the repository root:

```bash
backend/.venv/bin/python deploy/content/generate_theme_fallbacks.py
backend/.venv/bin/python deploy/content/generate_theme_fallbacks.py --check
ELEVENLABS_IMAGE_ENABLED=true backend/.venv/bin/python deploy/content/generate_theme_fallbacks.py --generate
```

The first command prints a plan without networking. `--check` checks permission
without generating. `--generate` preflights permission, then generates the ten
categories sequentially. `--category travel` limits scope. Existing valid
covers are kept unless `--force` is supplied.

Generated files go to `web/public/images/fallbacks/`. The script updates
`web/src/lib/themeFallbacks.json` after each successful file, then the frontend
must be rebuilt. Inspect generated pictures before publishing the manifest.

The manifest is currently empty because the configured account cannot generate
through this API. The existing cafe/city assets remain the last fallback.
The UI falls back in order: daily image, generated category cover if present,
existing cafe/city asset.

## Source Documentation

- https://elevenlabs.io/docs/eleven-api/guides/cookbooks/image-and-video
- https://elevenlabs.io/docs/api-reference/flows/image/create
- https://elevenlabs.io/docs/api-reference/flows/image/get
- https://elevenlabs.io/docs/overview/capabilities/image-video
- https://elevenlabs.io/docs/help-center/product/flows-image-video/image-video/how-much-does-image-video-cost
- https://elevenlabs.io/pricing
